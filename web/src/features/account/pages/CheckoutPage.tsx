import { useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api/client'
import { billingApi } from '../api'
import { isStripeCheckoutUrl, PLANS } from '../lib/plans'
import type { PaidPlanId } from '../types'

export function CheckoutPage() {
  const location = useLocation()
  const { plan: routePlan } = useParams()
  const [searchParams] = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const plan = routePlan ?? searchParams.get('plan')
  const from = searchParams.get('from')
  const paidPlan: PaidPlanId | null = plan === 'pro' || plan === 'max' ? plan : null

  if (location.pathname.endsWith('/success')) {
    return <ResultPage title="Payment successful" message="Stripe has received your payment. Your plan will appear as soon as the payment webhook is confirmed." />
  }

  if (location.pathname.endsWith('/failure')) {
    return <ResultPage title="Payment cancelled" message="No payment was taken and your plan has not changed." />
  }

  const selected = PLANS.find((item) => item.id === paidPlan)

  async function continueToPayment() {
    if (paidPlan === null) {
      return
    }

    setOpening(true)
    setError(null)

    try {
      const { url } = await billingApi.startCheckout(paidPlan)

      if (!isStripeCheckoutUrl(url)) {
        throw new Error('Unexpected Stripe URL')
      }

      window.location.assign(url)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'We could not open checkout. Try again in a moment.')
      setOpening(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <Link to={from?.startsWith('/') && !from.startsWith('//') ? from : '/account/billing'} className="text-sm text-muted-foreground hover:text-foreground">
        ← Back
      </Link>
      <h1 className="mt-8 text-3xl font-semibold tracking-tight text-foreground">Configure your plan</h1>
      {selected === undefined ? (
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {PLANS.filter((item) => item.id !== 'free').map((item) => (
            <Link key={item.id} to={`/upgrade/${item.id}`} className="rounded-xl border border-border bg-card p-5 hover:border-primary">
              <p className="font-semibold text-foreground">{item.name}</p>
              <p className="mt-2 text-xl font-semibold text-foreground">{item.price}</p>
              <p className="mt-1 text-sm text-muted-foreground">Billed monthly</p>
            </Link>
          ))}
        </div>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="space-y-8">
            <div>
              <h2 className="text-xl font-semibold text-foreground">{selected.name} includes</h2>
              <ul className="mt-4 grid gap-x-6 gap-y-3 text-sm text-muted-foreground sm:grid-cols-2">
                {[selected.requests, selected.items, selected.fileSize, selected.storage].map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="text-xl font-semibold text-foreground">Billing interval</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border-2 border-primary bg-primary/5 p-4">
                  <p className="font-medium text-foreground">{selected.name} monthly</p>
                  <p className="mt-1 text-sm text-muted-foreground">{selected.price} · Billed monthly</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-4 opacity-60">
                  <p className="font-medium text-foreground">{selected.name} annual</p>
                  <p className="mt-1 text-sm text-muted-foreground">Annual billing coming soon</p>
                </div>
              </div>
            </div>
            <div>
              <h2 className="text-xl font-semibold text-foreground">Payment</h2>
              <p className="mt-2 text-sm text-muted-foreground">Billing information and payment method are securely collected on Stripe Checkout.</p>
            </div>
          </section>
          <aside className="h-fit rounded-2xl border border-border bg-card p-6 shadow-sm lg:sticky lg:top-24">
            <h2 className="text-xl font-semibold text-foreground">{selected.name} plan</h2>
            <div className="mt-6 flex justify-between text-sm text-muted-foreground"><span>{selected.name} monthly</span><span>{selected.price}</span></div>
            <div className="mt-4 flex justify-between border-t border-border pt-4 font-semibold text-foreground"><span>Total due today</span><span>{selected.price}</span></div>
            {error === null ? null : (
              <Alert variant="destructive" className="mt-5"><AlertTitle>That did not work</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
            )}
            <Button className="mt-6 w-full" disabled={opening} onClick={() => void continueToPayment()}>
              {opening ? 'Opening Stripe Checkout…' : 'Continue to payment'}
            </Button>
            <p className="mt-3 text-center text-xs text-muted-foreground">Cancel anytime from your billing settings.</p>
          </aside>
        </div>
      )}
    </div>
  )
}

function ResultPage({ title, message }: { title: string; message: string }) {
  return (
    <div className="mx-auto w-full max-w-2xl pb-12">
      <div className="rounded-xl border border-border bg-card p-6 text-center sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-3 text-muted-foreground">{message}</p>
        <Link to="/account/billing" className="mt-6 inline-block text-sm text-primary hover:underline">
          View billing and usage
        </Link>
      </div>
    </div>
  )
}
