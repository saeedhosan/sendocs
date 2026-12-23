import { SendIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { QaStatus } from '@/features/requests/types'
import { MAX_QUESTION_LENGTH, type Citation } from '../api'
import type { Conversation } from '../hooks/useConversation'
import { isPreparing } from '../status'
import { ChatExchange } from './ChatExchange'

export type AskAiPanelProps = {
  qaStatus: QaStatus | null
  enabling: boolean
  conversation: Conversation
  onEnable: () => void
  onOpenCitation?: (citation: Citation) => void
  onClose: () => void
}

/** The chat about the open file, or why it cannot start yet. */
export function AskAiPanel({
  qaStatus,
  enabling,
  conversation,
  onEnable,
  onOpenCitation,
  onClose,
}: AskAiPanelProps) {
  const preparing = enabling || isPreparing(qaStatus)

  return (
    <section
      aria-label="Ask AI"
      className="absolute inset-0 z-10 flex flex-col bg-surface text-sm text-ink sm:static sm:w-96 sm:shrink-0 sm:border-l sm:border-border"
    >
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border">
        <h2 className="text-base font-medium">Ask AI about this file</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close Ask AI" onClick={onClose}>
          <XIcon />
        </Button>
      </header>

      {qaStatus === 'ready' ? (
        <Chat conversation={conversation} onOpenCitation={onOpenCitation} />
      ) : (
        <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center text-ink-muted">
          <p role="status" className="flex flex-col items-center gap-3">
            {preparing ? (
              <>
                <Spinner className="size-5" role="presentation" aria-label={undefined} />
                AI is reading this file. The chat opens when it is ready.
              </>
            ) : qaStatus === 'unsupported' ? (
              'Invalid file. AI found no text it can read, or the file is damaged or too long.'
            ) : (
              'AI couldn’t prepare this file.'
            )}
          </p>
          {!preparing ? (
            <Button variant="outline" size="sm" onClick={onEnable}>
              Try again
            </Button>
          ) : null}
        </div>
      )}
    </section>
  )
}

function Chat({
  conversation: { exchanges, streaming, ask },
  onOpenCitation,
}: Pick<AskAiPanelProps, 'conversation' | 'onOpenCitation'>) {
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const canSend = question.trim() !== '' && !streaming

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [exchanges])

  function submit() {
    if (canSend) {
      void ask(question.trim())
      setQuestion('')
    }
  }

  return (
    <>
      <div
        role="log"
        aria-label="Questions and answers"
        aria-busy={streaming}
        className="flex flex-col flex-1 gap-5 min-h-0 overflow-y-auto overscroll-contain p-4"
      >
        {exchanges.length === 0 ? (
          <p className="m-auto max-w-60 text-center text-ink-muted">
            Ask anything about this file. Each question is answered on its own.
          </p>
        ) : (
          exchanges.map((exchange) => (
            <ChatExchange
              key={exchange.id}
              exchange={exchange}
              onOpenCitation={onOpenCitation}
              onRetry={streaming ? undefined : () => void ask(exchange.question)}
            />
          ))
        )}
        <div ref={endRef} />
      </div>

      <form
        className="flex flex-col gap-2 p-4 border-t border-border"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={question}
            maxLength={MAX_QUESTION_LENGTH}
            aria-label="Your question"
            placeholder="Ask about this file"
            className="flex-1 min-w-0 resize-none rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit()
              }
            }}
          />
          <Button type="submit" size="icon-lg" aria-label="Send question" disabled={!canSend}>
            <SendIcon />
          </Button>
        </div>
        <p className="text-xs text-ink-muted">
          Answers come from your client’s file. Check them against the original.
        </p>
      </form>
    </>
  )
}
