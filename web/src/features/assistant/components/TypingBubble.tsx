import { cn } from 'cn'

/** What the AI is doing, with three moving dots; still when motion is reduced. */
export function TypingBubble({ label }: { label: string }) {
  return (
    <p
      role="status"
      className="self-start flex items-center gap-2 min-h-9 max-w-[85%] px-3.5 py-2 rounded-xl bg-surface-muted text-ink-muted"
    >
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1">
        {['[animation-delay:-0.3s]', '[animation-delay:-0.15s]', ''].map((delay) => (
          <span
            key={delay}
            className={cn('size-1.5 rounded-full bg-ink-muted motion-safe:animate-bounce', delay)}
          />
        ))}
      </span>
      {label}
    </p>
  )
}
