/**
 * `t()` fills a message's `{placeholders}` from an object written in the
 * expression. Found by the market's publisher centre (5.0.0): the object was
 * a syntax error and the prop showed the expression as written.
 */
import { describe, it, expect } from 'vitest'
import { resolveValueIn } from '../resolve-expressions.js'
import { messageHelpers } from '../messages.js'

const helpers = messageHelpers({ 'cart.count': '{n} items for {who}', 'a': 'A' }, 'en')
const data = { state: { items: [1, 2, 3], user: 'Ada' } }

describe('t() with values', () => {
  it('a whole value and a mixed text', () => {
    expect(resolveValueIn("{{t('cart.count', { n: state.items.length, who: state.user })}}", data, { helpers })).toBe('3 items for Ada')
    expect(resolveValueIn("Cart: {{t('cart.count', { n: 0, who: 'you' })}}.", data, { helpers })).toBe('Cart: 0 items for you.')
  })
  it('an object closing right before the braces needs a space: `{ … } }}`', () => {
    expect(resolveValueIn("{{ { n: 1 }.n }}", data, { helpers })).toBe(1)
  })
})
