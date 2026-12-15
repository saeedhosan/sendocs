import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../../app/providers/useAuth'
import { CheckIcon } from '../../../components/icons'
import { buttonVariants } from '../../../components/ui/button'
import { PLANS } from '../../account/lib/plans'

const planFeatures = (plan: (typeof PLANS)[number]): string[] => [
  plan.requests,
  plan.items,
  plan.fileSize,
  plan.storage,
]

export function PlansPage() {
  const { status } = useAuth()
  const [searchParams] = useSearchParams()
  const from = searchParams.get('from') ?? '/upgrade'

  function planHref(planId: string): string {
    const destination = `/upgrade/${planId}?from=${encodeURIComponent(from)}`

    return status === 'authenticated'
      ? destination
      : `/register?redirect=${encodeURIComponent(destination)}`
  }

  return (
    <div className="flex w-full flex-col items-center px-2 pb-12 pt-4 min-[360px]:px-4">
      <h1 className="text-center text-balance text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
        Plans that grow with you
      </h1>
      <p className="mt-3 max-w-xl text-center text-sm text-muted-foreground sm:text-base">
        Choose the plan that fits your document collection workflow.
      </p>

      <div className="mt-8 grid w-full max-w-6xl gap-5 md:grid-cols-3 md:items-stretch">
        {PLANS.map((plan) => (
          <article
            key={plan.id}
            className={`flex flex-col rounded-2xl border bg-card p-6 shadow-sm ${
              plan.id === 'pro' ? 'border-primary ring-1 ring-primary/20' : 'border-border'
            }`}
          >
            <div>
              <h2 className="text-xl font-semibold text-foreground">{plan.name}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {plan.id === 'free' ? 'Get started with Sendocs' : 'More capacity for your workflow'}
              </p>
              <div className="mt-6 flex items-baseline gap-2">
                <span className="text-4xl font-semibold tracking-tight text-foreground">
                  {plan.price.split(' / ')[0]}
                </span>
                {plan.id !== 'free' ? (
                  <span className="text-sm text-muted-foreground">USD / month</span>
                ) : null}
              </div>
            </div>

            <ul className="mt-6 flex flex-1 flex-col gap-3 border-t border-border pt-6 text-sm text-muted-foreground">
              {planFeatures(plan).map((feature) => (
                <li key={feature} className="flex items-start gap-2">
                  <CheckIcon size={16} className="mt-0.5 shrink-0 text-primary" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            <Link
              to={plan.id === 'free' ? '/register' : planHref(plan.id)}
              className={buttonVariants({
                size: 'lg',
                variant: plan.id === 'pro' ? 'default' : 'outline',
                className: 'mt-8 w-full',
              })}
            >
              {plan.id === 'free' ? 'Get started' : `Choose ${plan.name}`}
            </Link>

            {plan.id !== 'free' ? (
              <p className="mt-3 text-center text-xs text-muted-foreground">
                No commitment · Cancel anytime
              </p>
            ) : null}
          </article>
        ))}
      </div>

      <p className="mt-8 text-center text-xs text-muted-foreground">
        Prices are in USD. Applicable taxes are calculated at Stripe Checkout.
      </p>
    </div>
  )
}
