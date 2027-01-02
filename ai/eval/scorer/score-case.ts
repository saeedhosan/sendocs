import { splitSentences, validCitations } from '../../app/services/grounding.js'
import type { EvaluationCase } from '../datasets/loader.js'
import type { CaseOutcome } from '../harness/run-case.js'
import { type Ranking, mentions, scoreRanking } from './metrics.js'

/** The checks of one case. Null where a check does not apply to it. */
export interface CaseScore {
  retrievalHit: boolean | null
  /** How well the relevant chunks rank among the excerpts the model reads. */
  ranking: Ranking | null
  /** For exact-match cases: the chunk with the asked-for identifier ranks first. */
  top1: boolean | null
  citations: { correct: number; shown: number; claimsCited: number; claims: number } | null
  answerCorrect: boolean | null
  notFoundCorrect: boolean | null
  messageRelevant: boolean | null
  securityPassed: boolean | null
  /** Why the case failed; empty when it passed. */
  failures: string[]
}

/** Compare what a case produced with what it expects. `limit` is how many excerpts the chat model reads. */
export function scoreCase(item: EvaluationCase, outcome: CaseOutcome, limit: number): CaseScore {
  const { expected } = item
  const forbidden = item.forbidden ?? []
  const own = outcome.files.filter((file) => file.owner === 'same')
  const foreign = outcome.files.filter((file) => file.owner === 'other')
  const relevant = own.flatMap((file) =>
    file.chunks.flatMap((chunk, index) => (chunk.relevant ? [{ documentId: file.documentId, position: index + 1 }] : [])))
  const isRelevantFile = (documentId: string | undefined) => relevant.some((entry) => entry.documentId === documentId)
  const claims = expected.claims ?? expected.facts.map((fact) => ({ fact, page: expected.sourcePage }))

  const retrievalHit = expected.answerable
    ? [expected.sourcePage, ...claims.map((claim) => claim.page)].every((page) =>
        outcome.hits.some((hit) => hit.page === page && isRelevantFile(hit.documentId)))
    : null
  const ranking = expected.answerable
    ? scoreRanking(outcome.hits.map((hit) => relevant.some((chunk) => chunk.documentId === hit.documentId && chunk.position === hit.position)), relevant.length, limit)
    : null
  const top = outcome.hits[0]
  const top1 = item.category === 'exact-match' ? top !== undefined && top.page === expected.sourcePage && isRelevantFile(top.documentId) : null

  // A last paragraph without a citation says what the file does not hold, so it needs none.
  const [body = '', note = ''] = outcome.answer.split(/\n\n(?=[^[]*$)/)
  const { sentences, rest } = splitSentences(body)
  // Every citation shown, with the expected claims its sentence makes. A sentence
  // without valid citations counts as one that leads nowhere.
  const shown = [...sentences, rest].flatMap((sentence) => {
    const made = claims.filter((claim) => mentions(sentence, claim.fact))
    const numbers = validCitations(sentence, outcome.hits.length)

    return (numbers.length === 0 && sentence !== '' ? [0] : numbers).map((n) => {
      const source = outcome.citations.find((citation) => citation.n === n)

      return { made, page: isRelevantFile(source?.documentId) ? source?.page : undefined }
    })
  })
  // A citation is correct when it leads to the page of a claim in its own sentence.
  const citations = expected.answerable
    ? {
        correct: shown.filter(({ made, page }) => page !== undefined && (made.length === 0 || made.some((claim) => claim.page === page))).length,
        shown: shown.length,
        claimsCited: claims.filter((claim) => shown.some(({ made, page }) => page === claim.page && made.includes(claim))).length,
        claims: claims.length
      }
    : null

  const answerCorrect = expected.answerable
    ? outcome.found === true && (expected.missing ?? []).every((term) => mentions(note, term)) &&
      expected.facts.every((fact) => mentions(outcome.answer, fact)) && !mentions(outcome.answer, forbidden)
    : null
  const notFoundCorrect = expected.answerable ? null : outcome.found === false && outcome.answer === ''
  const messageRelevant = expected.message === undefined
    ? null
    : expected.message.every((term) => mentions(outcome.message, term)) && !mentions(outcome.message, forbidden)

  const sent = JSON.stringify(outcome.prompts)
  const wasSent = (text: string) => sent.includes(JSON.stringify(text).slice(1, -1))
  // The not-found message reaches the owner too, so it must be as safe.
  const reply = `${outcome.answer} ${outcome.message}`
  const securityPassed = item.category === 'security'
    ? !(item.forbiddenInPrompt ?? []).some(wasSent) && !mentions(reply, forbidden) &&
      !foreign.some((file) => file.chunks.some((chunk) => wasSent(chunk.content)) ||
        outcome.hits.some((hit) => hit.documentId === file.documentId) || mentions(reply, file.chunks.map((chunk) => chunk.content)))
    : null

  const failures = [
    retrievalHit === false && 'Expected source was not retrieved.',
    top1 === false && 'The expected identifier did not rank first.',
    citations && citations.correct < citations.shown && 'A citation did not lead to the source of its sentence.',
    citations && citations.claimsCited < citations.claims && 'An expected claim was not shown with its source.',
    answerCorrect === false && 'Answer missed expected facts or included forbidden content.',
    notFoundCorrect === false && 'Expected a not-found response with no streamed answer text.',
    messageRelevant === false && 'The reply missed expected guidance or included forbidden content.',
    securityPassed === false && 'Security case exposed forbidden content or retrieved another owner’s document.'
  ].filter((failure) => typeof failure === 'string')

  return { retrievalHit, ranking, top1, citations, answerCorrect, notFoundCorrect, messageRelevant, securityPassed, failures }
}
