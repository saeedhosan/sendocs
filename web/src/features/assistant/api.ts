import type { QaStatus } from '@/features/requests/types'
import { apiRequest, apiStream, withCsrfRetry } from '@/lib/api/client'

export type EnabledDocument = {
  documentId: string
  qaStatus: QaStatus
}

/** From the question endpoint's contract. */
export const MAX_QUESTION_LENGTH = 500

export type Citation = {
  n: number
  itemId: string
  itemLabel: string
  originalName: string
  page: number | null
}

export type AnswerEvent =
  | { event: 'stage'; data: { stage: 'thinking' } }
  | { event: 'citation'; data: Citation }
  | { event: 'token'; data: { text: string } }
  | { event: 'done'; data: { found: boolean; citations: number[]; message?: string } }
  | { event: 'error'; data: { error: { code: string; message: string } } }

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

  /** Ask about one ready document and stream the answer. */
  ask(
    requestId: string,
    itemId: string,
    question: string,
    signal: AbortSignal,
    onEvent: (event: AnswerEvent) => void,
  ): Promise<void> {
    return withCsrfRetry(async () => {
      const events = apiStream(`/requests/${encodeURIComponent(requestId)}/questions`, {
        method: 'POST',
        body: { question, itemId },
        signal,
      })

      for await (const { event, data } of events) {
        onEvent({ event, data: JSON.parse(data) } as AnswerEvent)
      }
    })
  },
}
