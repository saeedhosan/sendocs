/** The value of a command option written as --name=value. */
export function option(name: string): string | undefined {
  return process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3)
}

export const flag = (name: string) => process.argv.includes(`--${name}`)

/** --max-cost: the most a run with real models may cost, in US dollars. */
export function maxCostOption(): number {
  const maxCost = Number(option('max-cost') ?? 0.5)
  if (!(maxCost > 0)) throw new Error('--max-cost must be a number of dollars above 0.')

  return maxCost
}
