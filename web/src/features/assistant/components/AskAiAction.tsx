import { SparklesIcon } from 'lucide-react'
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

/**
 * The Ask AI button of one file. It opens the chat, where the first question
 * prepares the file, and is filled once the file is ready.
 */
export function AskAiAction({ label, qaStatus, enabling, onAsk }: AskAiActionProps) {
  const preparing = enabling || isPreparing(qaStatus)
  const ready = !preparing && qaStatus === 'ready'

  return (
    <div className="flex items-center justify-center min-h-8">
      {/* The button shows these by its look alone. */}
      <span role="status" className="sr-only">
        {preparing ? `Preparing ${label} for AI` : ready ? `${label} is ready for questions` : ''}
      </span>
      <Button
        variant={ready ? 'default' : 'outline'}
        size="sm"
        aria-label={`Ask AI about ${label}`}
        onClick={onAsk}
      >
        {preparing ? (
          <Spinner data-icon="inline-start" role="presentation" aria-label={undefined} />
        ) : (
          <SparklesIcon aria-hidden="true" data-icon="inline-start" />
        )}
        {preparing ? 'Preparing…' : 'Ask AI'}
      </Button>
    </div>
  )
}
