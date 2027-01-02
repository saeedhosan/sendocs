import { useMemoryDatabase } from '../support/environment.js'
import { useFreeModels } from '../support/free.js'
import { flag, maxCostOption, option } from '../support/options.js'

/*
| The evaluation command. It runs every case of datasets/cases.json through
| the service's own retrieval and answering code, and writes
| eval/reports/latest.json and latest.md.
|
| - Default: mock models, offline and deterministic. CI runs it.
| - --live: the configured real models. It costs money, so it stops before
|   a case that could take it over --max-cost dollars (default 0.50), and
|   also keeps a dated report.
| - --repeat=<k>: run each case k times (default 1), and also report how
|   many cases passed at least once (pass@k) and every time (pass^k).
| - --free: a live run that only uses models on the Gemini free tier.
| - --compare=<report.json>: also show and check the change since an
|   earlier report of the same mode and dataset.
*/

async function main(): Promise<void> {
  const free = flag('free')
  const maxCost = maxCostOption()
  const repeat = Number(option('repeat') ?? 1)
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error('--repeat must be a whole number from 1 to 10.')

  useMemoryDatabase(process.env)
  if (free) useFreeModels(process.env)

  // Loaded only now, because it loads the service's config.
  const { evaluate } = await import('./evaluate.js')
  const passed = await evaluate({ live: free || flag('live'), free, maxCost, repeat, comparePath: option('compare') })
  if (!passed) process.exitCode = 1
}

main().catch((error: unknown) => {
  process.stderr.write(`Evaluation failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
