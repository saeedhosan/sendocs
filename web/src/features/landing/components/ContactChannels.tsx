import type { ComponentType } from 'react'
import { CalendarDays } from 'lucide-react'
import { LinkedInIcon, MailIcon, WhatsAppIcon } from '@/components/icons'
import { app } from '@/config/app'

type Channel = {
  icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>
  title: string
  body: string
  label: string
  href: string
  external?: boolean
}

/** Digits only, as wa.me expects. Empty when no number is configured. */
const whatsappNumber = app.social.whatsapp.replace(/\D/g, '')

const channels: Channel[] = [
  {
    icon: MailIcon,
    title: 'Email',
    body: 'Account, requests, billing, or privacy. One inbox for everything.',
    label: app.emails.contact,
    href: `mailto:${app.emails.contact}`,
  },
  ...(whatsappNumber
    ? [
        {
          icon: WhatsAppIcon,
          title: 'WhatsApp',
          body: 'Quick questions? Send us a message on WhatsApp.',
          label: 'Chat on WhatsApp',
          href: `https://wa.me/${whatsappNumber}`,
          external: true,
        },
      ]
    : []),
  ...(app.social.booking
    ? [
        {
          icon: CalendarDays,
          title: 'Book a call',
          body: 'Prefer to talk? Pick a time for a short call about Sendocs.',
          label: 'Schedule a call',
          href: app.social.booking,
          external: true,
        },
      ]
    : []),
  {
    icon: LinkedInIcon,
    title: 'LinkedIn',
    body: 'Follow along or reach out on LinkedIn.',
    label: 'Connect on LinkedIn',
    href: app.social.linkedin,
    external: true,
  },
]

/** Direct routes to the team, for people who would rather not use the form. */
export function ContactChannels() {
  return (
    <div className="flex flex-col gap-4">
      {channels.map((channel) => {
        const ChannelIcon = channel.icon
        return (
          <article
            key={channel.title}
            className="flex items-start gap-3.5 p-5 bg-surface border border-border rounded-[10px] shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
          >
            <span className="inline-flex shrink-0 items-center justify-center size-9 border border-border rounded-[8px] bg-surface-subtle text-primary">
              <ChannelIcon size={18} aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-[15px] leading-[1.5] font-semibold text-ink">{channel.title}</h2>
              <p className="text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
                {channel.body}
              </p>
              <a
                href={channel.href}
                {...(channel.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                className="truncate text-[0.8125rem] font-medium text-primary hover:underline"
              >
                {channel.label}
              </a>
            </div>
          </article>
        )
      })}
      <p className="px-1 text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
        We usually reply within 1 to 2 business days.
      </p>
    </div>
  )
}
