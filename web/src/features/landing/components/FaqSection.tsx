import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { PlusIcon } from '@/components/icons'
import { app } from '@/config/app'
import { ACCEPTED_TYPES_LABEL } from '@/features/portal/precheck'
import { cn } from '@/lib/cn'

type Faq = {
  question: string
  answer: ReactNode
}

const INLINE_LINK = 'font-medium text-primary hover:underline'

const faqs: Faq[] = [
  {
    question: `Who is ${app.name} for?`,
    answer:
      'Professionals who collect documents from clients: accountants, consultants, freelancers, and lawyers. Instead of chasing files over email, you send one link and see what has arrived.',
  },
  {
    question: 'Do my clients need an account?',
    answer:
      'No. Clients open the link you share and upload each requested document from any device, without signing up or remembering a password.',
  },
  {
    question: 'How do I send a request to a client?',
    answer:
      'Create a request, list the documents you need with optional instructions, and copy the secure link it gives you. Share that link with your client by email, chat, or any channel you already use.',
  },
  {
    question: 'What if I lose the client link?',
    answer:
      'For security, the link is shown only once, when you create the request, and is never stored in readable form. If it is lost, revoke the old link and create a new request.',
  },
  {
    question: 'How long does a client link stay active?',
    answer:
      'A link expires automatically after 14 days. You can also revoke it at any time from your dashboard, and it stops working immediately.',
  },
  {
    question: 'Which files can clients upload?',
    answer: (
      <>
        {ACCEPTED_TYPES_LABEL}, one file per requested document. Every file is checked to make sure
        its contents match its type. The maximum file size depends on your plan; see{' '}
        <Link to="/#pricing" className={INLINE_LINK}>
          pricing
        </Link>
        .
      </>
    ),
  },
  {
    question: 'Can a client replace a file they uploaded?',
    answer:
      'Yes, with your help. Delete the uploaded document from the request, and the client can upload a new one through the same link.',
  },
  {
    question: 'How are my files kept secure?',
    answer:
      'Files are stored privately and are never publicly accessible. Only you can download them, through signed links that expire within minutes. Client links are stored only as a one-way hash.',
  },
  {
    question: 'What happens when I delete a request?',
    answer:
      'The request and every file uploaded to it are permanently deleted from storage. You can also delete a single document and keep the rest of the request.',
  },
  {
    question: 'Is there a free plan, and can I cancel anytime?',
    answer: (
      <>
        Yes. The Free plan needs no credit card. Paid plans have no commitment: upgrade, switch,
        or cancel anytime from your billing page. Compare plans in{' '}
        <Link to="/#pricing" className={INLINE_LINK}>
          pricing
        </Link>
        .
      </>
    ),
  },
]

type FaqItemProps = {
  faq: Faq
  open: boolean
  onToggle: () => void
}

function FaqItem({ faq, open, onToggle }: FaqItemProps) {
  const id = useId()
  const buttonId = `${id}-question`
  const panelId = `${id}-answer`

  return (
    <div className="border-b border-border last:border-b-0">
      <h3>
        <button
          type="button"
          id={buttonId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="group flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left text-[15px] leading-[1.5] font-semibold text-ink transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
        >
          {faq.question}
          <span
            aria-hidden="true"
            className={cn(
              'inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-ink-muted transition-[transform,color,border-color] duration-300 ease-out motion-reduce:transition-none group-hover:border-primary/40 group-hover:text-primary',
              open && 'rotate-45 border-primary/40 text-primary',
            )}
          >
            <PlusIcon size={14} />
          </span>
        </button>
      </h3>
      <div
        id={panelId}
        role="region"
        aria-labelledby={buttonId}
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="overflow-hidden">
          <p className="px-5 pb-5 text-[0.875rem] leading-[1.7] text-marketing-text-secondary">
            {faq.answer}
          </p>
        </div>
      </div>
    </div>
  )
}

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0)

  return (
    <section
      id="faq"
      className="grid scroll-mt-24 grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-12"
    >
      <div className="flex flex-col gap-3 lg:col-span-4 lg:sticky lg:top-24 lg:self-start">
        <h2 className="text-[24px] leading-[1.5] font-semibold tracking-tight text-ink sm:text-[1.625rem]">
          Frequently asked questions
        </h2>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Everything you need to know about sending requests, keeping files secure, and what
          your clients see.
        </p>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Still have a question?{' '}
          <Link to="/contact" className={INLINE_LINK}>
            Contact us
          </Link>
          .
        </p>
      </div>

      <div className="rounded-[10px] border border-border bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.02)] lg:col-span-8">
        {faqs.map((faq, index) => (
          <FaqItem
            key={faq.question}
            faq={faq}
            open={openIndex === index}
            onToggle={() => setOpenIndex(openIndex === index ? null : index)}
          />
        ))}
      </div>
    </section>
  )
}
