import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { runRestricted } from '../../app/services/sandbox.js'

const probe = fileURLToPath(new URL('../fixtures/sandbox-probe.mjs', import.meta.url))
const empty = new Uint8Array()

describe.skipIf(process.platform !== 'linux')('the parser sandbox', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('inherits no secrets, only PATH, HOME, and TMPDIR', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-secret')
    vi.stubEnv('AI_DB_PASSWORD', 'db-secret')

    const output = await runRestricted(probe, ['env'], empty)
    const { env } = JSON.parse(output ?? '{}') as { env: Record<string, string> }

    expect(Object.keys(env).filter((key) => !['PWD', 'SHLVL', '_'].includes(key)).sort()).toEqual([
      'HOME',
      'PATH',
      'TMPDIR',
    ])
    expect(output).not.toContain('secret')
  })

  it('works in its own temp dir and deletes it afterwards', async () => {
    const output = await runRestricted(probe, ['env'], empty)
    const { env, cwd } = JSON.parse(output ?? '{}') as { env: Record<string, string>; cwd: string }

    expect(cwd.startsWith(tmpdir())).toBe(true)
    expect(cwd).toContain('sendocs-parse-')
    expect(env['TMPDIR']).toBe(cwd)
    expect(env['HOME']).toBe(cwd)
    expect(existsSync(cwd)).toBe(false)
  })

  it('runs under kernel limits on CPU, memory, file size, and open files', async () => {
    const limits = (await runRestricted(probe, ['limits'], empty)) ?? ''

    expect(limits).toMatch(/Max cpu time\s+60\s+60/)
    expect(limits).toMatch(/Max data size\s+536870912\s+536870912/)
    expect(limits).toMatch(/Max file size\s+52428800\s+52428800/)
    expect(limits).toMatch(/Max open files\s+64\s+64/)
    expect(limits).toMatch(/Max core file size\s+0\s+0/)
  })

  it('stops a parser that allocates past the memory cap', async () => {
    expect(await runRestricted(probe, ['memory'], empty)).toBeNull()
  })

  it('stops a parser that writes a file past the size cap', async () => {
    expect(await runRestricted(probe, ['write'], empty)).toBeNull()
  })

  it('treats a crash as a failed parse', async () => {
    expect(await runRestricted(probe, ['crash'], empty)).toBeNull()
  })

  it('passes the file only on stdin', async () => {
    const output = await runRestricted(probe, ['stdin'], new TextEncoder().encode('file bytes'))

    expect(output).toBe('file bytes')
  })
})
