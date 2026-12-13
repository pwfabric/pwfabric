import { describe, expect, it } from 'vitest'
import { isExpressionLink } from '../links.js'

describe('isExpressionLink', () => {
  it('reads an expression with leading whitespace as an expression', () => {
    for (const v of ['{{row.url}}', ' {{row.url}}', '\n\t{{x}}']) expect(isExpressionLink(v), v).toBe(true)
    for (const v of ['/a/{{x}}', 'https://x.example', '']) expect(isExpressionLink(v), v).toBe(false)
  })
})
