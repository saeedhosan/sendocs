import { CtaSection } from '../components/CtaSection'
import { FaqSection } from '../components/FaqSection'
import { FeatureGrid } from '../components/FeatureGrid'
import { HeroSection } from '../components/HeroSection'
import { PricingSection } from '../components/PricingSection'
import { WorkflowSection } from '../components/WorkflowSection'
import { useScrollToHash } from '../hooks/useScrollToHash'

export function LandingPage() {
  useScrollToHash()

  return (
    <div className="flex flex-col w-full gap-16 py-10 md:gap-24 md:py-16">
      <HeroSection />
      <FeatureGrid />
      <WorkflowSection />
      <PricingSection />
      <FaqSection />
      <CtaSection />
    </div>
  )
}
