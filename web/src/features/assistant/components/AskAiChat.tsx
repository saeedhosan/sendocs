import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { SendIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import type { RequestItem } from '@/features/requests/types'
import { MAX_QUESTION_LENGTH } from '../api'
import { useConversation } from '../hooks/useConversation'
import { isPreparing } from '../status'
import { ChatExchange } from './ChatExchange'

export type AskAiChatProps = {
  requestId: string
  items: RequestItem[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The chat beside the page, or over it on small screens. It is not modal, so
 * the owner can use the file list while reading an answer.
 */
export function AskAiChat({ requestId, items, open, onOpenChange }: AskAiChatProps) {
  const { exchanges, streaming, ask } = useConversation(requestId)
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const ready = items.filter(({ document }) => document?.qaStatus === 'ready')
  const preparing = items.some(({ document }) => isPreparing(document?.qaStatus ?? null))
  const canSend = question.trim() !== '' && !streaming && ready.length > 0

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [exchanges, open])

  function submit() {
    if (canSend) {
      void ask(question.trim())
      setQuestion('')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal={false} disablePointerDismissal>
      <DialogPortal>
        <DialogPrimitive.Popup
          initialFocus={inputRef}
          className="fixed inset-0 z-50 flex flex-col bg-surface text-sm text-ink outline-none duration-200 data-open:animate-in data-open:slide-in-from-right data-closed:animate-out data-closed:slide-out-to-right sm:left-auto sm:top-14 sm:w-96 sm:border-l sm:border-border sm:shadow-xl"
        >
          <header className="flex items-start justify-between gap-3 px-4 py-3 border-b border-border">
            <div className="min-w-0">
              <DialogTitle>Ask AI</DialogTitle>
              <DialogDescription className="mt-1.5 text-xs">
                {ready.length > 0
                  ? `Answers use: ${ready.map(({ label }) => label).join(', ')}`
                  : 'No file is ready for questions.'}
              </DialogDescription>
              {preparing ? (
                <p className="mt-1 text-xs text-ink-muted">
                  Files still being prepared are not searched yet.
                </p>
              ) : null}
            </div>
            <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close Ask AI" />}>
              <XIcon />
            </DialogClose>
          </header>

          <div
            role="log"
            aria-label="Questions and answers"
            aria-busy={streaming}
            className="flex flex-col flex-1 gap-5 overflow-y-auto overscroll-contain p-4"
          >
            {exchanges.length === 0 ? (
              <p className="m-auto max-w-60 text-center text-ink-muted">
                Ask anything about these files. Each question is answered on its own.
              </p>
            ) : (
              exchanges.map((exchange) => (
                <ChatExchange
                  key={exchange.id}
                  exchange={exchange}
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
                placeholder="Ask about these files"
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
              Answers come from your client’s files. Check them against the original.
            </p>
          </form>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}
