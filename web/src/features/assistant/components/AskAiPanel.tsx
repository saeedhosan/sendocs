import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { MicIcon, SendIcon, SquareIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import type { QaStatus, RequestDocument, RequestItem } from '@/features/requests/types'
import { MAX_QUESTION_LENGTH, type Citation } from '../api'
import { useConversation, type Conversation } from '../hooks/useConversation'
import { useVoiceInput } from '../hooks/useVoiceInput'
import { ChatExchange } from './ChatExchange'

export type AskAiPanelProps = {
  requestId: string
  item: RequestItem & { document: RequestDocument }
  open: boolean
  /** What went wrong with the last action, such as a failed download. */
  error: string | null
  /** Prepares the file for the first question; see `useConversation`. */
  onPrepare: () => Promise<QaStatus>
  onOpenCitation: (citation: Citation) => void
  onClose: () => void
}

/**
 * The chat about one file. Opening it sends nothing; the first question does.
 * It sits beside the page, or over it on small screens, and is not modal. It
 * never shows the file.
 */
export function AskAiPanel({
  requestId,
  item,
  open,
  error,
  onPrepare,
  onOpenCitation,
  onClose,
}: AskAiPanelProps) {
  const { label, document: { originalName, qaStatus } } = item
  const conversation = useConversation(requestId, item.id, qaStatus, onPrepare)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      modal={false}
      disablePointerDismissal
    >
      <DialogPortal>
        <DialogPrimitive.Popup
          initialFocus={inputRef}
          className="fixed inset-0 z-50 flex flex-col bg-surface text-sm text-ink outline-none duration-200 data-open:animate-in data-open:slide-in-from-right data-closed:animate-out data-closed:slide-out-to-right sm:left-auto sm:top-14 sm:w-96 sm:border-l sm:border-border sm:shadow-xl"
        >
          <header className="flex items-start justify-between gap-3 px-4 py-3 border-b border-border">
            <div className="min-w-0">
              <DialogTitle>Ask AI</DialogTitle>
              <DialogDescription className="mt-1.5 text-xs truncate">
                {label} · {originalName}
              </DialogDescription>
            </div>
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" aria-label="Close Ask AI" />}
            >
              <XIcon />
            </DialogClose>
          </header>

          <Chat
            conversation={conversation}
            ready={qaStatus === 'ready'}
            inputRef={inputRef}
            error={error}
            onOpenCitation={onOpenCitation}
          />
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}

function Chat({
  conversation: { exchanges, streaming, ask },
  ready,
  inputRef,
  error,
  onOpenCitation,
}: Pick<AskAiPanelProps, 'error' | 'onOpenCitation'> & {
  conversation: Conversation
  ready: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [question, setQuestion] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  // What was typed before speaking; spoken words are added after it.
  const typed = useRef('')
  const voice = useVoiceInput((spoken) =>
    setQuestion(`${typed.current}${spoken}`.slice(0, MAX_QUESTION_LENGTH)),
  )
  const canSend = question.trim() !== '' && !streaming

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [exchanges, error])

  function submit() {
    if (canSend) {
      voice.cancel()
      void ask(question.trim())
      setQuestion('')
    }
  }

  function toggleVoice() {
    if (voice.listening) {
      voice.stop()
    } else {
      typed.current = question.trim() === '' ? '' : `${question.trimEnd()} `
      voice.start()
    }

    // So that Enter sends the spoken question.
    inputRef.current?.focus()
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
            {ready
              ? 'Ask anything about this file. Each question is answered on its own.'
              : 'Ask anything about this file. The first answer takes longer, because I read the file first.'}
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
        {error !== null ? (
          <p role="alert" className="text-xs text-danger-text">
            {error}
          </p>
        ) : null}
        <div ref={endRef} />
      </div>

      <form
        className="flex flex-col gap-1.5 px-4 pt-3 pb-2 border-t border-border"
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
            placeholder={voice.listening ? 'Listening…' : 'Ask about this file'}
            className="flex-1 min-w-0 resize-none rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            onChange={(event) => {
              voice.cancel()
              setQuestion(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit()
              }
            }}
          />
          {voice.supported ? (
            <Button
              type="button"
              variant={voice.listening ? 'destructive' : 'outline'}
              size="icon-lg"
              aria-label={voice.listening ? 'Stop listening' : 'Use your voice'}
              onClick={toggleVoice}
            >
              {voice.listening ? <SquareIcon /> : <MicIcon />}
            </Button>
          ) : null}
          <Button type="submit" size="icon-lg" aria-label="Send question" disabled={!canSend}>
            <SendIcon />
          </Button>
        </div>
        {voice.error !== null ? (
          <p role="alert" className="text-xs text-danger-text">
            {voice.error}
          </p>
        ) : null}
        <p className="text-xs text-ink-muted">
          {voice.listening
            ? 'Listening. Your browser may send your voice to its maker to turn it into text.'
            : 'Answers come from your client’s file. Check them against the original.'}
        </p>
      </form>
    </>
  )
}
