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

/** One saved question about a file. */
export type SavedMessage = {
  id: string
  question: string
  /** Empty when nothing was answered or explained. */
  answer: string
  status: 'answered' | 'not_found' | 'incomplete'
  citations: Citation[]
  createdAt: string
}

/** The newest saved messages, oldest first; `nextCursor` loads the ones before. */
export type ConversationPage = {
  data: SavedMessage[]
  nextCursor: string | null
}

function conversationPath(requestId: string, itemId: string): string {
  return `/requests/${encodeURIComponent(requestId)}/items/${encodeURIComponent(itemId)}/conversation`
}

/** Browsers offer `randomUUID` only on HTTPS and localhost; the key is optional. */
function newIdempotencyKey(): string | undefined {
  return window.isSecureContext ? crypto.randomUUID() : undefined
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

  /** Load the saved chat about one file. It uses no AI and no quota. */
  conversation(
    requestId: string,
    itemId: string,
    { cursor, signal }: { cursor?: string; signal?: AbortSignal } = {},
  ): Promise<ConversationPage> {
    const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`

    return apiRequest<ConversationPage>(`${conversationPath(requestId, itemId)}${query}`, { signal })
  },

  clearConversation(requestId: string, itemId: string): Promise<void> {
    return withCsrfRetry(() =>
      apiRequest<void>(conversationPath(requestId, itemId), { method: 'DELETE' }),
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
        idempotencyKey: newIdempotencyKey(),
      })

      for await (const { event, data } of events) {
        onEvent({ event, data: JSON.parse(data) } as AnswerEvent)
      }
    })
  },
}
