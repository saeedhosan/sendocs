import { closeDatabase } from '../app/providers/database.js'
import { backfillSearchVectors } from '../app/services/chunk-store.js'

/**
 * Fill what a migration left for the service to write, because it needs
 * AI_ENCRYPTION_KEY: the hashed search words of older chunks. Run after
 * every migration; safe to run again.
 */
export async function backfill(): Promise<void> {
  const vectors = await backfillSearchVectors()

  if (vectors > 0) {
    console.log(`Hashed the search words of ${String(vectors)} chunks.`)
  }
}

if (import.meta.main) {
  try {
    await backfill()
  } finally {
    await closeDatabase()
  }
}
