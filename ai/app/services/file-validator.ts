import { unzipSync } from 'fflate'
import { fileTypeFromBuffer } from 'file-type'

/** Most uncompressed bytes in a DOCX or XLSX zip. */
export const maxUnzippedBytes = 50 * 1024 * 1024

/** Most entries in a DOCX or XLSX zip. */
export const maxZipEntries = 5000

/** Highest compression ratio for one zip entry; real documents stay far below. */
export const maxCompressionRatio = 100

/** Most bytes of any file, whatever the plan allows. */
export const maxFileBytes = 100 * 1024 * 1024

const textTypes = ['text/plain', 'text/csv', 'application/csv']

const binaryTypes = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]

/** Read by the chat model rather than a parser. */
export const imageTypes = ['image/jpeg', 'image/png']

function startsWith(file: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => file[index] === byte)
}

const zipSignature = [0x50, 0x4b, 0x03, 0x04] // PK\3\4

/**
 * Check a zip's directory without inflating anything: entry count, total
 * declared size, and per-entry compression ratio.
 */
function withinZipLimits(file: Uint8Array): boolean {
  const seen = { entries: 0, total: 0, suspicious: false }

  try {
    unzipSync(file, {
      filter: (entry) => {
        seen.entries++
        seen.total += entry.originalSize
        seen.suspicious ||= entry.size > 0 && entry.originalSize / entry.size > maxCompressionRatio

        return false
      },
    })
  } catch {
    return false
  }

  return !seen.suspicious && seen.entries <= maxZipEntries && seen.total <= maxUnzippedBytes
}

/**
 * Text has no signature to detect, so it must be valid UTF-8 with no NUL
 * bytes; a binary file cannot pass as text.
 */
function validText(file: Uint8Array): boolean {
  if (file.includes(0)) {
    return false
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(file)

    return true
  } catch {
    return false
  }
}

/**
 * Check a file before any parser sees it, in this order:
 *
 * 1. the declared type is an allowed format, and the size is under the hard cap;
 * 2. a zip (DOCX, XLSX) stays within the archive limits, checked before
 *    anything reads inside it;
 * 3. the MIME type detected from the contents (file signature and, for
 *    zips, their parts) equals the declared type;
 * 4. a file with no detectable type is accepted only as UTF-8 text.
 */
export async function isValidFile(file: Uint8Array, mimeType: string): Promise<boolean> {
  const allowed = [...textTypes, ...binaryTypes, ...imageTypes].includes(mimeType)

  if (!allowed || file.byteLength === 0 || file.byteLength > maxFileBytes) {
    return false
  }

  if (startsWith(file, zipSignature) && !withinZipLimits(file)) {
    return false
  }

  const detected = await fileTypeFromBuffer(file)

  if (detected !== undefined) {
    return detected.mime === mimeType
  }

  return textTypes.includes(mimeType) && validText(file)
}
