import { sql } from 'drizzle-orm'

import { db, type Database } from '../providers/database.js'

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Run the callback in a transaction scoped to one owner. Row-level security
 * on document_chunks then only matches that owner's rows. The setting is
 * local to the transaction, so it never leaks to the next use of the
 * pooled connection.
 */
export async function withOwner<T>(ownerId: string, callback: (tx: Transaction) => Promise<T>): Promise<T> {
  if (!UUID.test(ownerId)) {
    throw new Error('ownerId must be a UUID')
  }

  return db().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.owner_id', ${ownerId}, true)`)

    return callback(tx)
  })
}
