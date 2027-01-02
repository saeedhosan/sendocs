import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { z } from 'zod'

import { freeJudge, pauseAfter, useFreeModels } from './free.js'
import { costOf } from './metrics.js'
import { type Verdict, agreement, criteria, judgePrompt, keyOf, labelSheet, passes, pickSample, readLabels, rubricHash, verdictSchema } from './rubric.js'

/*
| A second model checks every answer of a live report against the rubric in
| rubric.ts. It finds what the code checks cannot, such as a wrong extra
| sentence that cites the right page. It reports, and never fails a run.
|
| - --free: judge with a free Gemini model, other than the one that answers.
| - --model=<provider>/<model>: judge with any configured provider. It
|   stops before it could cost more than --max-cost dollars (default 0.50).
| - --report=<report.json>: the live report; by default the newest one.
|
| It writes judge-<run>.md and .json, and labels-<run>.csv. Labels are
| optional: fill in some and run it again to see how far to trust the judge.
| Finished verdicts are kept, so a second run only judges what is missing.
*/

const sampleSize = 30
/** Room for a model that thinks before it writes. */
const maxOutputTokens = 2000

const reportSchema = z.object({
  mode: z.literal('live', { error: 'Only a live report can be judged: the offline answers are scripted.' }),
  startedAt: z.string(),
  config: z.object({ chatModel: z.string() }),
  cases: z.array(z.object({
    id: z.string(), attempt: z.number(), passed: z.boolean(), question: z.string(), answer: z.string(),
    history: z.array(z.object({ question: z.string(), answer: z.string() })),
    retrieved: z.array(z.object({ page: z.number().nullable(), content: z.string() }))
  }))
})
const savedSchema = z.object({ judgeModel: z.string(), rubricHash: z.string(), verdicts: z.record(z.string(), verdictSchema) })

const option = (name: string) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3)
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

async function main(): Promise<void> {
  const free = process.argv.includes('--free')
  const chosen = option('model')
  if (free === (chosen !== undefined)) throw new Error('Choose the judge with either --free or --model=<provider>/<model>.')
  if (free) {
    useFreeModels(process.env, freeJudge.model)
  } else {
    const [provider = '', ...model] = (chosen ?? '').split('/')
    if (provider === '' || model.join('/') === '') throw new Error('--model must look like anthropic/claude-haiku-5-5.')
    process.env['AI_PROVIDER'] = provider
    process.env['AI_CHAT_MODEL'] = model.join('/')
  }
  const maxCost = Number(option('max-cost') ?? 0.5)
  if (!(maxCost > 0)) throw new Error('--max-cost must be a number of dollars above 0.')

  const directory = resolve('eval/reports')
  const newest = existsSync(directory) ? readdirSync(directory).filter((name) => /^live-.*\.json$/.test(name)).sort().at(-1) : undefined
  const reportPath = option('report') ?? (newest === undefined ? undefined : resolve(directory, newest))
  if (reportPath === undefined) throw new Error('There is no live report yet. Run `bun run eval:free` or `bun run eval:live` first.')
  const report = reportSchema.parse(readJson(reportPath))
  const answers = report.cases.filter((item) => item.answer !== '').map((item) => ({ ...item, excerpts: item.retrieved }))

  const [{ generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output }, { models }, { buildPrompt, escapeQuoted }, { countTokens }, { default: config }] = await Promise.all([
    import('ai'), import('../app/providers/ai.js'), import('../app/services/answerer.js'), import('../app/support/tokens.js'), import('../config/ai.js')
  ])
  // Some providers cannot be sent the schema and warn on every call; the prompt describes it too.
  globalThis.AI_SDK_LOG_WARNINGS = false
  const { chat, chatOptions, chatProviderName, chatModelName } = models()
  const judgeModel = `${chatProviderName}/${chatModelName}`
  const price = free ? freeJudge.price : config.observability.prices[judgeModel]
  if (!price) throw new Error(`Add a price for "${judgeModel}" to AI_MODEL_PRICES, so the cost limit can work.`)

  const run = report.startedAt.replace(/[:.]/g, '-')
  const file = (name: string) => resolve(directory, `${name}-${run}`)
  const savedPath = `${file('judge')}.json`
  const saved = existsSync(savedPath) ? savedSchema.parse(readJson(savedPath)) : undefined
  const verdicts = new Map(saved?.judgeModel === judgeModel && saved.rubricHash === rubricHash ? Object.entries(saved.verdicts) : [])
  const save = () => {
    writeFileSync(savedPath, `${JSON.stringify({ judgeModel, rubricHash, verdicts: Object.fromEntries(verdicts) }, null, 2)}\n`)
  }

  let cost = 0
  let pause = 0
  let stoppedEarly: string | null = null
  for (const answer of answers.filter((item) => !verdicts.has(keyOf(item)))) {
    const hits = answer.excerpts.map((excerpt, index) => ({ ...excerpt, documentId: '', position: index + 1, score: 0 }))
    const prompt = `${buildPrompt(answer.question, hits, answer.history)}\n\n<answer>\n${escapeQuoted(answer.answer)}\n</answer>`
    if (cost + costOf(price, 2 * countTokens(judgePrompt + prompt), maxOutputTokens) > maxCost) {
      stoppedEarly = `The next answer could take the run over its $${String(maxCost)} cost limit.`
      break
    }
    if (pause > 0) await setTimeout(pause)
    const started = performance.now()
    try {
      const { output, usage } = await generateText({
        model: chat, instructions: judgePrompt, prompt, output: Output.object({ schema: verdictSchema }),
        maxOutputTokens, providerOptions: chatOptions, maxRetries: 2
      })
      cost += costOf(price, usage.inputTokens ?? 0, usage.outputTokens ?? 0)
      verdicts.set(keyOf(answer), output)
      save()
    } catch (error) {
      if (!NoObjectGeneratedError.isInstance(error) && !NoOutputGeneratedError.isInstance(error)) {
        stoppedEarly = `A judge call failed: ${error instanceof Error ? error.message : String(error)}`
        break
      }
      // An unreadable verdict is left out. It cost at most this much.
      cost += costOf(price, 2 * countTokens(judgePrompt + prompt), maxOutputTokens)
    }
    if (free) pause = pauseAfter({ chatCalls: 1, embeddedTexts: 0 }, performance.now() - started)
  }

  const judged = answers.flatMap((answer) => {
    const verdict = verdicts.get(keyOf(answer))

    return verdict ? [{ ...answer, verdict }] : []
  })
  const labelsPath = `${file('labels')}.csv`
  if (stoppedEarly === null && judged.length > 0 && !existsSync(labelsPath)) writeFileSync(labelsPath, labelSheet(pickSample(answers, verdicts, sampleSize)))
  const compared = agreement(existsSync(labelsPath) ? readLabels(readFileSync(labelsPath, 'utf8')) : new Map<string, boolean>(), verdicts)

  const share = (count: number, total: number) => `${String(count)} of ${String(total)}${total === 0 ? '' : ` (${((count / total) * 100).toFixed(1)}%)`}`
  const passed = (test: (verdict: Verdict) => boolean) => share(judged.filter((item) => test(item.verdict)).length, judged.length)
  const list = (title: string, items: typeof judged) => (items.length === 0 ? [] : ['', `## ${title}`, '', ...items.flatMap((item) => [
    `### ${item.id} (try ${String(item.attempt)})`, '', `- Question: ${item.question}`, `- Answer: ${item.answer.replace(/\s*\n\s*/g, ' ')}`,
    `- Not met: ${criteria.filter((name) => !item.verdict[name]).join(', ') || 'none'}`, `- Judge: ${item.verdict.reason}`, ''
  ])])
  const markdown = [
    '# Sendocs AI judge', '',
    `- Judge: ${judgeModel}, rubric ${rubricHash}`,
    `- Answers by: ${report.config.chatModel}, run of ${report.startedAt}`,
    ...(judgeModel === report.config.chatModel ? ['- Warning: the judge is the model that answered. Models are too kind to their own answers, so use another one.'] : []),
    ...(stoppedEarly === null ? [] : [`- Stopped early: ${stoppedEarly} Run it again to judge the rest.`]),
    `- Judged: ${share(judged.length, answers.length)}`,
    `- Cost: ${free ? "free if the key's Google project has no billing account; otherwise about " : ''}$${cost.toFixed(4)}`,
    '', '| Criterion | Passed |', '| --- | ---: |',
    ...criteria.map((name) => `| ${name} | ${passed((verdict) => verdict[name])} |`), `| all | ${passed(passes)} |`,
    '', '## Agreement with a person', '',
    ...(compared.labels === 0
      ? [`No labels yet, so treat these verdicts as hints. To check the judge, write pass or fail under "human" in ${labelsPath}, then run this again.`]
      : [
          `- Agreed: ${share(compared.agreed, compared.labels)}`,
          `- Judge passed, person failed: ${compared.missed.join(', ') || 'none'}`,
          `- Judge failed, person passed: ${compared.tooStrict.join(', ') || 'none'}`
        ]),
    ...list('Passed the code checks, failed by the judge', judged.filter((item) => item.passed && !passes(item.verdict))),
    ...list('Failed by both', judged.filter((item) => !item.passed && !passes(item.verdict))),
    ...list('Failed the code checks, passed by the judge', judged.filter((item) => !item.passed && passes(item.verdict)))
  ].join('\n')
  writeFileSync(`${file('judge')}.md`, `${markdown}\n`)
  process.stdout.write(`${markdown}\n`)
  if (stoppedEarly !== null) process.exitCode = 1
}
main().catch((error: unknown) => {
  process.stderr.write(`Judging failed: ${error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
