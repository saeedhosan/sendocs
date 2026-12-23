import { CheckIcon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { toast } from '@/components/ui/toast'
import type { QaStatus } from '@/features/requests/types'
import { errorMessage } from '@/lib/api/errors'
import { assistantApi } from '../api'
import { isPreparing } from '../status'

export type AskAiActionProps = {
  requestId: string
  itemId: string
  label: string
  qaStatus: QaStatus | null
  onStatusChange: (documentId: string, qaStatus: QaStatus) => void
}

/** The Ask AI button of one file, replaced by its progress once pressed. */
export function AskAiAction({
  requestId,
  itemId,
  label,
  qaStatus,
  onStatusChange,
}: AskAiActionProps) {
  const [busy, setBusy] = useState(false)
  const preparing = busy || isPreparing(qaStatus)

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
    <div className="flex items-center justify-center gap-2 min-h-8 text-xs text-ink-muted">
      <span role="status" className="inline-flex items-center gap-1.5 empty:hidden">
        {preparing ? (
          <>
            <Spinner className="size-3.5" role="presentation" aria-label={undefined} />
            Preparing for AI…
          </>
        ) : qaStatus === 'ready' ? (
          <>
            <CheckIcon aria-hidden="true" className="size-3.5 text-green-700 dark:text-green-300" />
            Ready for questions
          </>
        ) : qaStatus === 'unsupported' ? (
          'AI can’t read this file'
        ) : qaStatus === 'failed' ? (
          'AI couldn’t prepare this file'
        ) : null}
      </span>
      {!preparing && (qaStatus === null || qaStatus === 'failed') ? (
        <Button
          variant="outline"
          size="sm"
          aria-label={
            qaStatus === 'failed' ? `Try Ask AI again for ${label}` : `Ask AI about ${label}`
          }
          onClick={() => void enable()}
        >
          {qaStatus === 'failed' ? (
            'Try again'
          ) : (
            <>
              <SparklesIcon aria-hidden="true" data-icon="inline-start" />
              Ask AI
            </>
          )}
        </Button>
      ) : null}
    </div>
  )
}
