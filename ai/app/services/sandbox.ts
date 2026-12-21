import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import type { Page } from './chunker.js'

/** Seconds a parse may take before the child is killed. */
const timeout = 60

/** Heap cap in MB for the child, where the runtime supports it (Node). */
const memory = 512

/** Most bytes of JSON the child may write back. */
const maxOutput = 32 * 1024 * 1024

const source = import.meta.url.endsWith('.ts')
const worker = fileURLToPath(new URL(`./parse-worker.${source ? 'ts' : 'js'}`, import.meta.url))

function runtimeArgs(): string[] {
  const isBun = 'bun' in process.versions

  if (isBun) {
    return []
  }

  // Under Node, a .ts worker (development and tests) runs through tsx.
  return [`--max-old-space-size=${String(memory)}`, ...(source ? ['--import', 'tsx'] : [])]
}

/**
 * Parse a binary file in a child process: no environment variables (so no
 * secrets), a heap cap, and a hard time limit. A crash, a hang, or bad
 * output yields null, and the service keeps running.
 */
export function parseInSandbox(file: Uint8Array, mimeType: string): Promise<Page[] | null> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...runtimeArgs(), worker, mimeType], {
      env: { PATH: process.env['PATH'] ?? '' },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const output: Buffer[] = []
    let size = 0
    let settled = false

    const finish = (pages: Page[] | null): void => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        child.kill('SIGKILL')
        resolve(pages)
      }
    }

    const timer = setTimeout(() => {
      finish(null)
    }, timeout * 1000)

    child.stdout.on('data', (part: Buffer) => {
      size += part.byteLength

      if (size > maxOutput) {
        finish(null)
      } else {
        output.push(part)
      }
    })

    child.on('error', () => {
      finish(null)
    })

    child.on('close', (code) => {
      if (code !== 0) {
        finish(null)

        return
      }

      try {
        const parsed = JSON.parse(Buffer.concat(output).toString('utf8')) as { pages: Page[] | null }

        finish(Array.isArray(parsed.pages) ? parsed.pages : null)
      } catch {
        finish(null)
      }
    })

    child.stdin.on('error', () => undefined)
    child.stdin.end(file)
  })
}
