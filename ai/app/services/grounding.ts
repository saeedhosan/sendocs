/** A sentence ends at punctuation or a new line, then takes the citations written after it. */
const sentenceEnd =
  /(?:[.!?…]+["'”’)]*(?=\s|\[)|[。！？।]+["”’」）]*|\n)(?:\s*\[\s*\d[^\]]*\])*\s*(?=[^\s[]|\[[^\]\d\s])/gu

/** A period that does not end a sentence: a list number, an initial, or an abbreviation. A bare "Yes." or "No." belongs to what follows. */
const falseEnds = [
  /^\s*\d+\.\s*$/u,
  /(?:^|[\s(.])\p{Lu}\.\s*$/u,
  /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|st|nos?|art|sec|vs|approx|e\.g|i\.e|yes)\.\s*$/iu,
]

/**
 * Split off the finished sentences of a text that is still being written. A
 * sentence is finished once the text after it shows that no citation follows.
 */
export function splitSentences(text: string): { sentences: string[]; rest: string } {
  const sentences: string[] = []
  let start = 0

  for (const match of text.matchAll(sentenceEnd)) {
    const end = match.index + match[0].length
    const sentence = text.slice(start, end)

    if (!falseEnds.some((pattern) => pattern.test(sentence))) {
      sentences.push(sentence)
      start = end
    }
  }

  return { sentences, rest: text.slice(start) }
}

/**
 * The excerpt numbers a sentence cites, each once. Models also group them,
 * such as "[1, 2]". Empty when it cites nothing, or when any citation is
 * malformed or has no matching excerpt, so the sentence cannot be trusted.
 */
export function validCitations(sentence: string, excerpts: number): number[] {
  const cited = new Set<number>()

  for (const [, list = '', close] of sentence.matchAll(/\[(\s*\d[^\]]*)(\]?)/g)) {
    if (close !== ']') {
      return []
    }

    for (const part of list.split(',')) {
      const n = /^\s*\d+\s*$/.test(part) ? Number(part) : 0

      if (n < 1 || n > excerpts) {
        return []
      }

      cited.add(n)
    }
  }

  return [...cited]
}
