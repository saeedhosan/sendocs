/**
 * Mime types parsed in the sandbox. Kept apart from parsers.ts so the
 * service process never loads the parser libraries.
 */
export const binaryTypes = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]
