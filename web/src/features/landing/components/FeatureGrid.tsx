import type { ComponentType } from 'react'
import { Plug } from 'lucide-react'
import { Link } from 'react-router-dom'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import {
  RuleIcon,
  DevicesIcon,
  KeyIcon,
  LockIcon,
  ShieldCheckIcon,
  ShieldPersonIcon,
  TableChartIcon,
  TrendingUpIcon,
} from '../../../components/icons'
import type { IconProps } from '../../../components/icons'

type Feature = {
  icon: ComponentType<IconProps>
  title: string
  body: string
}

const features: Feature[] = [
  {
    icon: ShieldPersonIcon,
    title: 'Your requests stay private',
    body: 'Sign in to your own owner account to create and manage every request.',
  },
  {
    icon: RuleIcon,
    title: 'Ask for exactly what you need',
    body: 'List each document you need, with clear instructions for every item.',
  },
  {
    icon: KeyIcon,
    title: 'Share one secure link',
    body: 'Clients get time-limited access through a link you can revoke anytime.',
  },
  {
    icon: TrendingUpIcon,
    title: "See what's still missing",
    body: 'Know at a glance which documents have arrived and which are outstanding.',
  },
  {
    icon: TableChartIcon,
    title: 'Everything in one dashboard',
    body: 'Review requests, manage links, and download collected files.',
  },
  {
    icon: DevicesIcon,
    title: 'Easy for your clients',
    body: 'Clients upload from any device without creating an account.',
  },
]

export function FeatureGrid() {
  return (
    <section id="features" className="flex scroll-mt-24 flex-col gap-8">
      <div className="flex flex-col gap-2 max-w-[36rem]">
        <h2 className="text-[24px] leading-[1.5] font-semibold tracking-tight text-ink sm:text-[1.625rem]">
          Everything you need to collect documents.
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          From creating a request to receiving private files, keep the document
          collection process in one place.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {features.map((feature) => {
          const FeatureIcon = feature.icon
          return (
            <article
              key={feature.title}
              className="flex flex-col gap-2 p-5 bg-surface border border-border rounded-[10px] shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
            >
              <span className="inline-flex items-center justify-center size-8 mb-1 border border-border rounded-[8px] bg-surface-subtle text-primary">
                <FeatureIcon size={18} />
              </span>
              <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">
                {feature.title}
              </h3>
              <p className="text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
                {feature.body}
              </p>
            </article>
          )
        })}
      </div>

      <div className="flex flex-col gap-4 p-5 bg-surface-subtle border border-border-subtle rounded-[10px] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-6">
        <div className="flex items-start gap-3.5 max-w-[42rem]">
          <span className="inline-flex shrink-0 items-center justify-center size-9 mt-0.5 border border-border rounded-[8px] bg-surface text-primary">
            <LockIcon size={20} />
          </span>
          <div className="flex flex-col gap-1">
            <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">
              Private file storage
            </h3>
            <p className="text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
              Validate uploads and keep files private with controlled downloads.
            </p>
          </div>
        </div>
        <p className="inline-flex items-center gap-1.5 font-mono text-[12px] leading-[1.5] text-ink-muted">
          <ShieldCheckIcon size={15} className="text-marketing-success" />
          <span>Zero public buckets</span>
        </p>
      </div>

      <div className="flex flex-col gap-4 p-5 bg-surface-subtle border border-border-subtle rounded-[10px] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-6">
        <div className="flex items-start gap-3.5 max-w-[42rem]">
          <span className="inline-flex shrink-0 items-center justify-center size-9 mt-0.5 border border-border rounded-[8px] bg-surface text-primary">
            <Plug size={20} aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">
              Works with your AI app
            </h3>
            <p className="text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
              Connect Claude or ChatGPT and ask about your document requests in a normal chat.
            </p>
          </div>
        </div>
        <Link
          to="/docs/mcp"
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'self-start sm:self-auto')}
        >
          See how to connect
        </Link>
      </div>
    </section>
  )
}
