import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { QaStatus, RequestDocument, RequestItem } from '@/features/requests/types'
import { AssistantDocumentRow } from './AssistantDocumentRow'

export type AskAiPanelProps = {
  requestId: string
  items: RequestItem[]
  onStatusChange: (documentId: string, qaStatus: QaStatus) => void
}

type UploadedItem = RequestItem & { document: RequestDocument }

function isUploaded(item: RequestItem): item is UploadedItem {
  return item.document !== null
}

/**
 * Opening the panel never sends a file to the AI service: the owner enables
 * each document explicitly.
 */
export function AskAiPanel({ requestId, items, onStatusChange }: AskAiPanelProps) {
  const [open, setOpen] = useState(false)
  const headingId = useId()
  const contentId = useId()
  const uploaded = items.filter(isUploaded)
  const empty = uploaded.length === 0
  const expanded = open && !empty

  return (
    <section
      aria-labelledby={headingId}
      className="border border-border rounded-[10px] bg-surface"
    >
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-medium text-ink">
            Ask AI
          </h2>
          <p className="mt-1 text-xs text-ink-muted">
            {empty
              ? 'Available once your client uploads a document.'
              : 'Choose which documents AI can use to answer your questions.'}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="rounded-[10px]"
          aria-expanded={expanded}
          aria-controls={expanded ? contentId : undefined}
          disabled={empty}
          onClick={() => setOpen(!expanded)}
        >
          {expanded ? 'Close Ask AI' : 'Open Ask AI'}
        </Button>
      </div>

      {expanded ? (
        <div id={contentId} className="border-t border-border-subtle">
          <ul className="list-none">
            {uploaded.map((item) => (
              <AssistantDocumentRow
                key={item.document.id}
                requestId={requestId}
                itemId={item.id}
                label={item.label}
                document={item.document}
                onStatusChange={onStatusChange}
              />
            ))}
          </ul>
          <p className="px-4 py-3 border-t border-border-subtle text-xs text-ink-muted">
            Only documents you enable are sent to our AI provider, which keeps data
            under its own API terms. Answers come from files your client uploaded, so
            check them against the original.
          </p>
        </div>
      ) : null}
    </section>
  )
}
