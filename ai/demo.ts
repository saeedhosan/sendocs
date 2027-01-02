import { execSync } from 'node:child_process'
import Fastify from 'fastify'

// Deliberately unsafe: proves that CodeQL blocks it. Never merged.
const app = Fastify()

app.get<{ Querystring: { name: string } }>('/demo', (request) => execSync('ls ' + request.query.name).toString())

await app.listen({ port: 3999 })
