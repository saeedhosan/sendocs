// Run by tests/unit/sandbox.test.ts through runRestricted() to check what a
// hostile parser could see or do inside the sandbox.
import { readFileSync, writeFileSync } from 'node:fs'

const mode = process.argv[2]

if (mode === 'env') {
  process.stdout.write(JSON.stringify({ env: process.env, cwd: process.cwd() }))
} else if (mode === 'limits') {
  process.stdout.write(readFileSync('/proc/self/limits', 'utf8'))
} else if (mode === 'memory') {
  const blocks = []
  for (let i = 0; i < 64; i++) blocks.push(new Uint8Array(16 * 1024 * 1024).fill(1))
  process.stdout.write('allocated')
} else if (mode === 'write') {
  writeFileSync('big.bin', new Uint8Array(60 * 1024 * 1024))
  process.stdout.write('written')
} else if (mode === 'crash') {
  process.exit(3)
} else if (mode === 'stdin') {
  const parts = []
  for await (const part of process.stdin) parts.push(part)
  process.stdout.write(Buffer.concat(parts).toString('utf8'))
}
