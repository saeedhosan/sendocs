import { APICallError } from 'ai'
import { expect, it } from 'vitest'

import { reasonOf } from '../../../eval/harness/models.js'

it('tells why a provider refused a call in one line', () => {
  const error = new APICallError({ message: 'You exceeded your quota.\n* limit: 20', url: 'https://example.com', requestBodyValues: {}, statusCode: 429 })

  expect(reasonOf(error)).toBe('429 You exceeded your quota. * limit: 20')
  expect(reasonOf(new Error('No connection'))).toBe('No connection')
})
