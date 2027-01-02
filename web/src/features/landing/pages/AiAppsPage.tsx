import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { app } from '@/config/app'
import { CopyField } from '../components/CopyField'

const INLINE_LINK = 'font-medium text-primary underline underline-offset-4'
const CARD =
  'flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]'

type Guide = {
  name: string
  steps: ReactNode[]
  note: string
  help: { label: string; href: string }
}

/** The menu names follow each provider's own help page, linked below the steps. */
const guides: Guide[] = [
  {
    name: 'Claude',
    steps: [
      <>
        Open <strong>Customize</strong>, then <strong>Connectors</strong>.
      </>,
      <>
        Choose <strong>Add</strong>, then <strong>Add custom connector</strong>.
      </>,
      <>
        Paste the address above, choose <strong>Continue</strong>, then <strong>Add</strong>.
      </>,
      <>Sign in to {app.name} and approve the connection.</>,
    ],
    note: 'On a Team or Enterprise plan, an organization owner adds it first.',
    help: {
      label: 'Claude help',
      href: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    },
  },
  {
    name: 'ChatGPT',
    steps: [
      <>
        On the web, open <strong>chatgpt.com/plugins</strong>.
      </>,
      <>
        Choose the plus button, then <strong>Add custom MCP server</strong>.
      </>,
      <>
        Enter a name, paste the address above as the <strong>Server URL</strong>, and choose{' '}
        <strong>OAuth</strong>.
      </>,
      <>Create and install it, then sign in to {app.name} and approve the connection.</>,
    ],
    note: 'It may not be available on every plan or in every workspace.',
    help: {
      label: 'ChatGPT help',
      href: 'https://developers.openai.com/api/docs/guides/developer-mode',
    },
  },
]

const examples = [
  'Which clients still owe me documents?',
  'Create a request for a passport and a bank statement, open for 7 days.',
  'Summarize the bank statement in the Tax 2026 request.',
  'How much storage do I have left?',
]

const abilities = [
  {
    area: 'Requests',
    can: 'List, open, create, and rename requests, or turn off a client link',
    asks: 'Asks before renaming if the client has opened the link',
  },
  { area: 'Files', can: 'List files and read their text', asks: 'Asks the first time for each file' },
  { area: 'Deleting', can: 'Delete a request or a file', asks: 'Asks every time' },
  {
    area: 'Account',
    can: 'See your name, email address, plan, usage, and invoices',
    asks: 'View only',
  },
  {
    area: app.name,
    can: 'Search our help answers and send us a message',
    asks: 'No extra question from us',
  },
]

const rules = [
  {
    title: 'You see what it can do first',
    body: 'Before you connect, we show what the app is asking for: seeing requests, making changes, reading files, or viewing your plan and invoices.',
  },
  {
    title: 'Files stay closed until you allow them',
    body: 'Your permission is needed the first time an app reads each file. Some apps show our form; others ask you in the chat. They get the text only, never the file or a download link.',
  },
  {
    title: 'Deleting needs your confirmation',
    body: 'You type the name of what is being deleted in a form. If your AI app cannot show the form, delete it in your dashboard instead.',
  },
  {
    title: 'Disconnect at any time',
    body: 'Open Connected apps in your account settings. Access ends right away, and the files you allowed are forgotten. You can also remove a single file there.',
  },
]

const questions = [
  {
    question: 'What is MCP?',
    answer: `Model Context Protocol, an open standard that lets AI apps work with other services. ${app.name} runs the server, so you have nothing to install.`,
  },
  {
    question: 'Do I need a paid plan?',
    answer: `Not from us: it works on every ${app.name} plan, and your plan’s limits still apply. Your AI app may need a paid plan of its own.`,
  },
  {
    question: 'Do my clients see any of this?',
    answer: 'No. They get the same link and upload page as always.',
  },
  {
    question: 'Why can’t my app do something listed here?',
    answer:
      'It may have connected before we added it. Disconnect it in Connected apps, then connect it again.',
  },
]

/**
 * Public guide to using Sendocs from an AI app over MCP. What the tools do and
 * ask is owned by docs/ai.md.
 */
export function AiAppsPage() {
  return (
    <div className="flex w-full flex-col gap-14 py-10 md:py-16">
      <header className="flex max-w-[40rem] flex-col gap-4">
        <h1 className="text-[2rem] leading-[1.18] font-semibold tracking-[-0.025em] text-ink sm:text-[2.375rem]">
          Use {app.name} in your AI app
        </h1>
        <p className="text-[0.9375rem] leading-[1.625] text-marketing-text-secondary">
          Connect Claude, ChatGPT, or another AI app to your account, then ask about your
          document requests in a normal chat. You need a {app.name} account and an AI app that
          supports MCP, the standard that lets AI apps work with other services.
        </p>
        <CopyField label="server address" value={app.mcpUrl} />
      </header>

      <Section title="How to connect">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {guides.map((guide) => (
            <article key={guide.name} className={CARD}>
              <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">{guide.name}</h3>
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-[1.625] text-marketing-text-secondary">
                {guide.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
              <p className="mt-auto text-[0.8125rem] leading-[1.625] text-ink-muted">
                {guide.note} Menus can change; see{' '}
                <a href={guide.help.href} target="_blank" rel="noreferrer" className={INLINE_LINK}>
                  {guide.help.label}
                </a>
                .
              </p>
            </article>
          ))}
        </div>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Using another app? Add the same address wherever it asks for a remote MCP server, and
          choose OAuth if it asks how to sign in.
        </p>
      </Section>

      <Section title="What you can ask">
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {examples.map((example) => (
            <li
              key={example}
              className="rounded-[10px] border border-border-subtle bg-surface-subtle px-5 py-4 text-sm leading-[1.625] text-ink"
            >
              “{example}”
            </li>
          ))}
        </ul>
      </Section>

      <Section title="What it can do">
        <div className="overflow-hidden rounded-[10px] border border-border bg-surface">
          <table className="block w-full text-left text-sm leading-[1.625] md:table">
            <thead className="sr-only md:not-sr-only md:table-header-group">
              <tr className="border-b border-border bg-surface-subtle text-ink">
                <th scope="col" className="px-5 py-3 font-semibold">Area</th>
                <th scope="col" className="px-5 py-3 font-semibold">Your AI app can</th>
                <th scope="col" className="px-5 py-3 font-semibold">Before it does</th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-border md:table-row-group">
              {abilities.map((ability) => (
                <tr key={ability.area} className="block px-5 py-4 md:table-row md:p-0">
                  <th scope="row" className="block font-semibold text-ink md:table-cell md:px-5 md:py-3">
                    {ability.area}
                  </th>
                  <td className="block text-marketing-text-secondary md:table-cell md:px-5 md:py-3">
                    {ability.can}
                  </td>
                  <td className="block text-ink-muted md:table-cell md:px-5 md:py-3">{ability.asks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="You stay in control">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {rules.map((rule) => (
            <article key={rule.title} className={CARD}>
              <h3 className="text-[15px] leading-[1.5] font-semibold text-ink">{rule.title}</h3>
              <p className="text-[0.8125rem] leading-[1.625] text-marketing-text-secondary">
                {rule.body}
              </p>
            </article>
          ))}
        </div>
      </Section>

      <Section title="Before you connect">
        <div className="flex max-w-[42rem] flex-col gap-3 text-sm leading-[1.625] text-marketing-text-secondary">
          <p>
            What an AI app reads is sent to the company behind it and handled under its terms.{' '}
            {app.name} cannot take it back. Connect only apps you trust, and allow a file only if
            you may share it with them.
          </p>
          <p>
            Files come from your clients. A file could hide instructions meant to trick an AI
            app, so check what the app wants to do before you approve it, above all if it can also
            send email or messages.
          </p>
        </div>
      </Section>

      <Section title="Questions">
        <dl className="flex max-w-[42rem] flex-col gap-5 text-sm leading-[1.625]">
          {questions.map(({ question, answer }) => (
            <div key={question} className="flex flex-col gap-1">
              <dt className="font-semibold text-ink">{question}</dt>
              <dd className="text-marketing-text-secondary">{answer}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm leading-[1.625] text-marketing-text-secondary">
          Read our{' '}
          <Link to="/privacy" className={INLINE_LINK}>
            Privacy Policy
          </Link>
          , or{' '}
          <Link to="/contact" className={INLINE_LINK}>
            contact us
          </Link>{' '}
          if you need help.
        </p>
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-6">
      <h2 className="text-[24px] leading-[1.5] font-semibold tracking-tight text-ink sm:text-[1.625rem]">
        {title}
      </h2>
      {children}
    </section>
  )
}
