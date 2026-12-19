import { describe, it, expect } from 'vitest'
import { createExpressionEvaluator, DEFAULT_BINDING_HELPERS as H } from '../expression.js'

const enc = (v?: unknown) => H['urlEncode']!(v) as string

describe('urlEncode', () => {
  it('keeps what a visitor typed inside one query value', () => {
    for (const typed of ['salt & pepper', 'a=b#c?d', '100% çay', '1+1', 'a/b', '😀']) {
      expect(new URL(`https://x.example/s?q=${enc(typed)}&page=2`).searchParams.get('q')).toBe(typed)
    }
    expect(enc('salt & pepper')).toBe('salt%20%26%20pepper')
  })
  it('writes a missing value as empty, and numbers and booleans as text', () => {
    expect([enc(undefined), enc(null), enc(''), enc(0), enc(false)]).toEqual(['', '', '', '0', 'false'])
  })
  it('never throws on half a surrogate pair', () => {
    expect(enc('a\uD83D')).toBe('a%EF%BF%BD')
    expect(enc('\uDE00b')).toBe('%EF%BF%BDb')
  })
  it('is called from an address template', () => {
    const evaluator = createExpressionEvaluator()
    expect(evaluator.interpolate('/search?q={{urlEncode(state.q)}}', { state: { q: 'a&b' } } as never)).toBe('/search?q=a%26b')
  })
})
