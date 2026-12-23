import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AskAiPanel } from '@/features/assistant/components/AskAiPanel'

const fetchMock = vi.fn<typeof fetch>()
let stream: ReadableStreamDefaultController<Uint8Array>

const onOpenCitation = vi.fn()

function Chat({ error = null }: { error?: string | null }) {
  return (
    <AskAiPanel
      requestId="r1"
      item={{
        id: 'i1',
        label: 'Bank statement',
        position: 1,
        state: 'uploaded',
        document: {
          id: 'd1',
          originalName: 'i1.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1000,
          uploadedAt: '2026-06-01T11:00:00Z',
          downloadUrl: null,
          qaStatus: 'ready',
        },
      }}
      open
      enabling={false}
      error={error}
      onOpenCitation={onOpenCitation}
      onEnable={() => undefined}
      onClose={() => undefined}
    />
  )
}

function emit(event: string, data: unknown) {
  return act(async () => {
    stream.enqueue(
      new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    )
  })
}

function cite(n: number, page: number | null) {
  return emit('citation', { n, itemId: 'i1', itemLabel: 'Bank statement', originalName: 'i1.pdf', page })
}

async function ask(question = 'What is the total?') {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Chat />
    </MemoryRouter>,
  )
  await user.type(screen.getByLabelText('Your question'), `${question}{Enter}`)

  return user
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller
          },
        }),
      ),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Ask AI chat', () => {
  it('streams the answer and lists only the cited sources', async () => {
    const user = await ask()

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/requests/r1/questions')
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"question":"What is the total?","itemId":"i1"}')
    expect(screen.getByText('Finding…')).toBeInTheDocument()

    await emit('stage', { stage: 'thinking' })
    expect(screen.getByText('Thinking…')).toBeInTheDocument()
    expect(screen.queryByText('Finding…')).not.toBeInTheDocument()

    await cite(1, 2)
    await cite(2, 5)
    await emit('token', { text: 'It is ' })
    expect(screen.getByText('It is')).toBeInTheDocument()
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument()

    await emit('token', { text: '$120 [1].' })
    await emit('done', { found: true, citations: [1] })
    expect(screen.getByText('It is $120 [1].')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((entry) => entry.textContent)).toEqual([
      '[1] Bank statement · i1.pdf · page 2',
    ])

    await user.click(screen.getByRole('button', { name: /^Download \[1\]/ }))
    expect(onOpenCitation).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'i1', page: 2 }))
  })

  it('renders model output as text, never as markup', async () => {
    await ask()
    await emit('token', { text: '<img src=x onerror=alert(1)> [site](https://evil.test)' })

    expect(screen.getByText('<img src=x onerror=alert(1)> [site](https://evil.test)')).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows the AI’s own explanation when nothing was found', async () => {
    await ask()
    await emit('done', { found: false, citations: [], message: 'There is no total here. Try asking about dates.' })

    expect(screen.getByText('There is no total here. Try asking about dates.')).toBeInTheDocument()
    expect(screen.queryByText(/^I couldn’t find an answer/)).not.toBeInTheDocument()
  })

  it('withdraws streamed text when nothing in the files supports it', async () => {
    await ask()
    await emit('token', { text: 'A guess' })
    await emit('done', { found: false, citations: [] })

    expect(screen.getByText(/^I couldn’t find an answer to that in this file/)).toBeInTheDocument()
    expect(screen.queryByText('A guess')).not.toBeInTheDocument()
  })

  it.each([
    ['an error event', () => emit('error', { error: { code: 'ai_unavailable', message: 'The answer could not be completed.' } })],
    ['a dropped stream', () => act(async () => stream.close())],
  ])('keeps the partial answer as incomplete after %s, and can retry', async (_name, end) => {
    const user = await ask()
    await emit('token', { text: 'It is' })
    await end()

    expect(screen.getByText('It is')).toBeInTheDocument()
    expect(screen.getByText(/This answer is incomplete/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('{"question":"What is the total?","itemId":"i1"}')
  })

  it('links to billing when the question quota is used up', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'question_quota_exhausted', message: 'Quota used.' } }),
        { status: 409 },
      ),
    )
    await ask()

    expect(await screen.findByText('Quota used.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View plans' })).toHaveAttribute('href', '/account/billing')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('shows a failed download in the chat', () => {
    render(
      <MemoryRouter>
        <Chat error="This file is no longer available." />
      </MemoryRouter>,
    )

    expect(screen.getByRole('log')).toHaveTextContent('This file is no longer available.')
    expect(screen.getByLabelText('Your question')).toBeInTheDocument()
  })

  it('does not send a blank question', async () => {
    await ask('   ')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
