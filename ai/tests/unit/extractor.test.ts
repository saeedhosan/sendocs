import { describe, expect, it } from 'vitest'

import { extract, maxCharacters, parseCsv } from '../../app/services/extractor.js'
import { png } from '../fixtures/images.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('extract', () => {
  it('reads plain text as one page without a number', async () => {
    expect(await extract(bytes('\uFEFFRent is due monthly.'), 'text/plain')).toEqual({
      status: 'text',
      pages: [{ page: null, text: 'Rent is due monthly.' }],
    })
  })

  it('accepts a mime type with parameters', async () => {
    expect(await extract(bytes('Hello'), 'Text/Plain; charset=utf-8')).toMatchObject({ status: 'text' })
  })

  it('turns CSV rows into labelled lines', async () => {
    const extraction = await extract(bytes('name,amount\r\nJohn Smith,"1,250.00"\r\nJane,\r\n'), 'text/csv')

    expect(extraction).toEqual({
      status: 'text',
      pages: [{ page: null, text: 'name: John Smith; amount: 1,250.00\nname: Jane' }],
    })
  })

  it('reports a photo as a scan of one page', async () => {
    expect(await extract(png, 'image/png')).toEqual({ status: 'scan', mimeType: 'image/png', pageCount: 1 })
  })

  it.each([
    ['an unsupported type', png, 'image/gif'],
    ['a broken image', bytes('PNG'), 'image/png'],
    ['an empty file', bytes('  \n '), 'text/plain'],
    ['a header-only CSV', bytes('name,amount\n'), 'text/csv'],
    ['too much text', bytes('a'.repeat(maxCharacters + 1)), 'text/plain'],
  ])('reports %s as unsupported', async (_name, file, mimeType) => {
    expect(await extract(file, mimeType)).toEqual({ status: 'unsupported' })
  })
})

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, and line breaks inside quotes', () => {
    expect(parseCsv('a,"b ""quoted""","line\nbreak"\n1,2,3')).toEqual([
      ['a', 'b "quoted"', 'line\nbreak'],
      ['1', '2', '3'],
    ])
  })

  it('skips blank rows', () => {
    expect(parseCsv('a,b\n\n,\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })
})
