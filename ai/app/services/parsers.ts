import { unzipSync } from 'fflate'
import mammoth from 'mammoth'
import readXlsxFile from 'read-excel-file/universal'
import { extractText, getDocumentProxy } from 'unpdf'

import { labelRows } from '../support/rows.js'
import type { Page } from './chunker.js'

/** Most PDF pages read from one file. */
export const maxPdfPages = 300

/** Most uncompressed bytes in a DOCX or XLSX zip, against zip bombs. */
export const maxUnzippedBytes = 50 * 1024 * 1024

/**
 * Sum the uncompressed sizes a zip declares, without inflating anything.
 */
function unzippedSize(file: Uint8Array): number {
  let total = 0

  unzipSync(file, {
    filter: (entry) => {
      total += entry.originalSize

      return false
    },
  })

  return total
}

async function pdf(file: Uint8Array): Promise<Page[] | null> {
  const document = await getDocumentProxy(file)

  if (document.numPages > maxPdfPages) {
    return null
  }

  const { text } = await extractText(document, { mergePages: false })

  return text.map((content, index) => ({ page: index + 1, text: content }))
}

async function docx(file: Uint8Array): Promise<Page[] | null> {
  if (unzippedSize(file) > maxUnzippedBytes) {
    return null
  }

  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(file) })

  return [{ page: null, text: value }]
}

async function xlsx(file: Uint8Array): Promise<Page[] | null> {
  if (unzippedSize(file) > maxUnzippedBytes) {
    return null
  }

  const sheets = await readXlsxFile(file)

  // Each sheet is cited as a page, numbered from 1.
  return sheets.map(({ data }, index) => ({
    page: index + 1,
    text: labelRows(data.map((row) => row.map((cell) => (cell === null ? '' : String(cell))))),
  }))
}

const parsers: Record<string, (file: Uint8Array) => Promise<Page[] | null>> = {
  'application/pdf': pdf,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': docx,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': xlsx,
}

/**
 * Parse a PDF, DOCX, or XLSX file into pages. Runs inside the parse
 * worker; call parseInSandbox() rather than this from the service.
 */
export async function parseBinary(file: Uint8Array, mimeType: string): Promise<Page[] | null> {
  const parser = parsers[mimeType]

  return parser === undefined ? null : parser(file)
}
