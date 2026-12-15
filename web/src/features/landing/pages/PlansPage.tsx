import { useSearchParams } from 'react-router-dom'
import { PlanCards } from '../components/PlanCards'

export function PlansPage() {
  const [searchParams] = useSearchParams()
  const from = searchParams.get('from') ?? '/upgrade'

  return (
    <div className="flex w-full flex-col items-center px-2 pb-12 pt-4 min-[360px]:px-4">
      <h1 className="text-center text-balance text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
        Plans that grow with you
      </h1>
      <p className="mt-3 max-w-xl text-center text-sm text-muted-foreground sm:text-base">
        Choose the plan that fits your document collection workflow.
      </p>

      <div className="mt-8 w-full">
        <PlanCards from={from} />
      </div>

      <p className="mt-8 text-center text-xs text-muted-foreground">
        Prices are in USD. Applicable taxes are calculated at Stripe Checkout.
      </p>
    </div>
  )
}
