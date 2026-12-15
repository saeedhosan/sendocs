import { CheckIcon } from '../../../components/icons'
import { buttonVariants } from '../../../components/ui/button'
import { PLANS } from '../../account/lib/plans'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../../app/providers/useAuth'

const planFeatures = (plan: (typeof PLANS)[number]): string[] => [
  plan.requests,
  plan.items,
  plan.fileSize,
  plan.storage,
]

export function PricingSection() {
  const { status } = useAuth()
  const location = useLocation()
  const from = `${location.pathname}${location.search}`

  return (
    <section id="pricing" className="flex scroll-mt-24 flex-col gap-8">
      <div className="flex max-w-[36rem] flex-col gap-2">
        <h2 className="text-[24px] leading-[1.5] font-semibold tracking-tight text-ink sm:text-[1.625rem]">
          Pricing
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Start free and grow when you need to. Every plan includes secure document requests,
          client uploads, and private file storage.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PLANS.map((plan) => (
          <article
            key={plan.id}
            className={`flex flex-col gap-6 rounded-[10px] border p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] sm:p-6 ${
              plan.id === 'pro'
                ? 'border-primary bg-primary-soft'
                : 'border-border bg-surface'
            }`}
          >
            <div className="flex flex-col gap-2">
              <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">{plan.name}</h3>
              <p className="flex items-baseline gap-1 text-ink">
                <span className="text-3xl leading-none font-semibold tracking-tight">
                  {plan.price.split(' / ')[0]}
                </span>
                {plan.id !== 'free' && (
                  <span className="text-sm text-marketing-text-secondary">/ month</span>
                )}
              </p>
            </div>

            <ul className="flex flex-1 flex-col gap-3 border-t border-border-subtle pt-5">
              {planFeatures(plan).map((feature) => (
                <li
                  key={feature}
                  className="flex items-start gap-2 text-[0.8125rem] leading-[1.625] text-marketing-text-secondary"
                >
                  <CheckIcon size={16} className="mt-0.5 shrink-0 text-primary" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            <Link
              to={
                plan.id === 'free'
                  ? '/register'
                  : status === 'authenticated'
                    ? `/upgrade/${plan.id}?from=${encodeURIComponent(from)}`
                    : `/register?redirect=${encodeURIComponent(`/upgrade/${plan.id}?from=${encodeURIComponent(from)}`)}`
              }
              className={buttonVariants({
                size: 'lg',
                variant: plan.id === 'pro' ? 'default' : 'outline',
                className: 'w-full',
              })}
            >
              {plan.id === 'free' ? 'Get started' : `Choose ${plan.name}`}
            </Link>
          </article>
        ))}
      </div>
    </section>
  )
}
