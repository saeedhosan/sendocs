import { readFileSync } from 'node:fs'
import { z } from 'zod'

import { metricNames } from './metrics.js'

const minimumsSchema = z.record(z.enum(metricNames), z.number().min(0).max(1))
const baselineSchema = z.object({
  version: z.literal(2),
  minimums: z.object({ mock: minimumsSchema, live: minimumsSchema }),
  maxDrop: z.number().min(0).max(1)
})

/** The minimum of each metric, and the largest allowed drop since an earlier run (baseline.json). */
export function loadBaseline(): z.infer<typeof baselineSchema> {
  return baselineSchema.parse(JSON.parse(readFileSync(new URL('./baseline.json', import.meta.url), 'utf8')))
}
