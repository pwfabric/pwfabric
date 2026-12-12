import { describe, expect, it } from 'vitest'
import { idTokenNonceMatches } from './auth.js'
import { buildAuthorizeUrl } from './pkce.js'

const b64url = (o: unknown): string => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const idToken = (claims: Record<string, unknown>): string => `${b64url({ alg: 'none' })}.${b64url(claims)}.`

describe('nonce (B15)', () => {
  it('is sent on the authorize request', () => {
    const url = new URL(
      buildAuthorizeUrl(
        { provider: 'oauth2-pkce', issuer: 'https://issuer', clientId: 'c', scopes: ['openid'] } as never,
        { challenge: 'ch', state: 'st', redirectUri: 'http://localhost/', authorizeUrl: 'https://issuer/authorize', nonce: 'n-1' }
      )
    )
    expect(url.searchParams.get('nonce')).toBe('n-1')
  })

  it('an ID token must echo it', () => {
    expect(idTokenNonceMatches(idToken({ nonce: 'n-1' }), 'n-1')).toBe(true)
    expect(idTokenNonceMatches(idToken({ nonce: 'other' }), 'n-1')).toBe(false)
    expect(idTokenNonceMatches(idToken({}), 'n-1')).toBe(false)
    expect(idTokenNonceMatches('garbage', 'n-1')).toBe(false)
  })

  it('nothing to check without an ID token or a nonce', () => {
    expect(idTokenNonceMatches(undefined, 'n-1')).toBe(true)
    expect(idTokenNonceMatches(idToken({}), undefined)).toBe(true)
  })
})
