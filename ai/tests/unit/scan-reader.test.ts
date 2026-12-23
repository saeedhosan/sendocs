import { MockLanguageModelV4 } from 'ai/test'
import { afterEach, describe, expect, it } from 'vitest'

import config from '../../config/ai.js'
import { models, useModels } from '../../app/providers/ai.js'
import { parsePages, readScan } from '../../app/services/scan-reader.js'

describe('parsePages', () => {
  it('splits the reply at its page markers and skips empty pages', () => {
    expect(parsePages('<<<PAGE 1>>>\nOne\n<<<PAGE 2>>>\n\n<<<PAGE 3>>>\nThree\n', 3)).toEqual([
      { page: 1, text: 'One' },
      { page: 3, text: 'Three' },
    ])
  })

  it('keeps text without a usable page number, but does not guess the page', () => {
    expect(parsePages('Loose text\n<<<PAGE 9>>>\nNine', 2)).toEqual([
      { page: null, text: 'Loose text' },
      { page: null, text: 'Nine' },
    ])
  })

  it('gives a reply without markers the only page', () => {
    expect(parsePages('Receipt', 1)).toEqual([{ page: 1, text: 'Receipt' }])
  })
})

describe('readScan', () => {
  const scope = { ownerId: 'owner', requestId: 'request', correlationId: 'call' }

  afterEach(() => {
    useModels()
  })

  it.each([
    ['pages', new Uint8Array(1), config.scans.maxPages + 1],
    ['bytes', new Uint8Array(config.scans.maxBytes + 1), 1],
  ])('does not call the model for a file with too many %s', async (_name, file, pageCount) => {
    const chat = new MockLanguageModelV4()
    useModels({ ...models(), chat })

    expect(await readScan(file, 'application/pdf', pageCount, scope)).toBeNull()
    expect(chat.doGenerateCalls).toHaveLength(0)
  })
})
