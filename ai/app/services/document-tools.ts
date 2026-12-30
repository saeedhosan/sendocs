import { type ToolSet, tool } from 'ai'
import { z } from 'zod'

import config from '../../config/app.js'

/*
| The read-only document tools a model may call. The API owns and runs them
| (POST /internal/v1/tools/{name}); this file only describes them and passes
| calls on. Whose documents they read comes from the context token the API
| issued, which a model never sees and no argument can replace.
*/

const text = z.string().max(255)

const summary = z.object({
  id: z.uuid(),
  label: text,
  fileName: text,
  status: z.string().max(20),
})

const listOutput = z.object({ documents: z.array(summary).max(50), truncated: z.boolean() })

const getOutput = z.object({
  document: summary.extend({ mimeType: text, sizeBytes: z.number().int().nonnegative(), uploadedAt: text }),
})

/** A failed tool call. Its message is shown to the model, so it holds only a code. */
export class ToolError extends Error {
  constructor(public readonly code: string) {
    super(`The tool failed: ${code}.`)
  }
}

const errorBody = z.object({ error: z.object({ code: z.string().regex(/^[a-z_]{1,50}$/) }) })

/** Run one tool in the API and keep only the fields its output defines. */
async function callTool<T extends z.ZodType>(name: string, args: object, output: T, context: string, signal?: AbortSignal): Promise<z.infer<T>> {
  const timeout = AbortSignal.timeout(config.tools.timeout * 1000)
  let status: number
  let body: unknown

  try {
    const response = await fetch(`${config.tools.apiUrl.replace(/\/+$/, '')}/internal/v1/tools/${name}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${config.serviceToken}`,
        'Content-Type': 'application/json',
        'X-Tool-Context': context,
      },
      body: JSON.stringify(args),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })

    status = response.status
    body = await response.json()
  } catch {
    throw new ToolError('tool_unavailable')
  }

  if (status !== 200) {
    throw new ToolError(errorBody.safeParse(body).data?.error.code ?? 'tool_unavailable')
  }

  const result = output.safeParse(body)

  if (!result.success) {
    throw new ToolError('tool_unavailable')
  }

  return result.data
}

/**
 * The tools for one question, or none while the feature is off or without a
 * context from the API. Providers allow no dots in tool names, so
 * `documents.list` is offered to a model as `documents_list`.
 */
export function documentTools(context: string | undefined): ToolSet {
  if (!config.tools.documents || context === undefined || context === '') {
    return {}
  }

  return {
    documents_list: tool({
      description: 'List the files of the current request that are enabled for Ask AI, with their label, file name, and status.',
      inputSchema: z.strictObject({}),
      execute: (input, { abortSignal }) => callTool('documents.list', input, listOutput, context, abortSignal),
    }),
    documents_get: tool({
      description: 'Get the details of one file of the current request: label, file name, status, type, size, and upload time. Not its contents.',
      inputSchema: z.strictObject({ documentId: z.uuid().describe('The id of a file from documents_list.') }),
      execute: (input, { abortSignal }) => callTool('documents.get', input, getOutput, context, abortSignal),
    }),
  }
}
