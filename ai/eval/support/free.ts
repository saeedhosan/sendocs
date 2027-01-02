/*
| The free live mode (`bun run eval:free`): only models that Google offers
| on the Gemini free tier, slowed down to fit its per-minute limits.
|
| The mode cannot see whether a key's Google project has billing turned on.
| Only a project without a billing account is sure to cost nothing.
*/

/** Free of charge on the Gemini free tier: https://aistudio.google.com/docs/pricing (checked Jan 2, 2027). */
const freeModels = { chat: 'gemini-3.5-flash-lite', embedding: 'gemini-embedding-001' }

/** The free judge differs from the chat model, as a model is too kind to its own answers. The price is for the cost limit. */
export const freeJudge = { model: 'gemini-3.1-flash-lite', price: { inputPerMillion: 0.25, outputPerMillion: 1.5 } }

/** Google shows a key's real limits only in AI Studio, so these are cautious: 10 chat calls and 80 embedded texts a minute. */
const msPerChatCall = 6000
const msPerEmbeddedText = 750

/** Point the service at the free models, whatever the .env file says. Call it before config/ai.ts loads. */
export function useFreeModels(env: NodeJS.ProcessEnv, chatModel = freeModels.chat): void {
  if (!env['GEMINI_API_KEY']) {
    throw new Error('Set GEMINI_API_KEY to a key from a Google project without a billing account.')
  }

  env['AI_PROVIDER'] = 'gemini'
  env['AI_EMBEDDING_PROVIDER'] = 'gemini'
  env['AI_CHAT_MODEL'] = chatModel
  env['AI_EMBEDDING_MODEL'] = freeModels.embedding
  // Empty means Google's own host.
  env['GEMINI_URL'] = ''
}

/** Before trying a failed case again: the per-minute limits are free again after this. */
export const msBeforeRetry = 60_000
export const freeRetries = 2

/** How long to wait after a case, so that its calls stay within the limits. */
export function pauseAfter(calls: { chatCalls: number; embeddedTexts: number }, elapsedMs: number): number {
  return Math.max(0, calls.chatCalls * msPerChatCall - elapsedMs, calls.embeddedTexts * msPerEmbeddedText - elapsedMs)
}
