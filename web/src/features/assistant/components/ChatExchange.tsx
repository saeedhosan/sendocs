import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { Citation } from '../api'
import type { Exchange } from '../hooks/useConversation'

export type ChatExchangeProps = {
  exchange: Exchange
  /** Absent while another answer is streaming. */
  onRetry?: () => void
  /** Absent when the file cannot be shown, so sources are plain text. */
  onOpenCitation?: (citation: Citation) => void
}

function sourceLabel({ n, itemLabel, originalName, page }: Citation): string {
  return `[${n}] ${itemLabel} · ${originalName}${page === null ? '' : ` · page ${page}`}`
}

/** One question and its answer. Model output is only ever rendered as text. */
export function ChatExchange({ exchange, onRetry, onOpenCitation }: ChatExchangeProps) {
  const { question, answer, citations, status, error } = exchange
  const quotaUsed = error?.code === 'question_quota_exhausted'

  return (
    <article className="flex flex-col gap-2.5">
      <p className="self-end max-w-[85%] px-3 py-2 rounded-xl bg-primary text-primary-foreground whitespace-pre-wrap wrap-anywhere">
        {question}
      </p>

      {status === 'streaming' && answer === '' ? (
        <p className="flex items-center gap-2 text-ink-muted">
          <Spinner className="size-3.5" role="presentation" aria-label={undefined} />
          Reading your files…
        </p>
      ) : null}

      {answer !== '' ? (
        <p className="leading-relaxed whitespace-pre-wrap wrap-anywhere">{answer}</p>
      ) : null}

      {status === 'not_found' ? (
        <p className="text-ink-secondary">I couldn’t find this in the uploaded files.</p>
      ) : null}

      {status === 'answered' && citations.length > 0 ? (
        <ul aria-label="Sources" className="flex flex-col gap-1 list-none text-xs text-ink-muted">
          {citations.map((citation) => (
            <li key={citation.n} className="wrap-anywhere">
              {onOpenCitation ? (
                <button
                  type="button"
                  className="text-left text-primary cursor-pointer underline-offset-3 hover:underline"
                  onClick={() => onOpenCitation(citation)}
                >
                  {sourceLabel(citation)}
                </button>
              ) : (
                sourceLabel(citation)
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {error !== null ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-danger-text">
          <p>
            {status === 'incomplete' ? 'This answer is incomplete. ' : ''}
            {error.message}
          </p>
          {quotaUsed ? (
            <Link to="/account/billing" className="font-medium text-primary underline">
              View plans
            </Link>
          ) : onRetry ? (
            <Button variant="outline" size="xs" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
