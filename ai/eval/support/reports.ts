import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Not in git. The commands run from ai/. */
export const reportsDirectory = resolve('eval/reports')

/** A run's start time as it appears in file names. */
export const runName = (startedAt: string) => startedAt.replace(/[:.]/g, '-')

export const percent = (value: number) => `${(value * 100).toFixed(1)}%`

/** Write reports/<name>.json and reports/<name>.md. */
export function writeReport(name: string, report: object, markdown: string): void {
  mkdirSync(reportsDirectory, { recursive: true })
  writeFileSync(resolve(reportsDirectory, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`)
  writeFileSync(resolve(reportsDirectory, `${name}.md`), `${markdown}\n`)
}
