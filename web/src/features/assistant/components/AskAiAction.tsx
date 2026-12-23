import { CheckIcon, SparklesIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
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

/** The Ask AI button of one file. Problems are explained in the chat it opens. */
export function AskAiAction({ label, qaStatus, enabling, onAsk }: AskAiActionProps) {
  const preparing = enabling || isPreparing(qaStatus)

  return (
    <div className="flex items-center justify-center gap-2 min-h-8 text-xs text-ink-muted">
      <span role="status" className="inline-flex items-center gap-1.5 empty:hidden">
        {preparing ? (
          <Badge variant="secondary">
            <Spinner role="presentation" aria-label={undefined} />
            Preparing for AI…
          </Badge>
        ) : qaStatus === 'ready' ? (
          <Badge className="bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300">
            <CheckIcon aria-hidden="true" />
            Ready
          </Badge>
        ) : null}
      </span>
      {!preparing ? (
        <Button
          variant={qaStatus === 'ready' ? 'default' : 'outline'}
          size="sm"
          aria-label={`Ask AI about ${label}`}
          onClick={onAsk}
        >
          <SparklesIcon aria-hidden="true" data-icon="inline-start" />
          Ask AI
        </Button>
      ) : null}
    </div>
  )
}
