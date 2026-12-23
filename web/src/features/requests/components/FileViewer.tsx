import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { DownloadIcon, SparklesIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { ErrorState, LoadingState } from '@/components/feedback'
import { AskAiPanel } from '@/features/assistant/components/AskAiPanel'
import type { Citation } from '@/features/assistant/api'
import { useConversation } from '@/features/assistant/hooks/useConversation'
import { requestsApi } from '../api'
import type { RequestDocument, RequestItem } from '../types'

export type FileViewerProps = {
  requestId: string
  item: RequestItem & { document: RequestDocument }
  /** Whether the chat is open beside the file. */
  asking: boolean
  enabling: boolean
  onAskingChange: (asking: boolean) => void
  onEnable: () => void
  onClose: () => void
}

/** Below Tailwind's `sm`, where the chat covers the file. */
const chatCoversFile = '(max-width: 639px)'

/** One file, full screen, with Ask AI beside it. */
export function FileViewer({
  requestId,
  item,
  asking,
  enabling,
  onAskingChange,
  onEnable,
  onClose,
}: FileViewerProps) {
  const { document } = item
  const conversation = useConversation(requestId, item.id)
  // Each opened source reloads the preview at its page, even the same one twice.
  const [target, setTarget] = useState<{ page: number | null; visit: number }>({
    page: null,
    visit: 0,
  })

  function openCitation({ page }: Citation) {
    setTarget(({ visit }) => ({ page, visit: visit + 1 }))

    if (window.matchMedia(chatCoversFile).matches) {
      onAskingChange(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPortal>
        <DialogPrimitive.Popup className="fixed inset-0 z-50 flex flex-col bg-canvas text-ink outline-none">
          <header className="flex items-center gap-2 px-3 py-2 border-b border-border bg-surface sm:px-4">
            <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close file" />}>
              <XIcon />
            </DialogClose>
            <div className="flex-1 min-w-0">
              <DialogTitle className="text-sm leading-tight truncate">{item.label}</DialogTitle>
              <p className="mt-0.5 font-mono text-xs text-ink-muted truncate">
                {document.originalName}
              </p>
            </div>
            {document.downloadUrl ? (
              <a
                className={buttonVariants({ variant: 'ghost', size: 'icon' })}
                href={document.downloadUrl}
                download={document.originalName}
                aria-label="Download file"
              >
                <DownloadIcon />
              </a>
            ) : null}
            <Button
              variant={asking ? 'secondary' : 'default'}
              aria-pressed={asking}
              onClick={() => onAskingChange(!asking)}
            >
              <SparklesIcon aria-hidden="true" data-icon="inline-start" />
              Ask AI
            </Button>
          </header>

          <div className="relative flex flex-1 min-h-0">
            <Preview key={target.visit} requestId={requestId} item={item} page={target.page} />
            {asking ? (
              <AskAiPanel
                qaStatus={document.qaStatus}
                enabling={enabling}
                conversation={conversation}
                onEnable={onEnable}
                onOpenCitation={document.previewUrl === null ? undefined : openCitation}
                onClose={() => onAskingChange(false)}
              />
            ) : null}
          </div>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}

/**
 * Signed URLs last five minutes, so the page's copy may have expired by the
 * time a file is opened; a fresh one is fetched each time.
 */
function Preview({
  requestId,
  item,
  page,
}: {
  requestId: string
  item: RequestItem
  page: number | null
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const itemId = item.id

  useEffect(() => {
    const controller = new AbortController()

    requestsApi
      .get(requestId, controller.signal)
      .then(({ items }) => {
        setUrl(items.find(({ id }) => id === itemId)?.document?.previewUrl ?? null)
        setStatus('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStatus('error')
        }
      })

    return () => controller.abort()
  }, [requestId, itemId, attempt])

  if (status === 'loading') {
    return (
      <div className="flex-1 min-w-0">
        <LoadingState title="Opening file" />
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="flex-1 min-w-0">
        <ErrorState
          message="We could not open this file."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setStatus('loading')
                setAttempt((count) => count + 1)
              }}
            >
              Retry
            </Button>
          }
        />
      </div>
    )
  }

  if (url === null) {
    return (
      <p className="flex-1 m-auto p-6 text-center text-sm text-ink-muted">
        This file type has no preview. Download it to view it.
      </p>
    )
  }

  if (item.document?.mimeType.startsWith('image/')) {
    return (
      <div className="flex flex-1 min-w-0 p-4 overflow-auto">
        <img src={url} alt={item.label} className="m-auto max-w-full max-h-full object-contain" />
      </div>
    )
  }

  // Browser PDF viewers open at `#page=`; the fragment is not part of the signature.
  const isPdf = item.document?.mimeType === 'application/pdf'

  // Not sandboxed: browsers refuse to open their PDF viewer in a sandbox. The
  // file is on the storage origin, so it cannot reach this page either way.
  return (
    <iframe
      src={isPdf && page !== null ? `${url}#page=${page}` : url}
      title={item.label}
      referrerPolicy="no-referrer"
      className="flex-1 min-w-0 border-0 bg-white"
    />
  )
}
