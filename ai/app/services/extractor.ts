import type { Page } from './chunker.js'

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

/**
 * Each row becomes one line of "header: value" pairs, so a chunk keeps
 * the meaning of its cells without the header row.
 */
function csv(file: Uint8Array): Page[] {
  const [header = [], ...rows] = parseCsv(decode(file))
  const lines = rows.map((cells) =>
    cells
      .map((cell, index) => [header[index]?.trim() || `Column ${String(index + 1)}`, cell.trim()] as const)
      .filter(([, value]) => value !== '')
      .map(([name, value]) => `${name}: ${value}`)
      .join('; '),
  )

  return [{ page: null, text: lines.join('\n') }]
}

function plain(file: Uint8Array): Page[] {
  return [{ page: null, text: decode(file) }]
}

const extractors: Record<string, Extract> = {
  'text/plain': plain,
  'text/csv': csv,
  'application/csv': csv,
}

/**
 * Extract a file's text as pages. Returns null when the type is not
 * supported, the file has no text, or it has more than `maxCharacters`.
 */
export function extract(file: Uint8Array, mimeType: string): Page[] | null {
  const extractor = extractors[mimeType.split(';')[0]?.trim().toLowerCase() ?? '']

  if (extractor === undefined) {
    return null
  }

  const pages = extractor(file).filter((page) => page.text.trim() !== '')
  const characters = pages.reduce((total, page) => total + page.text.length, 0)

  return pages.length === 0 || characters > maxCharacters ? null : pages
}
