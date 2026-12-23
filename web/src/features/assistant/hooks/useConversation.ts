import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/api/client'
import { errorMessage } from '@/lib/api/errors'
import { assistantApi, type AnswerEvent, type Citation } from '../api'

export type Exchange = {
  id: number
  question: string
  answer: string
  /** What happens before the first words: a search of the file, then the model. */
  stage: 'finding' | 'thinking'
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

function fail(exchange: Exchange, error: Exchange['error']): Exchange {
  return {
    ...exchange,
    citations: [],
    status: exchange.answer === '' ? 'failed' : 'incomplete',
    error,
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

/** The questions asked while the file is open. Nothing is stored; each is answered on its own. */
export function useConversation(requestId: string, itemId: string) {
  const [exchanges, setExchanges] = useState<Exchange[]>([])
  const controller = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  const streaming = exchanges.some(({ status }) => status === 'streaming')

  useEffect(() => () => controller.current?.abort(), [])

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
        ...all,
        {
          id,
          question,
          answer: '',
          stage: 'finding',
          citations: [],
          status: 'streaming',
          error: null,
        },
      ])

      try {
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
    [requestId, itemId],
  )

  return { exchanges, streaming, ask }
}
