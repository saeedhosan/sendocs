import { describe, expect, it } from 'vitest'

import { countTokens } from '../../app/support/tokens.js'

// Token counts from OpenAI's o200k_base tokenizer, measured once.
const samples: [string, string, number][] = [
  [
    'prose',
    'The tenant agrees to pay the monthly rent on or before the first day of each month. Late payments will incur a penalty of five percent of the outstanding balance, calculated daily until the full amount is received.',
    41,
  ],
  [
    'invoice',
    'Invoice #INV-2026-0042\nDate: 12/03/2026\nBill to: Acme Corp, 221B Baker Street, London NW1 6XE\nItem            Qty   Price\nConsulting       12   $1,250.00\nTotal due: $15,000.00 (VAT 20%)\n',
    73,
  ],
  [
    'csv',
    'name,email,amount,date\nJohn Smith,john@example.com,1234.56,2026-01-15\nJane Doe,jane.doe@example.org,98.10,2026-02-01\n',
    45,
  ],
  ['bangla', 'আমি বাংলায় গান গাই। এই নথিটি একটি চুক্তি।', 16],
  ['chinese', '本合同由双方于二零二六年签订，租金每月支付一次。', 20],
]

describe('countTokens', () => {
  it.each(samples)('stays within 20%% of a real tokenizer for %s', (_name, text, expected) => {
    const estimate = countTokens(text)

    expect(Math.abs(estimate - expected) / expected).toBeLessThanOrEqual(0.2)
  })

  it('counts nothing for empty text', () => {
    expect(countTokens('')).toBe(0)
  })

  it('counts a common word with its space as one token', () => {
    expect(countTokens('hello')).toBe(1)
    expect(countTokens(' world')).toBe(1)
  })

  it('splits long numbers into groups of three digits', () => {
    expect(countTokens('1234567')).toBe(3)
  })

  it('grows with the text', () => {
    const sentence = 'The rent is due on the first day of the month. '

    expect(countTokens(sentence.repeat(10))).toBeGreaterThan(countTokens(sentence) * 9)
  })
})
