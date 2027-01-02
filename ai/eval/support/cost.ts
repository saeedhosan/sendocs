import config from '../../config/ai.js'

export interface Price {
  inputPerMillion: number
  outputPerMillion: number
}

/** US dollars for a number of tokens. */
export function costOf(price: Price, inputTokens: number, outputTokens: number): number {
  return (inputTokens * price.inputPerMillion + outputTokens * price.outputPerMillion) / 1_000_000
}

/** The price of a model named <provider>/<model>. */
export function priceOf(model: string): Price {
  const price = config.observability.prices[model]
  if (!price) throw new Error(`Add a price for "${model}" to AI_MODEL_PRICES, so the cost limit can work.`)

  return price
}
