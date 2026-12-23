import { cn } from 'cn'

/** What the AI is doing, with three moving dots; still when motion is reduced. */
export function TypingBubble({ label }: { label: string }) {
  return (
    <p
      role="status"
      className="self-start flex items-center gap-2 h-9 px-3.5 rounded-xl bg-surface-muted text-ink-muted"
    >
      <span aria-hidden="true" className="flex items-center gap-1">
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
