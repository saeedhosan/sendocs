import { cn } from 'cn'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { Citation } from '../api'
import type { Exchange } from '../hooks/useConversation'

export type ChatExchangeProps = {
  exchange: Exchange
  /** Absent while another answer is streaming. */
  onRetry?: () => void
  /** Downloads the cited file; files are never shown in the page. */
  onOpenCitation: (citation: Citation) => void
}

function sourceLabel({ n, itemLabel, originalName, page }: Citation): string {
  return `[${n}] ${itemLabel} · ${originalName}${page === null ? '' : ` · page ${page}`}`
}

/** Three moving dots until the first words arrive; still when motion is reduced. */
function TypingBubble() {
  return (
    <p className="self-start flex items-center gap-1 h-9 px-3.5 rounded-xl bg-surface-muted">
      <span className="sr-only">Reading your file…</span>
      {['[animation-delay:-0.3s]', '[animation-delay:-0.15s]', ''].map((delay) => (
        <span
          key={delay}
          aria-hidden="true"
          className={cn('size-1.5 rounded-full bg-ink-muted motion-safe:animate-bounce', delay)}
        />
      ))}
    </p>
  )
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
        <TypingBubble />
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
              <button
                type="button"
                className="text-left text-primary cursor-pointer underline-offset-3 hover:underline"
                aria-label={`Download ${sourceLabel(citation)}`}
                onClick={() => onOpenCitation(citation)}
              >
                {sourceLabel(citation)}
              </button>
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
