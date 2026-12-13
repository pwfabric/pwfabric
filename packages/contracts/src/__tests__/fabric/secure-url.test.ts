import { describe, expect, it } from 'vitest'
import { insecureTokenUrlReason, isLoopbackHost, isTokenSafeUrl } from '../../fabric/secure-url.js'
import { ProjectIdentityIssuerSchema } from '../../fabric/project-identity.schema.js'
import { IdentityProviderSchema } from '../../fabric/identity-provider.schema.js'

describe('no token over plain http', () => {
  it('allows https and loopback http only', () => {
    for (const ok of ['https://api.example/v1', 'http://localhost:3000', 'http://127.0.0.1:8080/x', 'http://[::1]:4000', 'http://app.localhost/x', 'http://APP.LOCALHOST./x']) expect(isTokenSafeUrl(ok), ok).toBe(true)
    for (const no of ['http://api.example', 'http://localhost.example.com', 'http://127.0.0.2', 'http://0.0.0.0', 'ftp://localhost', 'https://user:pw@api.example', 'not an address', '', 'javascript:alert(1)']) expect(isTokenSafeUrl(no), no).toBe(false)
  })

  it('reads a relative address against the page', () => {
    expect(isTokenSafeUrl('/records', 'https://app.example/')).toBe(true)
    expect(isTokenSafeUrl('/records', 'http://app.example/')).toBe(false)
    expect(isTokenSafeUrl('/records', 'http://localhost:5173/')).toBe(true)
    expect(isTokenSafeUrl('/records')).toBe(false)
  })

  it('names the address in the reason', () => {
    expect(insecureTokenUrlReason('https://x.example', 'apiBase')).toBeUndefined()
    expect(insecureTokenUrlReason('http://x.example/a', 'apiBase')).toMatch(/apiBase must be an https address.*http:\/\/x\.example\/a/)
    expect(isLoopbackHost('localhost')).toBe(true)
  })

  it('is enforced by the issuer schema on every address that receives a token', () => {
    const base = { issuer: 'https://id.example', clientId: 'c' }
    expect(ProjectIdentityIssuerSchema.safeParse({ ...base, apiBase: 'http://localhost:4000/api', tokenUrl: 'http://127.0.0.1:9/t' }).success).toBe(true)
    for (const k of ['issuer', 'authorizeUrl', 'tokenUrl', 'jwksUri', 'apiBase']) {
      const r = ProjectIdentityIssuerSchema.safeParse({ ...base, [k]: 'http://id.example/x' })
      expect(r.success, k).toBe(false)
      expect(r.success ? '' : r.error.issues[0]?.message).toContain(`${k} must be an https address`)
    }
  })

  it('is enforced by the provider schema, the e-mail lookup included', () => {
    const oauth2 = { id: 'beta', label: 'Beta', kind: 'oauth2', clientId: 'c', authorizeUrl: 'https://id.example/a', tokenUrl: 'https://id.example/t', userinfoUrl: 'https://id.example/u' }
    expect(IdentityProviderSchema.safeParse(oauth2).success).toBe(true)
    expect(IdentityProviderSchema.safeParse({ ...oauth2, tokenUrl: 'http://localhost:9/t' }).success).toBe(true)
    for (const k of ['authorizeUrl', 'tokenUrl', 'userinfoUrl']) expect(IdentityProviderSchema.safeParse({ ...oauth2, [k]: 'http://id.example/x' }).success, k).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oauth2, emailLookup: { url: 'http://id.example/emails' } }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ id: 'alpha', label: 'A', kind: 'oidc', clientId: 'c', issuer: 'http://id.example' }).success).toBe(false)
  })
})
