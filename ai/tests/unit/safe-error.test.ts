import { Writable } from 'node:stream'

import { APICallError } from 'ai'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { describe, expect, it } from 'vitest'

import { safeError } from '../../app/support/safe-error.js'
import { buildApp, loggerOptions } from '../../bootstrap/app.js'

const secret = 'Invoice INV-104 for Jane Client, account 99-1234'

/** What the app's logger writes, one line per entry. */
async function logged(write: (log: { error: (...args: unknown[]) => void }) => void): Promise<string> {
  const lines: string[] = []
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString())
      done()
    },
  })
  const app = buildApp({ logger: { ...loggerOptions, level: 'info', stream } })

  write(app.log)
  await app.close()

  return lines.join('')
}

function failedQuery(): DrizzleQueryError {
  const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    detail: `Failing row contains (${secret}).`,
  })

  return new DrizzleQueryError('insert into "document_chunks" ("content") values ($1)', [secret, [0.1, 0.2]], cause)
}

describe('safeError', () => {
  it('keeps a failed query without its values', () => {
    const error = safeError(failedQuery())

    expect(error.message).toBe('Failed query: insert into "document_chunks" ("content") values ($1)')
    expect(error.cause).toMatchObject({ code: '23505', message: 'duplicate key value violates unique constraint' })
    expect(JSON.stringify(error)).not.toContain(secret)
    expect(error.stack.split('\n')[0]).toBe(`DrizzleQueryError: ${error.message}`)
  })

  it('drops the prompt a provider error carries', () => {
    const error = safeError(
      new APICallError({
        message: 'Bad Request',
        url: 'https://provider.test/v1/chat',
        requestBodyValues: { messages: [{ role: 'user', content: secret }] },
        statusCode: 400,
        responseBody: `{"echo":"${secret}"}`,
      }),
    )

    expect(error).toMatchObject({ type: 'APICallError', message: 'Bad Request', statusCode: 400 })
    expect(JSON.stringify(error)).not.toContain(secret)
  })

  it('describes a thrown value that is not an error without its content', () => {
    expect(JSON.stringify(safeError(secret))).not.toContain(secret)
  })
})

describe('the app logger', () => {
  it('writes no client text for an error logged on its own or under "error"', async () => {
    const output = await logged((log) => {
      log.error(failedQuery())
      log.error({ event: 'ai.usage_record_failed', error: failedQuery() }, 'Could not record AI usage')
    })

    expect(output).toContain('Failed query: insert into')
    expect(output).not.toContain(secret)
  })
})
