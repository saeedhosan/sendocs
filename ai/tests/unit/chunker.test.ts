import { describe, expect, it } from 'vitest'

import { chunk } from '../../app/services/chunker.js'
import { countTokens } from '../../app/support/tokens.js'

function text(words: number, word = 'rent'): string {
  return Array.from({ length: words }, (_, index) => `${word}${String(index)}`).join(' ')
}

describe('chunk', () => {
  it('keeps a short page in one chunk', () => {
    const chunks = chunk([{ page: 1, text: 'The rent is due on the first.' }])

    expect(chunks).toEqual([
      { position: 1, page: 1, content: 'The rent is due on the first.', tokenCount: countTokens('The rent is due on the first.') },
    ])
  })

  it('splits long text into chunks near the size, with overlap', () => {
    const chunks = chunk([{ page: null, text: text(1000) }], 100, 20)

    expect(chunks.length).toBeGreaterThan(5)

    for (const item of chunks) {
      expect(item.tokenCount).toBeLessThanOrEqual(100)
    }

    const first = chunks[0]?.content.split(' ') ?? []
    const second = chunks[1]?.content.split(' ') ?? []

    expect(first).toContain(second[0])
    expect(first.at(-1)).not.toBe(second.at(-1))
  })

  it('never crosses a page and numbers positions across pages from 1', () => {
    const chunks = chunk(
      [
        { page: 1, text: text(300, 'alpha') },
        { page: 2, text: text(300, 'beta') },
      ],
      100,
      20,
    )

    expect(chunks.map((item) => item.position)).toEqual(chunks.map((_, index) => index + 1))

    for (const item of chunks) {
      const word = item.page === 1 ? 'alpha' : 'beta'
      const other = item.page === 1 ? 'beta' : 'alpha'

      expect(item.content).toContain(word)
      expect(item.content).not.toContain(other)
    }
  })

  it('covers every word of the text', () => {
    const source = text(500)
    const chunks = chunk([{ page: 1, text: source }], 80, 10)
    const seen = new Set(chunks.flatMap((item) => item.content.split(' ')))

    for (const word of source.split(' ')) {
      expect(seen.has(word)).toBe(true)
    }
  })

  it('skips empty pages', () => {
    const chunks = chunk([
      { page: 1, text: '   \n ' },
      { page: 2, text: 'Signed by both parties.' },
    ])

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ position: 1, page: 2 })
  })

  it('still makes progress on a word larger than the size', () => {
    const chunks = chunk([{ page: 1, text: `${'x'.repeat(2000)} end` }], 50, 10)

    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks.at(-1)?.content).toContain('end')
  })
})
