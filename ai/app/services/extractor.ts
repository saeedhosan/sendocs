import { labelRows } from '../support/rows.js'
import type { Page } from './chunker.js'
import { imageTypes, isValidFile } from './file-validator.js'
import { binaryTypes } from './parser-types.js'
import { parseInSandbox } from './sandbox.js'

/**
 * Most characters of text taken from one file; a file with more is
 * reported as unsupported.
 */
export const maxCharacters = 2_000_000

type Extract = (file: Uint8Array) => Page[]

function decode(file: Uint8Array): string {
  return new TextDecoder('utf-8').decode(file).replace(/^\uFEFF/, '')
}

/**
 * Parse CSV (RFC 4180): commas, quoted fields, doubled quotes, and line
 * breaks inside quotes.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)

    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"'
        index++
      } else if (char === '"') {
        quoted = false
      } else {
        field += char
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') {
        index++
      }

      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''))
}

function csv(file: Uint8Array): Page[] {
  return [{ page: null, text: labelRows(parseCsv(decode(file))) }]
}

function plain(file: Uint8Array): Page[] {
  return [{ page: null, text: decode(file) }]
}

const extractors = new Map<string, Extract>([
  ['text/plain', plain],
  ['text/csv', csv],
  ['application/csv', csv],
])

export type Extraction =
  | { status: 'text'; pages: Page[] }
  /** Valid, but its text is only in pictures: a photo, or a PDF with no text. */
  | { status: 'scan'; mimeType: string; pageCount: number }
  | { status: 'unsupported' }

const unsupported: Extraction = { status: 'unsupported' }

/**
 * Extract a file's text as pages. The file is validated first (format,
 * signature, size, archive limits). Text formats are read here; PDF, DOCX,
 * and XLSX are parsed in a sandboxed child process. A file is unsupported
 * when its type is not allowed, it is empty or cannot be parsed, or it has
 * more than `maxCharacters`.
 */
export async function extract(file: Uint8Array, mimeType: string): Promise<Extraction> {
  const type = mimeType.split(';')[0]?.trim().toLowerCase() ?? ''

  if (!(await isValidFile(file, type))) {
    return unsupported
  }

  if (imageTypes.includes(type)) {
    return { status: 'scan', mimeType: type, pageCount: 1 }
  }

  const extractor = extractors.get(type)
  let pages: Page[] | null

  if (typeof extractor === 'function') {
    pages = extractor(file)
  } else if (binaryTypes.includes(type)) {
    pages = await parseInSandbox(file, type)
  } else {
    return unsupported
  }

  const filled = (pages ?? []).filter((page) => page.text.trim() !== '')
  const characters = filled.reduce((total, page) => total + page.text.length, 0)

  if (filled.length === 0 && type === 'application/pdf' && pages !== null && pages.length > 0) {
    return { status: 'scan', mimeType: type, pageCount: pages.length }
  }

  return filled.length === 0 || characters > maxCharacters ? unsupported : { status: 'text', pages: filled }
}
