import { decryptText } from '../../app/support/encryption.js'

/**
 * A stored chunk row with its text decrypted, as the service reads it:
 * the text is bound to its owner and document.
 */
export function readable<T extends { content: string; ownerId: string; documentId: string }>(row: T): T {
  return { ...row, content: decryptText(row.content, `${row.ownerId}\0${row.documentId}`) }
}
