import { useState } from 'react'
import { Button } from '@/components/ui/button'

type CopyFieldProps = {
  /** What the value is, for screen readers and the button. */
  label: string
  value: string
}

/** A value to paste somewhere else. It stays selectable when copying is blocked. */
export function CopyField({ label, value }: CopyFieldProps) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex w-full max-w-[36rem] items-center gap-2 rounded-[10px] border border-border bg-surface p-2 pl-4">
      <code className="min-w-0 flex-1 font-mono text-[0.8125rem] leading-[1.5] break-all text-ink select-all">
        {value}
      </code>
      <Button variant="outline" aria-label={`Copy ${label}`} onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <span role="status" className="sr-only">
        {copied ? 'Copied to clipboard' : ''}
      </span>
    </div>
  )
}
