import type { QaStatus } from '@/features/requests/types'
import { apiRequest, withCsrfRetry } from '@/lib/api/client'

export type EnabledDocument = {
  documentId: string
  qaStatus: QaStatus
}

export const assistantApi = {
  /** Opt one uploaded document in to Ask AI, or retry it after a failure. */
  enableDocument(requestId: string, itemId: string): Promise<EnabledDocument> {
    return withCsrfRetry(() =>
      apiRequest<EnabledDocument>(
        `/requests/${encodeURIComponent(requestId)}/items/${encodeURIComponent(itemId)}/assistant`,
        { method: 'POST' },
      ),
    )
  },
}
