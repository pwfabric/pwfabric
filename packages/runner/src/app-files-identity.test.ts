import { describe, expect, it } from 'vitest'
import { identityOf } from './app-files.js'

const jwt = (payload: object): string => `x.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`

describe('app-files cache identity (security)', () => {
  it('keys by oid, falls back to sub, anon without a token', () => {
    expect(identityOf(jwt({ oid: 'a', sub: 'b' }))).toBe('a')
    expect(identityOf(jwt({ sub: 'b' }))).toBe('b')
    expect(identityOf(null)).toBe('anon')
    expect(identityOf('garbage')).toBe('unknown')
  })
})
