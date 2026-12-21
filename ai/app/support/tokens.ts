/**
 * Splits text the way BPE tokenizers do before merging: contractions,
 * words with their leading space, numbers in groups of up to three
 * digits, punctuation runs, and whitespace.
 */
const pieces = /'(?:[sdmt]|ll|ve|re)| ?[\p{L}\p{M}]+| ?\p{N}{1,3}| ?[^\s\p{L}\p{N}]+|\s+/gu

/**
 * Scripts written without spaces, where a tokenizer spends about one
 * token per character.
 */
const dense = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u

function wordTokens(word: string): number {
  const letters = word.trimStart().length

  if (dense.test(word)) {
    return letters
  }

  // Other alphabets have fewer merges in provider vocabularies.
  if (!/^ ?\p{Script=Latin}/u.test(word)) {
    return Math.ceil(letters / 3)
  }

  // Common words are one token; longer ones split about every 6 letters.
  return letters <= 8 ? 1 : Math.ceil(letters / 6)
}

function pieceTokens(piece: string): number {
  if (/^\s+$/u.test(piece)) {
    return piece.length > 1 || piece.includes('\n') ? 1 : 0
  }

  if (/^ ?\p{L}/u.test(piece)) {
    return wordTokens(piece)
  }

  if (/^ ?\p{N}/u.test(piece)) {
    return 1
  }

  // Punctuation and symbols: short runs are one token, long runs merge further.
  const symbols = piece.trimStart().length

  return symbols <= 2 ? 1 : Math.ceil(symbols / 4)
}

/**
 * Estimate how many tokens a text uses. It follows how provider
 * tokenizers split text, so it stays close to their counts for English
 * and other languages without shipping a model-specific vocabulary.
 */
export function countTokens(text: string): number {
  let total = 0

  for (const match of text.matchAll(pieces)) {
    total += pieceTokens(match[0])
  }

  return total
}
