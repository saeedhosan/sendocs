/*
 * A stand-in for an OpenAI-compatible AI provider, so the journey costs nothing
 * and always gets the same answer. It answers only when the prompt holds the
 * uploaded file's text, which proves the file was read, stored, and found.
 */
import { createServer } from 'node:http'

const fact = /Rent is (\d+) USD per month/

function answer(prompt) {
  const rent = fact.exec(prompt)?.[1]

  return rent === undefined ? 'NOT_FOUND' : `The rent is ${rent} USD per month [1].`
}

createServer(async (request, response) => {
  let body = ''

  for await (const chunk of request) {
    body += chunk
  }

  const { model, input, dimensions, messages } = JSON.parse(body)

  if (request.url === '/v1/embeddings') {
    const embedding = Array(dimensions ?? 1536).fill(0.5)

    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({
        object: 'list',
        model,
        data: [input].flat().map((_, index) => ({ object: 'embedding', index, embedding })),
        usage: { prompt_tokens: 1, total_tokens: 1 },
      }),
    )

    return
  }

  const chunk = (delta, finishReason = null) =>
    `data: ${JSON.stringify({
      id: 'journey',
      object: 'chat.completion.chunk',
      created: 0,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`

  response.setHeader('Content-Type', 'text/event-stream')
  response.write(chunk({ role: 'assistant', content: answer(JSON.stringify(messages)) }))
  response.end(`${chunk({}, 'stop')}data: [DONE]\n\n`)
}).listen(11434)
