/**
 * What makes stored vectors comparable: the embedding provider, model,
 * vector length, and preprocessing (extraction and chunking) version.
 * Vectors of two versions are never ranked together.
 */
export interface IndexVersion {
  /** Such as "openai/text-embedding-3-small@1536/p1". */
  id: string
  provider: string
  model: string
  dims: number
  preprocessing: number
}

export type IndexVersionSpec = Omit<IndexVersion, 'id'>

/**
 * A version from its parts. The id is stable, so the same settings always
 * name the same index.
 */
export function indexVersion(spec: IndexVersionSpec): IndexVersion {
  return { ...spec, id: `${spec.provider}/${spec.model}@${String(spec.dims)}/p${String(spec.preprocessing)}` }
}

/** "provider/model", as stored with each chunk. */
export function embeddingModelName(version: IndexVersionSpec): string {
  return `${version.provider}/${version.model}`
}

/** A version for an embedding model name such as "openai/text-embedding-3-small". */
export function indexVersionFor(modelName: string, dims: number, preprocessing: number): IndexVersion {
  const slash = modelName.indexOf('/')
  const provider = slash === -1 ? modelName : modelName.slice(0, slash)
  const model = slash === -1 ? modelName : modelName.slice(slash + 1)

  return indexVersion({ provider, model, dims, preprocessing })
}
