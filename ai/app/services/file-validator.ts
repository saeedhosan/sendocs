import { unzipSync } from 'fflate'

/** Most uncompressed bytes in a DOCX or XLSX zip. */
export const maxUnzippedBytes = 50 * 1024 * 1024

/** Most entries in a DOCX or XLSX zip. */
export const maxZipEntries = 5000

/** Highest compression ratio for one zip entry; real documents stay far below. */
export const maxCompressionRatio = 100

/** Most bytes of any file, whatever the plan allows. */
export const maxFileBytes = 100 * 1024 * 1024

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function startsWith(file: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => file[index] === byte)
}

const pdfSignature = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const zipSignature = [0x50, 0x4b, 0x03, 0x04] // PK\3\4

/**
 * Check a zip's directory without inflating anything: entry count, total
 * declared size, per-entry compression ratio, and the part the format
 * requires, such as word/document.xml for DOCX.
 */
function validZip(file: Uint8Array, requiredEntry: string): boolean {
  if (!startsWith(file, zipSignature)) {
    return false
  }

  const seen = { entries: 0, total: 0, suspicious: false, hasRequired: false }

  try {
    unzipSync(file, {
      filter: (entry) => {
        seen.entries++
        seen.total += entry.originalSize
        seen.hasRequired ||= entry.name === requiredEntry
        seen.suspicious ||= entry.size > 0 && entry.originalSize / entry.size > maxCompressionRatio

        return false
      },
    })
  } catch {
    return false
  }

  return seen.hasRequired && !seen.suspicious && seen.entries <= maxZipEntries && seen.total <= maxUnzippedBytes
}

/**
 * Text must be valid UTF-8 with no NUL bytes and must not start with
 * another format's signature, so a binary file cannot pass as text.
 */
function validText(file: Uint8Array): boolean {
  if (file.includes(0) || startsWith(file, pdfSignature) || startsWith(file, zipSignature)) {
    return false
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(file)

    return true
  } catch {
    return false
  }
}

const validators: Record<string, (file: Uint8Array) => boolean> = {
  'text/plain': validText,
  'text/csv': validText,
  'application/csv': validText,
  'application/pdf': (file) => startsWith(file, pdfSignature),
  [docx]: (file) => validZip(file, 'word/document.xml'),
  [xlsx]: (file) => validZip(file, 'xl/workbook.xml'),
}

/**
 * Check a file before any parser sees it: an allowed format, a size under
 * the hard cap, contents that match the declared type (file signature),
 * and, for DOCX and XLSX, archive limits against zip bombs.
 */
export function isValidFile(file: Uint8Array, mimeType: string): boolean {
  const validator = validators[mimeType]

  return validator !== undefined && file.byteLength > 0 && file.byteLength <= maxFileBytes && validator(file)
}
