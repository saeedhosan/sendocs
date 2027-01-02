import type { EvaluationChunk } from '../datasets/loader.js'

/** The similarity the mock embedding gives a chunk. */
export function mockSimilarity(chunk: EvaluationChunk): number {
  return chunk.similarity ?? (chunk.relevant ? 1 : 0.2)
}

/** A unit vector whose cosine similarity to the mock question vector is `score`. */
export function vector(score: number, dimensions: number): number[] {
  const values = Array.from({ length: dimensions }, () => 0)
  values[0] = score
  values[1] = Math.sqrt(1 - score * score)
  return values
}
