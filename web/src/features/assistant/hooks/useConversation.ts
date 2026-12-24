import { useCallback, useEffect, useRef, useState } from 'react'
import type { QaStatus } from '@/features/requests/types'
import { ApiError } from '@/lib/api/client'
import { errorMessage } from '@/lib/api/errors'
import { assistantApi, type AnswerEvent, type Citation, type SavedMessage } from '../api'
import { isPreparing } from '../status'

export type Exchange = {
  /** A saved message has the API's id; one asked on this page has a number. */
  id: string | number
  question: string
  answer: string
  /** What happens before the first words: the file is prepared, searched, then answered from. */
  stage: 'reading' | 'finding' | 'thinking'
  citations: Citation[]
  /** `incomplete`: failed after some text; `failed`: failed before any. */
  status: 'streaming' | 'answered' | 'not_found' | 'incomplete' | 'failed'
  error: { code: string; message: string } | null
}

const interrupted = {
  code: 'ai_unavailable',
  message: 'The answer could not be completed.',
}

const notFound =
  'I couldn’t find an answer to that in this file. Try asking it another way, or ask for a summary.'

function unreadable(qaStatus: QaStatus | null) {
  return qaStatus === 'unsupported'
    ? {
        code: 'document_unsupported',
        message: 'I can’t read this file. It has no text I can find, or it is damaged or too long.',
      }
    : {
        code: 'document_failed',
        message: 'I couldn’t read this file. This is usually temporary, so please try again.',
      }
}

function fail(exchange: Exchange, error: Exchange['error']): Exchange {
  return {
    ...exchange,
    citations: [],
    status: exchange.answer === '' ? 'failed' : 'incomplete',
    error,
  }
}

function fromSaved({ id, question, answer, status, citations }: SavedMessage): Exchange {
  const exchange: Exchange = {
    id,
    question,
    answer,
    stage: 'thinking',
    citations,
    status: 'answered',
    error: null,
  }

  switch (status) {
    case 'answered':
      return exchange
    case 'not_found':
      return { ...exchange, status, answer: answer === '' ? notFound : answer }
    case 'incomplete':
      return fail(exchange, interrupted)
  }
}

function applyEvent(exchange: Exchange, { event, data }: AnswerEvent): Exchange {
  if (exchange.status !== 'streaming') {
    return exchange
  }

  switch (event) {
    case 'stage':
      return { ...exchange, stage: data.stage }
    case 'citation':
      return { ...exchange, citations: [...exchange.citations, data] }
    case 'token':
      return { ...exchange, answer: exchange.answer + data.text }
    case 'done':
      return data.found
        ? {
            ...exchange,
            status: 'answered',
            citations: exchange.citations.filter(({ n }) => data.citations.includes(n)),
          }
        : // Text streams before the verdict, so an unsupported answer is withdrawn
          // and replaced by the AI's explanation, or a fixed one.
          { ...exchange, status: 'not_found', answer: data.message ?? notFound, citations: [] }
    case 'error':
      return fail(exchange, data.error)
    default:
      return exchange
  }
}

export type Conversation = ReturnType<typeof useConversation>

/**
 * The chat about one file: its saved messages, then the questions asked on this page. The API
 * saves each one and gives the AI the earlier ones, so nothing is sent back from here.
 * A file that is not ready is prepared by the first question, which then waits for it.
 * `onPrepare` starts that and resolves to the new status; `qaStatus` must follow it.
 */
export function useConversation(
  requestId: string,
  itemId: string,
  qaStatus: QaStatus | null,
  onPrepare: () => Promise<QaStatus>,
) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  // A file never sent to the AI has no chat to load.
  const [history, setHistory] = useState<'loading' | 'error' | 'ready'>(
    qaStatus === null ? 'ready' : 'loading',
  )
  const [earlierCursor, setEarlierCursor] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  /** Set while a question waits for the file. */
  const onPrepared = useRef<((qaStatus: QaStatus | null) => void) | null>(null)
  const streaming = exchanges.some(({ status }) => status === 'streaming')

  useEffect(() => () => controller.current?.abort(), [])

  useEffect(() => {
    if (history !== 'loading') {
      return
    }

    const loading = new AbortController()

    assistantApi.conversation(requestId, itemId, { signal: loading.signal }).then(
      ({ data, nextCursor }) => {
        if (!loading.signal.aborted) {
          setExchanges(data.map(fromSaved))
          setEarlierCursor(nextCursor)
          setHistory('ready')
        }
      },
      () => {
        if (!loading.signal.aborted) {
          setHistory('error')
        }
      },
    )

    return () => loading.abort()
  }, [requestId, itemId, history])

  const reload = useCallback(() => setHistory('loading'), [])

  /** Add the messages before the oldest one shown. */
  const loadEarlier = useCallback(async () => {
    if (earlierCursor !== null) {
      const { data, nextCursor } = await assistantApi.conversation(requestId, itemId, {
        cursor: earlierCursor,
      })
      setExchanges((all) => [...data.map(fromSaved), ...all])
      setEarlierCursor(nextCursor)
    }
  }, [requestId, itemId, earlierCursor])

  /** Delete the saved chat for good. */
  const clear = useCallback(async () => {
    await assistantApi.clearConversation(requestId, itemId)
    setExchanges([])
    setEarlierCursor(null)
  }, [requestId, itemId])

  useEffect(() => {
    if (!isPreparing(qaStatus)) {
      onPrepared.current?.(qaStatus)
      onPrepared.current = null
    }
  }, [qaStatus])

  const ask = useCallback(
    async (question: string) => {
      const id = nextId.current++
      const { signal } = (controller.current = new AbortController())

      function update(change: (exchange: Exchange) => Exchange) {
        if (!signal.aborted) {
          setExchanges((all) => all.map((entry) => (entry.id === id ? change(entry) : entry)))
        }
      }

      setExchanges((all) => [
        // Like the API, a question asked again replaces its unanswered attempts.
        ...all.filter(
          (entry) =>
            entry.question !== question ||
            (entry.status !== 'incomplete' && entry.status !== 'failed'),
        ),
        {
          id,
          question,
          answer: '',
          stage: qaStatus === 'ready' ? 'finding' : 'reading',
          citations: [],
          status: 'streaming',
          error: null,
        },
      ])

      try {
        if (qaStatus !== 'ready') {
          let prepared: QaStatus | null = isPreparing(qaStatus) ? qaStatus : await onPrepare()

          if (isPreparing(prepared)) {
            prepared = await new Promise<QaStatus | null>((resolve) => {
              onPrepared.current = resolve
            })
          }

          if (prepared !== 'ready') {
            update((entry) => fail(entry, unreadable(prepared)))
            return
          }

          update((entry) => ({ ...entry, stage: 'finding' }))
        }

        await assistantApi.ask(requestId, itemId, question, signal, (event) =>
          update((entry) => applyEvent(entry, event)),
        )
        // The stream closed without a final event.
        update((entry) => (entry.status === 'streaming' ? fail(entry, interrupted) : entry))
      } catch (error) {
        update((entry) =>
          fail(
            entry,
            error instanceof ApiError
              ? { code: error.code, message: errorMessage(error) }
              : interrupted,
          ),
        )
      }
    },
    [requestId, itemId, qaStatus, onPrepare],
  )

  return {
    exchanges,
    streaming,
    ask,
    history,
    reload,
    hasEarlier: earlierCursor !== null,
    loadEarlier,
    clear,
  }
}
