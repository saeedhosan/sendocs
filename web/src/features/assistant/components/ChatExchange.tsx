import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { Citation } from '../api'
import type { Exchange } from '../hooks/useConversation'
import { TypingBubble } from './TypingBubble'

const stageLabel = {
  reading: 'Reading…',
  finding: 'Finding…',
  thinking: 'Thinking…',
} satisfies Record<Exchange['stage'], string>

/** Says nothing about the real error, which stays on the server. */
const retryingLabel = 'AI is busy right now. Trying again, this can take a few minutes.'

export type ChatExchangeProps = {
  exchange: Exchange
  /** Reading the file failed and is being tried again. */
  retrying: boolean
  /** Absent while another answer is streaming. */
  onRetry?: () => void
  /** Downloads the cited file; files are never shown in the page. */
  onOpenCitation: (citation: Citation) => void
}

function sourceLabel({ n, itemLabel, originalName, page }: Citation): string {
  return `[${n}] ${itemLabel} · ${originalName}${page === null ? '' : ` · page ${page}`}`
}

/** One question and its answer. Model output is only ever rendered as text. */
export function ChatExchange({ exchange, retrying, onRetry, onOpenCitation }: ChatExchangeProps) {
  const { question, answer, citations, status, error } = exchange
  const quotaUsed = error?.code === 'question_quota_exhausted'

  return (
    <article className="flex flex-col gap-2.5">
      <p className="self-end max-w-[85%] px-3 py-2 rounded-xl bg-primary text-primary-foreground whitespace-pre-wrap wrap-anywhere">
        {question}
      </p>

      {status === 'streaming' && answer === '' ? (
        <TypingBubble
          label={exchange.stage === 'reading' && retrying ? retryingLabel : stageLabel[exchange.stage]}
        />
      ) : null}

      {answer !== '' ? (
        <p className="leading-relaxed whitespace-pre-wrap wrap-anywhere">{answer}</p>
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
