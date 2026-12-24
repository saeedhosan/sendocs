import { SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { QaStatus } from '@/features/requests/types'

export type AskAiActionProps = {
  label: string
  qaStatus: QaStatus | null
  onAsk: () => void
}

/**
 * The Ask AI button of one file. It opens the chat, where the first question
 * prepares the file, and is filled once the file is ready.
 * Progress shows only in the chat.
 */
export function AskAiAction({ label, qaStatus, onAsk }: AskAiActionProps) {
  const ready = qaStatus === 'ready'

  return (
    <div className="flex items-center justify-center min-h-8">
      {/* The button shows this by its look alone. */}
      <span role="status" className="sr-only">
        {ready ? `${label} is ready for questions` : ''}
      </span>
      <Button
        variant={ready ? 'default' : 'outline'}
        size="sm"
        aria-label={`Ask AI about ${label}`}
        onClick={onAsk}
      >
        <SparklesIcon aria-hidden="true" data-icon="inline-start" />
        Ask AI
      </Button>
    </div>
  )
}
