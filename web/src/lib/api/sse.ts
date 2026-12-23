export type ServerSentEvent = {
  event: string
  data: string
}

function parseFrame(frame: string): ServerSentEvent | null {
  let event = 'message'
  const data: string[] = []

  for (const line of frame.split('\n')) {
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')

    if (field === 'event') {
      event = value
    } else if (field === 'data') {
      data.push(value)
    }
  }

  return data.length > 0 ? { event, data: data.join('\n') } : null
}

/**
 * Read Server-Sent Events from a response body. EventSource cannot send a
 * POST body or the CSRF header, so the stream is parsed here. A frame cut
 * off by the end of the stream is dropped.
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ServerSentEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()

      if (done) {
        return
      }

      buffer += decoder.decode(value, { stream: true })
      // A chunk can end between \r and \n, so a trailing \r waits.
      const frames = buffer.replace(/\r\n/g, '\n').split('\n\n')
      buffer = frames.pop() ?? ''

      for (const frame of frames) {
        const event = parseFrame(frame)

        if (event !== null) {
          yield event
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
