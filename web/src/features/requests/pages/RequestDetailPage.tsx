import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ErrorState, LoadingState } from '../../../components/feedback'
import { LinkOffIcon, TrashIcon } from '../../../components/icons'
import { PageHeader } from "@/components/PageHeader"
import { Progress } from "@/components/ui/progress"
import { toast } from "@/components/ui/toast"
import { assistantApi } from '@/features/assistant/api'
import { AskAiPanel } from '@/features/assistant/components/AskAiPanel'
import { useQaStatusPolling } from '@/features/assistant/hooks/useQaStatusPolling'
import { mergeQaStatus } from '@/features/assistant/status'
import { cn } from 'cn'
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ApiError } from '../../../lib/api/client'
import { errorMessage } from '../../../lib/api/errors'
import { formatDate } from '../../../lib/format'
import { progressIndicatorClass } from '../../../lib/progressStyles'
import { requestsApi } from '../api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ItemList } from '../components/ItemList'
import {
  linkState,
  linkStateLabel,
  percent,
  progressLabel,
  statusTone,
} from '../progress'
import type { QaStatus, RequestDetail, RequestItem } from '../types'

type ConfirmState =
  | { kind: 'revoke' }
  | { kind: 'delete-request' }
  | { kind: 'delete-document'; item: RequestItem }
  | null

function expiresLabel(iso: string, now: number = Date.now()): string {
  const days = Math.ceil((new Date(iso).getTime() - now) / 86_400_000)

  if (days <= 0) {
    return `Expired ${formatDate(iso)}`
  }

  return `Expires in ${days} day${days === 1 ? '' : 's'} (${formatDate(iso)})`
}

export function RequestDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [request, setRequest] = useState<RequestDetail | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'notfound'>(
    'loading',
  )
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const [busy, setBusy] = useState(false)
  // The file last asked about; closing the panel keeps its questions.
  const [chat, setChat] = useState<{ itemId: string; open: boolean } | null>(null)
  // Shown in the chat of the file it happened to.
  const [chatError, setChatError] = useState<{ itemId: string; message: string } | null>(null)
  const [enablingItemId, setEnablingItemId] = useState<string | null>(null)

  const load = useCallback(
    (requestId: string) => {
      return requestsApi
        .get(requestId)
        .then((data) => {
          setRequest(data)
          setStatus('ready')
        })
        .catch((error) => {
          // A rejected session is handled centrally: the shell clears it and
          // the route guard returns to sign-in.
          if (error instanceof ApiError && error.code === 'unauthenticated') {
            return
          }

          if (error instanceof ApiError && error.status === 404) {
            setStatus('notfound')
            return
          }

          setStatus('error')
        })
    },
    [],
  )

  useEffect(() => {
    void load(id)
  }, [id, load])

  const mergeItems = useCallback((latest: RequestItem[]) => {
    // Only statuses are merged, so a slow poll cannot undo a delete or revoke.
    setRequest((current) =>
      current && { ...current, items: mergeQaStatus(current.items, latest) },
    )
  }, [])

  useQaStatusPolling(id, request?.items ?? [], mergeItems)

  async function run(action: () => Promise<void>) {
    setBusy(true)

    try {
      await action()
      // The dialog closes only once the action succeeds; failures surface the
      // error and keep the confirmation open to retry.
      setConfirm(null)
    } catch (error) {
      toast.add({ type: 'error', title: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  function confirmRevoke() {
    void run(async () => {
      const updated = await requestsApi.revoke(id)
      setRequest(updated)
      toast.add({ type: 'success', title: 'Magic link revoked' })
    })
  }

  function confirmDeleteRequest() {
    void run(async () => {
      await requestsApi.remove(id)
      navigate('/dashboard', {
        replace: true,
        state: { notice: 'Request deleted' },
      })
    })
  }

  function confirmDeleteDocument(item: RequestItem) {
    void run(async () => {
      await requestsApi.removeDocument(id, item.id)
      await load(id)
      toast.add({
        type: 'success',
        title: `Deleted ${item.document?.originalName ?? item.label}`,
      })
    })
  }

  function updateQaStatus(documentId: string, qaStatus: QaStatus) {
    setRequest((current) =>
      current === null
        ? current
        : {
            ...current,
            items: current.items.map((item) =>
              item.document?.id === documentId
                ? { ...item, document: { ...item.document, qaStatus } }
                : item,
            ),
          },
    )
  }

  async function enableAskAi(item: RequestItem) {
    setChatError(null)
    setEnablingItemId(item.id)

    try {
      const enabled = await assistantApi.enableDocument(id, item.id)
      updateQaStatus(enabled.documentId, enabled.qaStatus)
    } catch (error) {
      setChatError({ itemId: item.id, message: errorMessage(error) })
    } finally {
      setEnablingItemId((current) => (current === item.id ? null : current))
    }
  }

  /** Open the chat about a file, preparing a new one. The chat offers retries. */
  function askAbout(item: RequestItem) {
    setChat({ itemId: item.id, open: true })

    setChatError(null)

    if (item.document?.qaStatus === null && enablingItemId !== item.id) {
      void enableAskAi(item)
    }
  }

  /** Download a cited file. Signed URLs last five minutes, so sign a fresh one. */
  async function downloadSource(itemId: string) {
    setChatError(null)

    try {
      const { items } = await requestsApi.get(id)
      const file = items.find((item) => item.id === itemId)?.document

      if (file?.downloadUrl) {
        const link = document.createElement('a')
        link.href = file.downloadUrl
        link.download = file.originalName
        link.click()
      } else {
        setChatError({ itemId, message: 'This file is no longer available.' })
      }
    } catch (error) {
      setChatError({ itemId, message: errorMessage(error) })
    }
  }

  function downloadDocument(item: RequestItem) {
    toast.add({
      type: 'success',
      title: `Downloading ${item.document?.originalName ?? item.label}`,
    })
  }

  if (status === 'loading') {
    return <LoadingState title="Loading request" />
  }

  if (status === 'notfound') {
    return (
      <ErrorState
        title="Request not found"
        message="This request does not exist or is no longer available."
        action={
          <Button variant="secondary" onClick={() => navigate('/dashboard')}>
            Back to requests
          </Button>
        }
      />
    )
  }

  if (status === 'error' || request === null) {
    return (
      <ErrorState
        message="We could not load this request."
        action={
          <Button variant="secondary" onClick={() => void load(id)}>
            Retry
          </Button>
        }
      />
    )
  }

  const chatItem = request.items.find((item) => item.id === chat?.itemId)

  return (
    <div
      className={cn(
        'flex flex-col gap-6 mb-20',
        // Keep the page clear of the open panel, less the page's own margin.
        chatItem?.document && chat?.open && 'lg:pr-[max(0px,calc(25rem-max(1.5rem,(100vw-70rem)/2)))]',
      )}
    >
      <PageHeader
        back={{ to: '/dashboard', label: 'Back to requests' }}
        title={request.title}
        badge={
          <Badge
            className={
              linkState(request) === 'active'
                ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300'
                : linkState(request) === 'revoked'
                  ? 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
            }
          >
            {linkStateLabel(linkState(request))}
          </Badge>
        }
        subtitle={expiresLabel(request.expiresAt)}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              className="rounded-[10px]"
              onClick={() => setConfirm({ kind: 'revoke' })}
              disabled={linkState(request) !== 'active'}
            >
              <LinkOffIcon data-icon="inline-start" size={16} />
              Revoke link
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="rounded-[10px]"
              onClick={() => setConfirm({ kind: 'delete-request' })}
            >
              <TrashIcon data-icon="inline-start" size={16} />
              Delete request
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-ink">
            {progressLabel(request.uploaded, request.total)}
          </span>
          <span className="font-mono text-ink-muted">
            {percent(request.uploaded, request.total)}%
          </span>
        </div>
        <Progress
          value={percent(request.uploaded, request.total)}
          aria-label={progressLabel(request.uploaded, request.total)}
          className={progressIndicatorClass(statusTone(request))}
        />
      </div>

      <section className="flex flex-col gap-3 my-2 p-4 border border-border rounded-[10px] bg-surface sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-medium text-ink">Client portal link</p>
          <p className="mt-1.5 text-xs text-ink-muted">
            {linkState(request) === 'active'
              ? expiresLabel(request.expiresAt)
              : linkStateLabel(linkState(request))}
          </p>
        </div>
        <span className="text-xs text-ink-muted">Shown once at creation</span>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="px-1 text-[0.6875rem] font-semibold tracking-[0.06em] uppercase text-ink-muted">
          Requested Documents
        </h2>
        <ItemList
          items={request.items}
          enablingItemId={enablingItemId}
          onAsk={askAbout}
          onDeleteDocument={(item) =>
            setConfirm({ kind: 'delete-document', item })
          }
          onDownloadDocument={downloadDocument}
        />
        {request.uploaded > 0 ? (
          <p className="px-1 text-xs text-ink-muted">
            Ask AI sends only the files you choose to our AI provider, which keeps data
            under its own API terms.
          </p>
        ) : null}
      </section>

      {chatItem?.document ? (
        <AskAiPanel
          key={chatItem.document.id}
          requestId={request.id}
          item={{ ...chatItem, document: chatItem.document }}
          open={chat?.open ?? false}
          enabling={enablingItemId === chatItem.id}
          error={chatError?.itemId === chatItem.id ? chatError.message : null}
          onEnable={() => void enableAskAi(chatItem)}
          onOpenCitation={({ itemId }) => void downloadSource(itemId)}
          onClose={() => setChat({ itemId: chatItem.id, open: false })}
        />
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        busy={busy}
        tone={confirm?.kind === 'revoke' ? 'default' : 'danger'}
        title={
          confirm?.kind === 'revoke'
            ? 'Revoke client link?'
            : confirm?.kind === 'delete-request'
              ? 'Delete this request?'
              : 'Delete document?'
        }
        description={
          confirm?.kind === 'revoke'
            ? 'Are you sure you want to revoke this link? The client will immediately lose access. This action cannot be undone.'
            : confirm?.kind === 'delete-request'
              ? `Are you sure you want to delete this request? This permanently removes the request and all ${request.uploaded} uploaded document${request.uploaded === 1 ? '' : 's'}. This action cannot be undone.`
              : confirm?.kind === 'delete-document'
                ? `Are you sure you want to permanently delete "${confirm.item.document?.originalName ?? confirm.item.label}"?`
                : ''
        }
        confirmLabel={
          confirm?.kind === 'revoke'
            ? 'Revoke link'
            : confirm?.kind === 'delete-request'
              ? 'Delete request'
              : 'Delete'
        }
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === 'revoke') {
            confirmRevoke()
          } else if (confirm?.kind === 'delete-request') {
            confirmDeleteRequest()
          } else if (confirm?.kind === 'delete-document') {
            confirmDeleteDocument(confirm.item)
          }
        }}
      />
    </div>
  )
}
