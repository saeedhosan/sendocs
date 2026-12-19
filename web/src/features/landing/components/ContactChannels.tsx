import { CreditCard, LifeBuoy, ShieldCheck, type LucideIcon } from 'lucide-react'
import { app } from '@/config/app'

type Channel = {
  icon: LucideIcon
  title: string
  body: string
  email: string
}

const channels: Channel[] = [
  {
    icon: LifeBuoy,
    title: 'Support',
    body: 'Help with your account, requests, links, or uploads.',
    email: app.emails.contact,
  },
  {
    icon: CreditCard,
    title: 'Billing',
    body: 'Plans, invoices, payments, and subscription changes.',
    email: app.emails.billing,
  },
  {
    icon: ShieldCheck,
    title: 'Privacy',
    body: 'Data requests and questions about how files are handled.',
    email: app.emails.privacy,
  },
]

/** Direct email routes, for people who would rather not use the form. */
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
                href={`mailto:${channel.email}`}
                className="truncate text-[0.8125rem] font-medium text-primary hover:underline"
              >
                {channel.email}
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
