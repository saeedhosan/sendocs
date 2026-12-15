import { useLocation } from 'react-router-dom'
import { PlanCards } from './PlanCards'

export function PricingSection() {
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

      <PlanCards from={from} />
    </section>
  )
}
