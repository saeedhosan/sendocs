import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import type { QaStatus, RequestDocument } from '@/features/requests/types'
import { errorMessage } from '@/lib/api/errors'
import { assistantApi } from '../api'

const statusLabels: Record<QaStatus, string> = {
  pending: 'Preparing this document',
  processing: 'Preparing this document',
  stale: 'Preparing this document',
  ready: 'Ready for questions',
  failed: 'Could not prepare this document',
  unsupported: 'Not supported',
}

export type AssistantDocumentRowProps = {
  requestId: string
  itemId: string
  label: string
  document: RequestDocument
  onStatusChange: (documentId: string, qaStatus: QaStatus) => void
}

export function AssistantDocumentRow({
  requestId,
  itemId,
  label,
  document,
  onStatusChange,
}: AssistantDocumentRowProps) {
  const [busy, setBusy] = useState(false)
  const { qaStatus } = document
  const canEnable = qaStatus === null || qaStatus === 'failed'
  const action = qaStatus === 'failed' ? 'Try again' : 'Enable'

  async function enable() {
    setBusy(true)

    try {
      const enabled = await assistantApi.enableDocument(requestId, itemId)
      onStatusChange(enabled.documentId, enabled.qaStatus)
    } catch (error) {
      toast.add({ type: 'error', title: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 border-b border-border-subtle last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{label}</p>
        <p className="mt-0.5 font-mono text-xs text-ink-muted truncate">
          {document.originalName}
        </p>
      </div>
      <div className="flex items-center">
        <span role="status" className="not-last:not-empty:mr-3 text-xs text-ink-muted">
          {qaStatus === null ? '' : statusLabels[qaStatus]}
        </span>
        {canEnable ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`${action}: Ask AI for ${label}`}
            disabled={busy}
            onClick={() => void enable()}
          >
            {action}
          </Button>
        ) : null}
      </div>
    </li>
  )
}
