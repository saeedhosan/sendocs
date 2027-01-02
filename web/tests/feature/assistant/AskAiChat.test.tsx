import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedMessage } from '@/features/assistant/api'
import { AskAiPanel } from '@/features/assistant/components/AskAiPanel'

const fetchMock = vi.fn<typeof fetch>()
/** Loads and clears the saved chat; every other call goes to `fetchMock`. */
const conversationMock = vi.fn<typeof fetch>()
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
          qaRetrying: false,
        },
      }}
      open
      error={error}
      onOpenCitation={onOpenCitation}
      onPrepare={async () => 'ready'}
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

function saved(id: string, overrides: Partial<SavedMessage> = {}): SavedMessage {
  return {
    id,
    question: `Question ${id}`,
    answer: `Answer ${id}`,
    status: 'answered',
    citations: [],
    createdAt: '2026-06-01T11:00:00Z',
    ...overrides,
  }
}

function savedChat(data: SavedMessage[], nextCursor: string | null = null) {
  return new Response(JSON.stringify({ data, nextCursor }))
}

function openChat() {
  render(
    <MemoryRouter>
      <Chat />
    </MemoryRouter>,
  )

  return userEvent.setup()
}

beforeEach(() => {
  conversationMock.mockReset()
  conversationMock.mockImplementation(async () => savedChat([]))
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
  vi.stubGlobal('fetch', ((url, init) =>
    String(url).includes('/conversation') ? conversationMock(url, init) : fetchMock(url, init)) as typeof fetch)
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
    // The new attempt takes the place of the incomplete one.
    expect(screen.getAllByText('What is the total?')).toHaveLength(1)
    expect(screen.queryByText('It is')).not.toBeInTheDocument()
  })

  it('sends a new idempotency key with every attempt', async () => {
    vi.stubGlobal('isSecureContext', true)
    const user = await ask()
    await act(async () => stream.close())
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    const keys = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), expect.stringMatching(/^[0-9a-f-]{36}$/)])
    expect(keys[0]).not.toBe(keys[1])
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

describe('Saved chat', () => {
  it('shows the earlier questions and continues from them', async () => {
    const citation = { n: 1, itemId: 'i1', itemLabel: 'Bank statement', originalName: 'i1.pdf', page: 2 }
    conversationMock.mockImplementation(async () =>
      savedChat([
        saved('a', { answer: 'It is $120 [1].', citations: [citation] }),
        saved('b', { status: 'not_found', answer: '' }),
        saved('c', { status: 'incomplete', answer: 'It was' }),
      ]),
    )
    const user = openChat()

    expect(await screen.findByText('It is $120 [1].')).toBeInTheDocument()
    expect(conversationMock.mock.calls[0]?.[0]).toBe('/api/v1/requests/r1/items/i1/conversation')
    expect(screen.getByRole('button', { name: /^Download \[1\]/ })).toBeInTheDocument()
    expect(screen.getByText(/^I couldn’t find an answer/)).toBeInTheDocument()
    expect(screen.getByText(/This answer is incomplete/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Your question'), 'And in May?{Enter}')
    await emit('token', { text: 'New answer' })
    expect(screen.getByText('It is $120 [1].')).toBeInTheDocument()
    expect(screen.getByText('New answer')).toBeInTheDocument()
  })

  it('replaces a saved incomplete question when it is retried', async () => {
    conversationMock.mockImplementation(async () =>
      savedChat([saved('a', { status: 'incomplete', answer: 'It was' }), saved('b')]),
    )
    const user = openChat()

    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await emit('token', { text: 'Full answer' })
    expect(screen.getAllByText(/^Question /).map((entry) => entry.textContent)).toEqual([
      'Question b',
      'Question a',
    ])
    expect(screen.queryByText('It was')).not.toBeInTheDocument()
  })

  it('loads older questions above the newer ones', async () => {
    conversationMock.mockImplementation(async (url) =>
      String(url).endsWith('?cursor=b') ? savedChat([saved('a')]) : savedChat([saved('b')], 'b'),
    )
    const user = openChat()

    await user.click(await screen.findByRole('button', { name: 'Show earlier questions' }))
    expect((await screen.findAllByText(/^Question /)).map((entry) => entry.textContent)).toEqual([
      'Question a',
      'Question b',
    ])
    expect(screen.queryByRole('button', { name: 'Show earlier questions' })).not.toBeInTheDocument()
  })

  it('sends nothing until the saved chat has loaded, and can retry loading it', async () => {
    conversationMock.mockResolvedValueOnce(new Response('{}', { status: 500 }))
    const user = openChat()

    const retry = await screen.findByRole('button', { name: 'Try again' })
    await user.type(screen.getByLabelText('Your question'), 'Total?{Enter}')
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(retry)
    expect(await screen.findByText(/^Ask anything about this file/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send question' })).toBeEnabled()
  })

  it('clears the chat only after confirmation, and keeps it when that fails', async () => {
    conversationMock.mockImplementation(async () => savedChat([saved('a')]))
    const user = openChat()
    await user.click(await screen.findByRole('button', { name: 'Clear chat' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Clear this chat?' }))
    expect(conversationMock).toHaveBeenCalledTimes(1)

    conversationMock.mockResolvedValueOnce(new Response('{}', { status: 500 }))
    await user.click(dialog.getByRole('button', { name: 'Clear chat' }))
    expect(await dialog.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('Question a')).toBeInTheDocument()

    conversationMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await user.click(dialog.getByRole('button', { name: 'Clear chat' }))
    expect(await screen.findByText(/^Ask anything about this file/)).toBeInTheDocument()
    expect(screen.queryByText('Question a')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear chat' })).not.toBeInTheDocument()
    expect(conversationMock.mock.calls.at(-1)?.[1]?.method).toBe('DELETE')
  })
})

describe('Voice prompt', () => {
  class FakeRecognition {
    static current: FakeRecognition
    lang = ''
    interimResults = false
    onresult: ((event: unknown) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    onend: (() => void) | null = null
    start = vi.fn()
    stop = vi.fn(() => this.onend?.())
    abort = vi.fn()

    constructor() {
      FakeRecognition.current = this
    }

    hear(...parts: string[]) {
      act(() => this.onresult?.({ results: parts.map((transcript) => [{ transcript }]) }))
    }
  }

  async function open() {
    const view = render(
      <MemoryRouter>
        <Chat />
      </MemoryRouter>,
    )
    await screen.findByText(/^Ask anything about this file/)

    return view
  }

  function press(name: string) {
    fireEvent.click(screen.getByRole('button', { name }))
  }

  it('is not offered where the browser cannot do it', async () => {
    await open()
    expect(screen.queryByRole('button', { name: 'Use your voice' })).not.toBeInTheDocument()
  })

  it('adds spoken words to the question and sends only when asked to', async () => {
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition)
    await open()
    const input = screen.getByLabelText('Your question')
    fireEvent.change(input, { target: { value: 'Tell me' } })
    press('Use your voice')
    expect(screen.getByText(/^Listening\. Your browser may send/)).toBeInTheDocument()

    FakeRecognition.current.hear('what is')
    FakeRecognition.current.hear('what is', ' the total')
    expect(input).toHaveValue('Tell me what is the total')

    press('Stop listening')
    expect(screen.getByRole('button', { name: 'Use your voice' })).toBeInTheDocument()
    expect(input).toHaveFocus()
    expect(fetchMock).not.toHaveBeenCalled()

    press('Send question')
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(
      '{"question":"Tell me what is the total","itemId":"i1"}',
    )
  })

  it('ignores late words once the question is sent, edited, or closed', async () => {
    vi.stubGlobal('SpeechRecognition', FakeRecognition)
    const { unmount } = await open()
    const input = screen.getByLabelText('Your question')
    press('Use your voice')
    FakeRecognition.current.hear('the total')
    press('Send question')
    FakeRecognition.current.hear('the total please')
    expect(input).toHaveValue('')

    press('Use your voice')
    fireEvent.change(input, { target: { value: 'typed' } })
    FakeRecognition.current.hear('spoken')
    expect(input).toHaveValue('typed')

    press('Use your voice')
    unmount()
    expect(FakeRecognition.current.abort).toHaveBeenCalled()
  })

  it.each([
    ['not-allowed', /^Allow the microphone/],
    ['no-speech', /^I didn’t hear anything/],
    ['network', /^Voice input isn’t working/],
  ])('explains a %s error', async (error, message) => {
    vi.stubGlobal('SpeechRecognition', FakeRecognition)
    await open()
    press('Use your voice')
    act(() => {
      FakeRecognition.current.onerror?.({ error })
      FakeRecognition.current.onend?.()
    })

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Use your voice' })).toBeInTheDocument()
  })
})
