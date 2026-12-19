import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDownIcon } from '@/components/icons'
import { app } from '@/config/app'
import { ACCEPTED_TYPES_LABEL } from '@/features/portal/precheck'

type Faq = {
  question: string
  answer: ReactNode
}

const faqs: Faq[] = [
  {
    question: 'Do my clients need an account?',
    answer:
      'No. Clients open the secure link you share and upload each requested document from any device, without signing up.',
  },
  {
    question: 'How long does a client link stay active?',
    answer:
      'A link works until it expires or you revoke it. You can revoke a link at any time from your dashboard, and it stops working immediately.',
  },
  {
    question: 'Which file types can clients upload?',
    answer: `${ACCEPTED_TYPES_LABEL}. Every file is checked to make sure its contents match its type.`,
  },
  {
    question: 'How are uploaded files kept secure?',
    answer:
      'Files are stored privately and are never publicly accessible. You download them through short-lived signed links.',
  },
  {
    question: 'Can I try it for free?',
    answer: (
      <>
        Yes. The Free plan needs no credit card. Upgrade when you need more requests or storage;
        see{' '}
        <Link to="/#pricing" className="font-medium text-primary hover:underline">
          pricing
        </Link>
        .
      </>
    ),
  },
]

export function FaqSection() {
  return (
    <section id="faq" className="flex scroll-mt-24 flex-col gap-8">
      <div className="flex max-w-[36rem] flex-col gap-2">
        <h2 className="text-[24px] leading-[1.5] font-semibold tracking-tight text-ink sm:text-[1.625rem]">
          Frequently asked questions
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Quick answers about how {app.name} works for you and your clients.
        </p>
      </div>

      <div className="flex flex-col divide-y divide-border border border-border rounded-[10px] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
        {faqs.map((faq) => (
          <details key={faq.question} className="group px-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[15px] leading-[1.5] font-semibold text-ink [&::-webkit-details-marker]:hidden">
              {faq.question}
              <ChevronDownIcon
                size={16}
                aria-hidden="true"
                className="shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180"
              />
            </summary>
            <p className="pb-4 text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
              {faq.answer}
            </p>
          </details>
        ))}
      </div>
    </section>
  )
}
