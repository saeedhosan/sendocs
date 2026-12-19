import { useState } from 'react'
import type { FormEvent } from 'react'
import { FormField } from '@/components/forms/FormField'
import { CheckCircleIcon } from '@/components/icons'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { fieldErrors } from '@/features/auth/schemas'
import { errorMessage, validationErrors } from '@/lib/api/errors'
import { cn } from '@/lib/cn'
import { contactApi } from '../api'
import { CONTACT_TOPICS, contactSchema } from '../schemas'

/** Matches the shadcn Input so native select and textarea sit in the same form. */
const CONTROL =
  'w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40'

const EMPTY = { name: '', email: '', topic: 'support', message: '' }

type Fields = typeof EMPTY

export function ContactForm() {
  const [values, setValues] = useState<Fields>(EMPTY)
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)

  function update(field: keyof Fields, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => {
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const parsed = contactSchema.safeParse(values)

    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error))
      return
    }

    setErrors({})
    setSubmitting(true)

    try {
      await contactApi.send({ ...parsed.data, website })
      setSent(true)
    } catch (error) {
      const fields = validationErrors(error)

      if (Object.keys(fields).length > 0) {
        setErrors(fields)
      } else {
        setFormError(errorMessage(error))
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (sent) {
    return (
      <div
        role="status"
        className="flex flex-col items-start gap-3 p-6 bg-surface border border-border rounded-[10px] shadow-[0_1px_2px_rgba(0,0,0,0.02)] sm:p-8"
      >
        <span className="inline-flex items-center justify-center size-10 rounded-full bg-success-surface border border-success-border text-success">
          <CheckCircleIcon size={20} aria-hidden="true" />
        </span>
        <h2 className="text-xl leading-[1.5] font-semibold tracking-tight text-ink">
          Message sent
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Thanks, {values.name.trim()}. We sent a confirmation to{' '}
          <span className="font-medium text-ink">{values.email.trim()}</span> and will reply
          there, usually within 1 to 2 business days.
        </p>
        <Button
          variant="outline"
          className="mt-2"
          onClick={() => {
            setValues(EMPTY)
            setSent(false)
          }}
        >
          Send another message
        </Button>
      </div>
    )
  }

  return (
    <form
      className="flex flex-col gap-4 p-6 bg-surface border border-border rounded-[10px] shadow-[0_1px_2px_rgba(0,0,0,0.02)] sm:p-8"
      onSubmit={handleSubmit}
      noValidate
      aria-labelledby="contact-form-title"
    >
      <div className="flex flex-col gap-1">
        <h2 id="contact-form-title" className="text-xl leading-[1.5] font-semibold tracking-tight text-ink">
          Send us a message
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Tell us what you need and we&apos;ll get back to you by email.
        </p>
      </div>

      {formError ? <Alert variant="destructive">{formError}</Alert> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Name" error={errors.name}>
          <Input
            name="name"
            autoComplete="name"
            placeholder="Your name e.g Alex"
            value={values.name}
            onChange={(event) => update('name', event.target.value)}
          />
        </FormField>
        <FormField label="Email address" error={errors.email}>
          <Input
            type="email"
            name="email"
            autoComplete="email"
            placeholder="Your eamil e.g name@company.com"
            value={values.email}
            onChange={(event) => update('email', event.target.value)}
          />
        </FormField>
      </div>

      <FormField label="Topic" error={errors.topic}>
        <select
          name="topic"
          className={cn(
            CONTROL,
            'h-8 cursor-pointer bg-surface text-ink dark:scheme-dark [&_option]:bg-surface [&_option]:text-ink',
          )}
          value={values.topic}
          onChange={(event) => update('topic', event.target.value)}
        >
          {CONTACT_TOPICS.map((topic) => (
            <option key={topic.value} value={topic.value}>
              {topic.label}
            </option>
          ))}
        </select>
      </FormField>

      <FormField label="Message" error={errors.message}>
        <textarea
          name="message"
          rows={6}
          maxLength={5000}
          className={cn(CONTROL, 'min-h-32 resize-y py-2')}
          placeholder="How can we help?"
          value={values.message}
          onChange={(event) => update('message', event.target.value)}
        />
      </FormField>

      {/* Honeypot: hidden from people and assistive tech; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs leading-[1.5] text-ink-muted">
          We only use your details to reply to this message.
        </p>
        <Button type="submit" size="lg" disabled={submitting} className="sm:min-w-36">
          {submitting ? <Spinner data-icon="inline-start" /> : null}
          Send message
        </Button>
      </div>
    </form>
  )
}
