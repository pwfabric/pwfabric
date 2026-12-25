import { describe, expect, it } from 'vitest'
import { isSafeCssValue, isSafeCssVarName, insecureTokenUrlReason, isLoopbackHost, isSafeBoundSegment, isTokenSafeUrl, isUnderBasePath, wholeAddressProblem } from '../../fabric/secure-url.js'
import { engineDeclarationSchema } from '../../fabric/atom.schema.js'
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

describe('values bound into an address', () => {
  it('a path segment is one safe segment: no slash, backslash, dots, ?, #, %, whitespace or control character', () => {
    for (const ok of ['u1', 'ada@x.example', '2026-12-10T09:00:00Z', '2026-12-10T09:00:00+01:00', '0b7d1c56-3f7e', 'a.b', '42']) expect(isSafeBoundSegment(ok), ok).toBe(true)
    for (const no of ['', '.', '..', 'a/b', 'a\\b', 'a\\/b', '%2f', '%252f', 'a?b', 'a#b', 'a b', 'a\tb', 'a\u0000b', '\u007f']) expect(isSafeBoundSegment(no), JSON.stringify(no)).toBe(false)
  })

  it('a template that begins with a placeholder takes its whole address from a value', () => {
    expect(wholeAddressProblem('{x}', 'p')).toMatch(/whole address/)
    expect(wholeAddressProblem('{x}/more', 'p')).toMatch(/whole address/)
    expect(wholeAddressProblem('/users/{x}', 'p')).toBeUndefined()
    expect(wholeAddressProblem('https://api.example/{x}', 'p')).toBeUndefined()
  })

  const decl = (extra: Record<string, unknown>) => ({ host: 'api.example.com', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id' }, ...extra })
  it('the engine declaration schema refuses a whole-address template (search, enrich, batch, derived media, an address key in the body)', () => {
    const search = (path: string, body: unknown) => ({ search: { method: 'POST', path, body, items: 'value', map: { id: 'id' } } })
    expect(engineDeclarationSchema.safeParse(decl(search('/q', { requests: [{ url: '/users/{id}' }] }))).success).toBe(true)
    expect(engineDeclarationSchema.safeParse(decl(search('{target}', {}))).success).toBe(false)
    expect(engineDeclarationSchema.safeParse(decl(search('/q', { requests: [{ url: '{target}' }] }))).success).toBe(false)
    expect(engineDeclarationSchema.safeParse(decl({ enrich: { path: '{u}', fields: ['a'] } })).success).toBe(false)
    expect(engineDeclarationSchema.safeParse(decl({ enrich: { path: '/u/{id}', fields: ['a'], batch: { path: '{b}' } } })).success).toBe(false)
    expect(engineDeclarationSchema.safeParse(decl({ media: { derived: [{ field: 'p', path: '{p}' }] } })).success).toBe(false)
    expect(engineDeclarationSchema.safeParse(decl({ enrich: { path: '/u/{id}', fields: ['a'] } })).success).toBe(true)
  })
})

describe('under a base path', () => {
  it('is at or under it, at a segment boundary', () => {
    for (const ok of ['/base', '/base/', '/base/x']) {
      expect(isUnderBasePath(ok, '/base'), ok).toBe(true)
      expect(isUnderBasePath(ok, '/base/'), ok).toBe(true)
    }
    for (const no of ['/', '/other', '/baseevil/x']) expect(isUnderBasePath(no, '/base'), no).toBe(false)
  })
  it.each(['a%2fb', 'a%5Cb', 'x%252Fy', 'a..b', '..a', 'a%2f..b', '100%25', '100%', 'a%zz', 'items;v=1/a%20b', 'host,guid,guid', 'caf%C3%A9', '%E7'])('%s is an id or a name: under it', (path) => {
    for (const base of ['/base', '/']) expect(isUnderBasePath(`${base === '/' ? '' : base}/${path}`, base)).toBe(true)
  })
  it.each([
    '..%2fx', '..%2Fx', '..%5cx', '%2e%2e%2fx', '..%252fx', '%252e%252e%255cx', '..%25%32%66x', 'a%2f..%2f..%2fx', 'a%2f..', '.%2fx',
    '..;/x', '..;a=b/x', '..%3b/x', '..%253b/x', '..%20/x', '..%09/x', '..%00/x', '%20../x', '..%20;a/x',
  ])('%s holds a dot segment for a server that decodes it: not under it', (path) => {
    for (const base of ['/base', '/']) expect(isUnderBasePath(`${base === '/' ? '' : base}/${path}`, base)).toBe(false)
  })
  it('decodes a few times only, and refuses what is still encoded then', () => {
    const started = Date.now()
    expect(isUnderBasePath(`/base/a%${'25'.repeat(200_000)}2fx`, '/base')).toBe(false)
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})

describe('css values at the stylesheet sink', () => {
  it('keeps colours, lengths, shadows and font stacks', () => {
    for (const ok of ['#14532D', 'rgb(1, 2, 3)', 'hsl(120 40% 30%)', '8px', '1.5rem', '0 1px 2px rgba(0,0,0,.1)', 'var(--pw-color-text)', '"Plus Jakarta Sans", sans-serif', 'Manrope, system-ui']) expect(isSafeCssValue(ok), ok).toBe(true)
  })
  it('refuses what can end a declaration or a rule, or load something', () => {
    for (const bad of ['red;}body{display:none}x{', '}@import url(//e/x.css)', 'url(https://e/x)', 'expression(alert(1))', 'a/*b', 'a\\b', "'x'", '"x;y"', 'a<b', 'x\ny', 'red @x']) expect(isSafeCssValue(bad), bad).toBe(false)
    expect(isSafeCssValue(5)).toBe(false)
  })
  it('names a custom property plainly', () => {
    expect(isSafeCssVarName('--pw-color-primary')).toBe(true)
    for (const bad of ['color', '--a;b', '--a b', '--a}']) expect(isSafeCssVarName(bad), bad).toBe(false)
  })
})
