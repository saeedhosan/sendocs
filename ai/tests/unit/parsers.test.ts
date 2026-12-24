import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { extract } from '../../app/services/extractor.js'
import { parseInSandbox } from '../../app/services/sandbox.js'

const pdf = 'application/pdf'
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))
}

async function pagesOf(name: string, type: string) {
  const extraction = await extract(fixture(name), type)

  return extraction.status === 'text' ? extraction.pages : null
}

describe('binary formats, parsed in the sandbox', () => {
  it('reads PDF text page by page', async () => {
    const pages = await pagesOf('sample.pdf', pdf)

    expect(pages).toEqual([
      { page: 1, text: expect.stringContaining('Lease agreement page one') as string },
      { page: 2, text: expect.stringContaining('Rent is 1200 USD per month') as string },
    ])
  })

  it('reports a PDF with no text layer as a scan with its page count', async () => {
    expect(await extract(fixture('scanned.pdf'), pdf)).toEqual({ status: 'scan', mimeType: pdf, pageCount: 2 })
  })

  it('reads DOCX as plain text', async () => {
    const pages = await pagesOf('sample.docx', docx)

    expect(pages).toHaveLength(1)
    expect(pages?.[0]?.page).toBeNull()
    expect(pages?.[0]?.text).toContain('Salary is paid on the last day of each month.')
  })

  it('reads XLSX rows as labelled lines, one page per sheet', async () => {
    const pages = await pagesOf('sample.xlsx', xlsx)

    expect(pages).toEqual([{ page: 1, text: 'client: Acme; amount: 1250\nclient: Globex; amount: 980.5' }])
  })

  it('refuses a zip bomb without inflating it', async () => {
    expect(await extract(fixture('bomb.docx'), docx)).toEqual({ status: 'unsupported' })
  })

  it.each([
    ['PDF', pdf],
    ['DOCX', docx],
    ['XLSX', xlsx],
  ])('reports a corrupt %s as unsupported and keeps running', async (_name, type) => {
    const garbage = new TextEncoder().encode('not really a document')

    expect(await parseInSandbox(garbage, type)).toBeNull()
  })

  it('reports a file disguised as another type as unsupported', async () => {
    expect(await extract(fixture('sample.docx'), pdf)).toEqual({ status: 'unsupported' })
  })
})
