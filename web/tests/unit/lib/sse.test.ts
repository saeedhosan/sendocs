import { describe, expect, it } from 'vitest'
import { readEvents } from '@/lib/api/sse'

async function read(...chunks: Uint8Array[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk))
      controller.close()
    },
  })
  const events = []

  for await (const event of readEvents(body)) {
    events.push(event)
  }

  return events
}

const encode = (text: string) => new TextEncoder().encode(text)

describe('readEvents', () => {
  it('joins events and characters split at any byte', async () => {
    const bytes = encode(': ping\r\n\r\nevent: token\r\ndata: {"text":"é€"}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n')

    expect(await read(...Array.from(bytes, (byte) => Uint8Array.of(byte)))).toEqual([
      { event: 'token', data: '{"text":"é€"}' },
      { event: 'done', data: '{}' },
    ])
  })

  it('drops a frame cut off by the end of the stream', async () => {
    expect(await read(encode('event: token\ndata: 1\n\nevent: token\ndata: 2'))).toEqual([
      { event: 'token', data: '1' },
    ])
  })
})
