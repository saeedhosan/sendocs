import { ContactChannels } from '../components/ContactChannels'
import { ContactForm } from '../components/ContactForm'

/**
 * Public contact page: a message form beside direct email routes for
 * support, billing, and privacy.
 */
export function ContactPage() {
  return (
    <div className="flex flex-col w-full gap-10 py-10 md:py-16">
      <header className="flex max-w-[40rem] flex-col gap-3">
        <h1 className="text-[2rem] leading-[1.18] font-semibold tracking-[-0.025em] text-ink sm:text-[2.375rem]">
          Contact us
        </h1>
        <p className="text-[0.9375rem] leading-[1.625] text-marketing-text-secondary">
          Questions about your account, a document request, billing, or how your data is
          handled? Send us a message or email the right team directly.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="lg:col-span-7">
          <ContactForm />
        </div>
        <div className="lg:col-span-5">
          <ContactChannels />
        </div>
      </div>
    </div>
  )
}
