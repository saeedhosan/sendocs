import { and, eq, ne } from 'drizzle-orm'

import { type IndexVersionRow, indexVersions } from '../models/index-version.js'
import { configuredIndexVersion } from '../providers/ai.js'
import { db } from '../providers/database.js'
import { ApiError } from '../support/errors.js'
import type { IndexVersion } from '../support/index-version.js'
import { INDEX_LOCK, type Transaction, countIndexed, countMissing, deleteIndexChunks, lock } from './chunk-store.js'

export interface IndexVersions {
  /** Serves search and normal ingests. */
  active: IndexVersion
  /** The configured version; the same as active unless a migration is due. */
  target: IndexVersion
}

export interface IndexStatus extends IndexVersions {
  migrating: boolean
  /** Documents with chunks in the active version, and how many the target still lacks. */
  documents: { active: number; target: number; missing: number }
}

function toVersion(row: IndexVersionRow): IndexVersion {
  return { id: row.id, provider: row.provider, model: row.model, dims: row.dims, preprocessing: row.preprocessing }
}

async function row(tx: Transaction, id: string): Promise<IndexVersionRow | undefined> {
  const [found] = await tx.select().from(indexVersions).where(eq(indexVersions.id, id))

  return found
}

async function activeRow(tx: Transaction): Promise<IndexVersionRow | undefined> {
  const [found] = await tx.select().from(indexVersions).where(eq(indexVersions.state, 'active'))

  return found
}

/**
 * Bring the versions in line with the settings: the configured version
 * is registered, or "building" again if it was retired, so a migration
 * fills it; any other "building" version is retired, since the settings
 * moved on. With no active version yet, as on a new install, the
 * configured one becomes active at once. The active index is never
 * changed here; only activateIndexVersion() switches it.
 */
export async function syncIndexVersions(configured: IndexVersion = configuredIndexVersion()): Promise<IndexVersions> {
  return db().transaction(async (tx) => {
    await lock(tx, INDEX_LOCK)

    await tx
      .insert(indexVersions)
      .values({ ...configured, state: 'building' })
      .onConflictDoNothing()

    await tx
      .update(indexVersions)
      .set({ state: 'retired' })
      .where(and(eq(indexVersions.state, 'building'), ne(indexVersions.id, configured.id)))

    let active = await activeRow(tx)

    if (active === undefined) {
      await tx.update(indexVersions).set({ state: 'active', activatedAt: new Date() }).where(eq(indexVersions.id, configured.id))
      active = await row(tx, configured.id)
    } else if (active.id !== configured.id) {
      await tx
        .update(indexVersions)
        .set({ state: 'building' })
        .where(and(eq(indexVersions.id, configured.id), eq(indexVersions.state, 'retired')))
    }

    if (active === undefined) {
      throw new Error('No active index version')
    }

    return { active: toVersion(active), target: configured }
  })
}

/** The version search reads and normal ingests write. */
export async function activeIndexVersion(): Promise<IndexVersion> {
  return (await syncIndexVersions()).active
}

/**
 * The version an ingest writes: the active one, or the version a
 * migration names, which must be the active or the building one.
 */
export async function writableIndexVersion(id?: string): Promise<IndexVersion> {
  const { active, target } = await syncIndexVersions()

  if (id === undefined || id === active.id) {
    return active
  }

  if (id === target.id) {
    return target
  }

  throw new ApiError('index_retired', 'This index version is not being built.', 409, { active: active.id, target: target.id })
}

/** Which versions serve and which is being built, with migration progress. */
export async function indexStatus(): Promise<IndexStatus> {
  const versions = await syncIndexVersions()
  const migrating = versions.active.id !== versions.target.id
  const active = await countIndexed(versions.active.id)
  const missing = migrating ? await countMissing(db(), versions.active.id, versions.target.id) : 0

  return { ...versions, migrating, documents: { active, target: active - missing, missing } }
}

/**
 * Make the configured version the active one, in one transaction, once
 * it holds every document the active version can answer from, at the
 * same or a newer generation. The old version is retired with its chunks,
 * so configuring it again and activating it switches back without
 * re-embedding unchanged files. Writes wait for the switch, and a write
 * to the retired version afterwards is refused. Activating the active
 * version again does nothing.
 */
export async function activateIndexVersion(id: string): Promise<IndexVersions> {
  const configured = configuredIndexVersion()

  if (id !== configured.id) {
    throw new ApiError('index_not_configured', 'Only the configured index version can be activated.', 409, { target: configured.id })
  }

  await syncIndexVersions(configured)

  return db().transaction(async (tx) => {
    await lock(tx, INDEX_LOCK)

    const active = await activeRow(tx)

    if (active === undefined) {
      throw new Error('No active index version')
    }

    if (active.id === id) {
      return { active: toVersion(active), target: configured }
    }

    const missing = await countMissing(tx, active.id, id)

    if (missing > 0) {
      throw new ApiError('index_incomplete', 'The new index does not hold every document yet.', 409, { missing })
    }

    await tx.update(indexVersions).set({ state: 'retired' }).where(eq(indexVersions.id, active.id))
    await tx.update(indexVersions).set({ state: 'active', activatedAt: new Date() }).where(eq(indexVersions.id, id))

    return { active: configured, target: configured }
  })
}

/**
 * Delete a retired version and its chunks, once a switch back is no
 * longer wanted. The active and the building version are refused; an
 * unknown version is already gone.
 */
export async function pruneIndexVersion(id: string): Promise<void> {
  await syncIndexVersions()

  await db().transaction(async (tx) => {
    await lock(tx, INDEX_LOCK)

    const found = await row(tx, id)

    if (found === undefined) {
      return
    }

    if (found.state !== 'retired') {
      throw new ApiError('index_in_use', 'Only a retired index version can be pruned.', 409, { state: found.state })
    }

    await deleteIndexChunks(tx, id)
    await tx.delete(indexVersions).where(eq(indexVersions.id, id))
  })
}
