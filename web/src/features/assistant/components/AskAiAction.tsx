import { CheckIcon, CircleAlertIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { QaStatus } from '@/features/requests/types'
import { isPreparing } from '../status'

export type AskAiActionProps = {
  label: string
  qaStatus: QaStatus | null
  enabling: boolean
  onAsk: () => void
}

/** The Ask AI button of one file, with the state of its preparation. */
export function AskAiAction({ label, qaStatus, enabling, onAsk }: AskAiActionProps) {
  const preparing = enabling || isPreparing(qaStatus)
  const retry = qaStatus === 'failed' || qaStatus === 'unsupported'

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
            Ready
          </>
        ) : qaStatus === 'unsupported' ? (
          <>
            <CircleAlertIcon aria-hidden="true" className="size-3.5 text-destructive" />
            Invalid file
          </>
        ) : qaStatus === 'failed' ? (
          'AI couldn’t prepare this file'
        ) : null}
      </span>
      {!preparing ? (
        <Button
          variant={qaStatus === 'ready' ? 'default' : 'outline'}
          size="sm"
          aria-label={retry ? `Try Ask AI again for ${label}` : `Ask AI about ${label}`}
          onClick={onAsk}
        >
          {retry ? (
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
