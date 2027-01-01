import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Page } from './chunker.js'

/** Seconds a parse may take, wall clock and CPU, before the child is killed. */
const timeout = 60

/** Memory cap in MB for the child: its data segment, and the heap on Node. */
const memory = 512

/** Most MB the child may write to a file, in its temp dir. */
const maxFileSize = 50

/** Most open files for the child. */
const maxFiles = 64

/** Most bytes of JSON the child may write back. */
const maxOutput = 32 * 1024 * 1024

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
const worker = fileURLToPath(new URL(`./parse-worker.${extension}`, import.meta.url))

function runtimeArgs(script: string): string[] {
  const isBun = 'bun' in process.versions

  if (isBun) {
    return []
  }

  // Under Node, a .ts worker (development and tests) runs through tsx,
  // resolved here because the child starts in its own temp dir.
  return [`--max-old-space-size=${String(memory)}`, ...(script.endsWith('.ts') ? ['--import', import.meta.resolve('tsx')] : [])]
}

/**
 * Kernel limits set before the runtime starts: memory, CPU seconds, file
 * size (in 512-byte blocks), open files, and no core dumps.
 *
 * Node 24 reserves more virtual memory at startup than a 512 MB data limit
 * allows and dies before it reads the file, so under Node the memory cap is
 * the `--max-old-space-size` heap limit in runtimeArgs() instead.
 */
const limits = [
  ...('bun' in process.versions ? [`ulimit -d ${String(memory * 1024)}`] : []),
  `ulimit -t ${String(timeout)}`,
  `ulimit -f ${String(maxFileSize * 2048)}`,
  `ulimit -n ${String(maxFiles)}`,
  'ulimit -c 0',
  'exec "$@"',
].join(' && ')

function command(script: string, scriptArgs: string[]): [string, string[]] {
  const args = [...runtimeArgs(script), script, ...scriptArgs]

  if (process.platform === 'win32') {
    return [process.execPath, args]
  }

  return ['/bin/sh', ['-c', limits, 'parse', process.execPath, ...args]]
}

/**
 * Parse a binary file in a restricted child process:
 *
 * - no inherited environment, so no secrets; only PATH, HOME, and TMPDIR;
 * - its own temp dir as working directory, deleted afterwards;
 * - the file arrives on stdin, so no path the caller controls is opened;
 * - kernel limits on memory, CPU, file size, and open files, plus a hard
 *   wall-clock kill.
 *
 * A crash, a hang, a limit hit, or bad output yields null, and the service
 * keeps running.
 */
export async function parseInSandbox(file: Uint8Array, mimeType: string): Promise<Page[] | null> {
  const output = await runRestricted(worker, [mimeType], file)

  if (output === null) {
    return null
  }

  try {
    const parsed = JSON.parse(output) as { pages: Page[] | null }

    return Array.isArray(parsed.pages) ? parsed.pages : null
  } catch {
    return null
  }
}

/**
 * Run a script under the restrictions above with `input` on stdin, and
 * return its stdout, or null if it failed, hit a limit, or timed out.
 */
export async function runRestricted(script: string, args: string[], input: Uint8Array): Promise<string | null> {
  const dir = await mkdtemp(join(tmpdir(), 'sendocs-parse-'))

  try {
    return await run(script, args, input, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function run(script: string, scriptArgs: string[], input: Uint8Array, dir: string): Promise<string | null> {
  const [program, args] = command(script, scriptArgs)

  return new Promise((resolve) => {
    const child = spawn(program, args, {
      cwd: dir,
      env: { PATH: process.env['PATH'] ?? '', HOME: dir, TMPDIR: dir },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const output: Buffer[] = []
    let size = 0
    let settled = false

    const finish = (result: string | null): void => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        child.kill('SIGKILL')
        resolve(result)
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
      finish(code === 0 ? Buffer.concat(output).toString('utf8') : null)
    })

    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}
