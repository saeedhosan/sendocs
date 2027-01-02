import type { QaStatus, RequestItem } from '@/features/requests/types'

/**
 * The document is still being read; its status will change on its own. A
 * stale one is not: the next question prepares it again.
 */
export function isPreparing(status: QaStatus | null): boolean {
  return status === 'pending' || status === 'processing'
}

/** Copy only the Ask AI states in `latest` onto the same documents. */
export function mergeQaStatus(current: RequestItem[], latest: RequestItem[]): RequestItem[] {
  const statuses = new Map(
    latest.flatMap(({ document }) =>
      document ? [[document.id, document] as const] : [],
    ),
  )

  return current.map((item) => {
    const found = item.document ? statuses.get(item.document.id) : undefined

    return item.document && found
      ? {
          ...item,
          document: { ...item.document, qaStatus: found.qaStatus, qaRetrying: found.qaRetrying },
        }
      : item
  })
}
