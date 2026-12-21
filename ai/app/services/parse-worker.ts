import { parseBinary } from './parsers.js'

/**
 * Child-process entry for parseInSandbox(): reads the file from stdin and
 * the mime type from argv, and writes `{ "pages": [...] | null }` to
 * stdout. Any error exits non-zero, which the parent treats as unsupported.
 */
async function main(): Promise<void> {
  const parts: Uint8Array[] = []

  for await (const part of process.stdin as AsyncIterable<Uint8Array>) {
    parts.push(part)
  }

  const file = new Uint8Array(Buffer.concat(parts))
  const pages = await parseBinary(file, process.argv[2] ?? '')

  process.stdout.write(JSON.stringify({ pages }))
}

main().catch(() => {
  process.exit(1)
})
