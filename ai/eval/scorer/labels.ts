import { parseCsv } from '../../app/services/extractor.js'
import { type JudgedAnswer, type Verdict, hashOf, keyOf, passes } from './rubric.js'

/*
| How a person's labels check the AI judge: which answers to label, the
| file to fill in, and how often both agree.
*/

/**
 * The answers a person should label: up to half that the judge failed, the
 * rest spread over those it passed. The order says nothing about the verdict.
 */
export function pickSample<T extends JudgedAnswer>(answers: T[], verdicts: Map<string, Verdict>, size: number): T[] {
  const judged = (pass: boolean) => answers.filter((answer) => {
    const verdict = verdicts.get(keyOf(answer))

    return verdict !== undefined && passes(verdict) === pass
  })
  const spread = (items: T[], count: number) => items.filter((_, index) => Math.floor((index * count) / items.length) !== Math.floor(((index - 1) * count) / items.length))
  const failed = spread(judged(false), Math.min(judged(false).length, Math.floor(size / 2)))
  const passed = spread(judged(true), Math.min(judged(true).length, size - failed.length))

  return [...failed, ...passed].sort((a, b) => hashOf(keyOf(a)).localeCompare(hashOf(keyOf(b))))
}

const columns = ['id', 'attempt', 'question', 'excerpts', 'answer', 'human', 'note']

/** The file a person fills in: "pass" or "fail" under "human". It does not show the judge's verdict, which could sway them. */
export function labelSheet(answers: JudgedAnswer[]): string {
  const rows = answers.map((answer) => [
    answer.id, String(answer.attempt), answer.question,
    answer.excerpts.map((excerpt, index) => `[${String(index + 1)}] ${excerpt.content}`).join('\n\n'), answer.answer, '', ''
  ])

  return [columns, ...rows].map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\n') + '\n'
}

/** The filled-in labels of a label sheet, by answer; true is a pass. */
export function readLabels(csv: string): Map<string, boolean> {
  const [header = [], ...rows] = parseCsv(csv.replace(/^\uFEFF/, ''))
  const at = (name: string) => {
    const index = header.indexOf(name)
    if (index === -1) throw new Error(`The label file has no "${name}" column. Save it as CSV with commas.`)

    return index
  }
  const [id, attempt, human] = [at('id'), at('attempt'), at('human')]

  return new Map(rows.flatMap((row): [string, boolean][] => {
    const label = (row[human] ?? '').trim().toLowerCase()
    if (label === '') return []
    if (label !== 'pass' && label !== 'fail') throw new Error(`The label of ${row[id] ?? ''} must be pass or fail, not "${label}".`)

    return [[`${row[id] ?? ''}#${row[attempt] ?? ''}`, label === 'pass']]
  }))
}

export interface Agreement {
  labels: number
  agreed: number
  /** The judge passed an answer that the person failed: the costly mistake. */
  missed: string[]
  /** The judge failed an answer that the person passed. */
  tooStrict: string[]
}

export function agreement(labels: Map<string, boolean>, verdicts: Map<string, Verdict>): Agreement {
  const both = [...labels].flatMap(([key, human]) => {
    const verdict = verdicts.get(key)

    return verdict === undefined ? [] : [{ key, human, judge: passes(verdict) }]
  })

  return {
    labels: both.length,
    agreed: both.filter((entry) => entry.human === entry.judge).length,
    missed: both.filter((entry) => entry.judge && !entry.human).map((entry) => entry.key),
    tooStrict: both.filter((entry) => !entry.judge && entry.human).map((entry) => entry.key)
  }
}
