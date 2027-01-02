import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { MicIcon, SendIcon, SquareIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { ConfirmDialog } from '@/features/requests/components/ConfirmDialog'
import type { QaStatus, RequestDocument, RequestItem } from '@/features/requests/types'
import { errorMessage } from '@/lib/api/errors'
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
 * The chat about one file. Opening it shows the saved chat and sends nothing to the AI.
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
  const { label, document: { originalName, qaStatus, qaRetrying } } = item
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
            <div className="flex items-center gap-1">
              {conversation.exchanges.length > 0 ? (
                <ClearChat conversation={conversation} fileName={originalName} />
              ) : null}
              <DialogClose
                render={<Button variant="ghost" size="icon-sm" aria-label="Close Ask AI" />}
              >
                <XIcon />
              </DialogClose>
            </div>
          </header>

          <Chat
            conversation={conversation}
            ready={qaStatus === 'ready'}
            retrying={qaRetrying}
            inputRef={inputRef}
            error={error}
            onOpenCitation={onOpenCitation}
          />
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}

function ClearChat({ conversation, fileName }: { conversation: Conversation; fileName: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function clear() {
    setBusy(true)
    setError(null)

    try {
      // The chat is empty after this, so the button and its dialog go away.
      await conversation.clear()
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Clear chat"
        title="Clear chat"
        disabled={conversation.streaming}
        onClick={() => {
          setError(null)
          setOpen(true)
        }}
      >
        <Trash2Icon />
      </Button>
      <ConfirmDialog
        open={open}
        busy={busy}
        title="Clear this chat?"
        description={
          <>
            This permanently deletes all questions and answers about “{fileName}”. The file stays.
            Questions you already used are not given back.
            {error !== null ? (
              <span role="alert" className="block mt-2 text-danger-text">
                {error}
              </span>
            ) : null}
          </>
        }
        confirmLabel="Clear chat"
        onCancel={() => setOpen(false)}
        onConfirm={() => void clear()}
      />
    </>
  )
}

function Chat({
  conversation: { exchanges, streaming, ask, history, reload, hasEarlier, loadEarlier },
  ready,
  retrying,
  inputRef,
  error,
  onOpenCitation,
}: Pick<AskAiPanelProps, 'error' | 'onOpenCitation'> & {
  conversation: Conversation
  ready: boolean
  retrying: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [question, setQuestion] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  // What was typed before speaking; spoken words are added after it.
  const typed = useRef('')
  const voice = useVoiceInput((spoken) =>
    setQuestion(`${typed.current}${spoken}`.slice(0, MAX_QUESTION_LENGTH)),
  )
  const [earlier, setEarlier] = useState<'idle' | 'loading' | 'error'>('idle')
  const canSend = question.trim() !== '' && !streaming && history === 'ready'
  const latest = exchanges.at(-1)

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [latest, error])

  async function showEarlier() {
    setEarlier('loading')

    try {
      await loadEarlier()
      setEarlier('idle')
    } catch {
      setEarlier('error')
    }
  }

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
        {hasEarlier ? (
          <div className="flex flex-col items-center gap-1.5">
            <Button
              variant="outline"
              size="xs"
              disabled={earlier === 'loading'}
              onClick={() => void showEarlier()}
            >
              Show earlier questions
            </Button>
            {earlier === 'error' ? (
              <p role="alert" className="text-xs text-danger-text">
                Earlier questions could not be loaded. Try again.
              </p>
            ) : null}
          </div>
        ) : null}
        {history === 'loading' ? (
          <p role="status" className="flex items-center gap-2 m-auto text-ink-muted">
            <Spinner aria-hidden="true" />
            Loading your chat…
          </p>
        ) : history === 'error' ? (
          <div role="alert" className="flex flex-col items-center gap-3 m-auto text-center">
            <p className="text-ink-muted">Your earlier chat could not be loaded.</p>
            <Button variant="outline" size="sm" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : exchanges.length === 0 ? (
          <p className="m-auto max-w-60 text-center text-ink-muted">
            {ready
              ? 'Ask anything about this file. Your chat is saved here until you clear it or delete the file.'
              : 'Ask anything about this file. The first answer takes longer, because I read the file first.'}
          </p>
        ) : (
          exchanges.map((exchange) => (
            <ChatExchange
              key={exchange.id}
              exchange={exchange}
              retrying={retrying}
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
            rows={1}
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
            : 'Answers come from your client’s file. AI can make mistakes.'}
        </p>
      </form>
    </>
  )
}
