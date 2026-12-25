import { describe, expect, it } from 'vitest'
import { identityOf } from './app-files.js'

const jwt = (payload: object): string => `x.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`

describe('app-files cache identity (security)', () => {
  it('keys by oid, falls back to sub, anon without a token', () => {
    expect(identityOf(jwt({ oid: 'a', sub: 'b' }))).toBe('a')
    expect(identityOf(jwt({ sub: 'b' }))).toBe('b')
    expect(identityOf(null)).toBe('anon')
  })

  it('tells two people apart whose tokens name nobody', () => {
    for (const [a, b] of [['opaque-of-ada', 'opaque-of-bora'], [jwt({ n: 1 }), jwt({ n: 2 })], [jwt({ sub: '', n: 1 }), jwt({ sub: '', n: 2 })]] as const) {
      expect(identityOf(a)).toBe(identityOf(a))
      expect(identityOf(a)).not.toBe(identityOf(b))
      expect(identityOf(a)).not.toContain(a)
    }
  })
})
