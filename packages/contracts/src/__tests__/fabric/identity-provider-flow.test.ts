import { describe, it, expect } from 'vitest'
import { IdentityProviderSchema } from '../../fabric/identity-provider.schema.js'
import type { IdentityProvider } from '../../fabric/identity-provider.js'
import {
  ProviderSignInError,
  buildAuthorizeUrl,
  callbackFailure,
  codeChallengeOf,
  completeProviderSignIn,
  newCodeVerifier,
  parseBody,
  parseTokenResponse,
  pickEmail,
  providerEndpoints,
  readProviderPath,
  scopeParameter,
  type ProviderFetch,
} from '../../fabric/identity-provider-flow.js'

const make = (p: Record<string, unknown>): IdentityProvider => IdentityProviderSchema.parse(p) as IdentityProvider

const oidc = make({ id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c-1', issuer: 'https://id.example', scopes: ['openid', 'email'] })
const oauth2 = make({
  id: 'beta',
  label: 'Beta',
  kind: 'oauth2',
  clientId: 'c-2',
  clientType: 'confidential',
  authorizeUrl: 'https://id.example/authorize',
  tokenUrl: 'https://id.example/token',
  userinfoUrl: 'https://id.example/me',
  scopes: ['read:user', 'user:email'],
  scopeSeparator: ',',
  pkce: false,
  authorizeParams: { allow_signup: 'false' },
  profile: { subject: 'data.id', email: 'data.mail', name: 'data.login' },
  emailLookup: { url: 'https://id.example/me/emails' },
})

interface Call { url: string; method: string; headers: Record<string, string>; body?: string }
function fake(routes: Record<string, { status?: number; type?: string; body: string }>): { fetch: ProviderFetch; calls: Call[] } {
  const calls: Call[] = []
  const fetch: ProviderFetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET', headers: init?.headers ?? {}, ...(init?.body ? { body: init.body } : {}) })
    const r = routes[url]
    if (!r) return { status: 404, ok: false, headers: { get: () => null }, text: async () => '' }
    const status = r.status ?? 200
    return { status, ok: status < 300, headers: { get: (n) => (n.toLowerCase() === 'content-type' ? (r.type ?? 'application/json') : null) }, text: async () => r.body }
  }
  return { fetch, calls }
}

describe('readProviderPath', () => {
  it('reads dotted and indexed paths, and answers undefined where they lead nowhere', () => {
    const v = { data: { id: 7, emails: [{ value: 'a@x.example' }] } }
    expect(readProviderPath(v, 'data.id')).toBe(7)
    expect(readProviderPath(v, 'data.emails[0].value')).toBe('a@x.example')
    expect(readProviderPath([{ a: 1 }], '[0].a')).toBe(1)
    expect(readProviderPath(v, 'data.nope.deeper')).toBeUndefined()
    expect(readProviderPath(v, 'data[0]')).toBeUndefined()
    expect(readProviderPath(v, 'data.emails.value')).toBeUndefined()
    expect(readProviderPath(v, '')).toBe(v)
  })
})

describe('PKCE', () => {
  it('derives the RFC 7636 appendix B challenge', async () => {
    expect(await codeChallengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
  it('makes a 43-character url-safe verifier, different each time', () => {
    const a = newCodeVerifier()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(newCodeVerifier()).not.toBe(a)
  })
})

describe('buildAuthorizeUrl', () => {
  it('sends response_type, client_id, redirect_uri, state, scope and the S256 challenge', () => {
    const u = new URL(buildAuthorizeUrl(oidc, 'https://id.example/authorize', { redirectUri: 'https://app.example/cb', state: 's1', codeChallenge: 'ch' }))
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: 'code', client_id: 'c-1', redirect_uri: 'https://app.example/cb', state: 's1', scope: 'openid email', code_challenge: 'ch', code_challenge_method: 'S256',
    })
  })
  it('joins scopes with the declared comma, adds declared extras, and sends no challenge when PKCE is off', () => {
    expect(scopeParameter(oauth2)).toBe('read:user,user:email')
    const u = new URL(buildAuthorizeUrl(oauth2, 'https://id.example/authorize', { redirectUri: 'https://app.example/cb', state: 's2', codeChallenge: 'ch' }))
    expect(u.searchParams.get('scope')).toBe('read:user,user:email')
    expect(u.searchParams.get('allow_signup')).toBe('false')
    expect(u.searchParams.has('code_challenge')).toBe(false)
  })
  it('omits scope when none is declared, and keeps a query the address already has', () => {
    const none = make({ id: 'g', label: 'G', kind: 'oidc', clientId: 'c', issuer: 'https://id.example' })
    const u = new URL(buildAuthorizeUrl(none, 'https://id.example/authorize?tenant=t1', { redirectUri: 'https://a.example/cb', state: 's' }))
    expect(u.searchParams.has('scope')).toBe(false)
    expect(u.searchParams.get('tenant')).toBe('t1')
  })
})

describe('callbackFailure — what the provider sent back', () => {
  const of = (q: string): ProviderSignInError | null => callbackFailure(new URLSearchParams(q))
  it('is null when a code came', () => expect(of('code=abc&state=s')).toBeNull())
  it('names a declined consent access_denied', () => {
    expect(of('error=access_denied&error_description=The+user+said+no')).toMatchObject({ code: 'access_denied', message: 'The user said no' })
  })
  it('maps request faults, other errors, and a bare callback', () => {
    expect(of('error=invalid_scope')?.code).toBe('invalid_request')
    expect(of('error=temporarily_unavailable')?.code).toBe('provider_error')
    expect(of('state=s')?.code).toBe('invalid_request')
  })
})

describe('token responses', () => {
  it('parses a JSON body', () => {
    expect(parseTokenResponse(200, '{"access_token":"t","token_type":"bearer","refresh_token":"r","expires_in":3600,"scope":"a b","id_token":"x.y.z"}', 'application/json; charset=utf-8')).toEqual({
      accessToken: 't', tokenType: 'bearer', refreshToken: 'r', expiresIn: 3600, scope: 'a b', idToken: 'x.y.z',
    })
  })
  it('parses a form-encoded body', () => {
    expect(parseTokenResponse(200, 'access_token=t&scope=read%3Auser%2Cuser%3Aemail&token_type=bearer', 'application/x-www-form-urlencoded')).toEqual({
      accessToken: 't', tokenType: 'bearer', scope: 'read:user,user:email',
    })
    expect(parseBody('a=1&b=2', null)).toEqual({ a: '1', b: '2' })
  })
  it('a 200 carrying an error is an error, in either encoding', () => {
    expect(() => parseTokenResponse(200, '{"error":"bad_verification_code","error_description":"expired"}', 'application/json')).toThrow(/bad_verification_code/)
    expect(() => parseTokenResponse(200, 'error=access_denied', 'application/x-www-form-urlencoded')).toThrow(expect.objectContaining({ code: 'access_denied' }))
    expect(() => parseTokenResponse(400, '{"error":"invalid_grant"}', 'application/json')).toThrow(expect.objectContaining({ code: 'expired' }))
  })
  it('refuses a body with no access token and a bare failure status', () => {
    expect(() => parseTokenResponse(200, '{}', 'application/json')).toThrow(/no access_token/)
    expect(() => parseTokenResponse(500, 'oops', 'text/plain')).toThrow(/500/)
  })
  it('defaults the type to Bearer', () => {
    expect(parseTokenResponse(200, '{"access_token":"t"}', 'application/json').tokenType).toBe('Bearer')
  })
})

describe('pickEmail', () => {
  const lookup = { address: 'email', primary: 'primary', verified: 'verified' }
  it('takes the primary verified entry, else the first verified one, never an unverified one', () => {
    expect(pickEmail([{ email: 'a@x.example', verified: true }, { email: 'b@x.example', primary: true, verified: true }], lookup)).toBe('b@x.example')
    expect(pickEmail([{ email: 'a@x.example', primary: true, verified: false }, { email: 'c@x.example', verified: 'true' }], lookup)).toBe('c@x.example')
    expect(pickEmail([{ email: 'a@x.example', primary: true, verified: false }], lookup)).toBeUndefined()
    expect(pickEmail('nope', lookup)).toBeUndefined()
  })
})

describe('completeProviderSignIn — oidc', () => {
  const routes = {
    'https://id.example/.well-known/openid-configuration': { body: JSON.stringify({ authorization_endpoint: 'https://id.example/a', token_endpoint: 'https://id.example/t', userinfo_endpoint: 'https://id.example/u' }) },
    'https://id.example/t': { body: '{"access_token":"tok","token_type":"Bearer","refresh_token":"ref"}' },
    'https://id.example/u': { body: '{"sub":"u-1","email":"a@x.example","email_verified":true,"name":"Ada"}' },
  }

  it('discovers the endpoints, redeems the code with PKCE and no secret, and maps the standard claims', async () => {
    const { fetch, calls } = fake(routes)
    const r = await completeProviderSignIn(oidc, { code: 'c0de', redirectUri: 'https://app.example/cb', codeVerifier: 'ver', fetch })
    expect(r.profile).toEqual({ subject: 'u-1', email: 'a@x.example', name: 'Ada' })
    expect(r.tokens.refreshToken).toBe('ref')
    const token = calls.find((c) => c.url === 'https://id.example/t')!
    const form = new URLSearchParams(token.body)
    expect(Object.fromEntries(form)).toEqual({ grant_type: 'authorization_code', code: 'c0de', redirect_uri: 'https://app.example/cb', code_verifier: 'ver', client_id: 'c-1' })
    expect(token.headers.accept).toBe('application/json')
    expect(token.headers.authorization).toBeUndefined()
    expect(calls.find((c) => c.url === 'https://id.example/u')!.headers.authorization).toBe('Bearer tok')
  })

  it('maps other claim names', async () => {
    const mapped = make({ ...oidc, profile: { subject: 'uid', email: 'mail', name: 'display' } })
    const { fetch } = fake({ ...routes, 'https://id.example/u': { body: '{"uid":"u-9","mail":"m@x.example","email_verified":true,"display":"Mo"}' } })
    expect((await completeProviderSignIn(mapped, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch })).profile).toEqual({ subject: 'u-9', email: 'm@x.example', name: 'Mo' })
  })

  it('reads the id token when the provider has no userinfo endpoint', async () => {
    const claims = Buffer.from(JSON.stringify({ sub: 'u-2', email: 'i@x.example', email_verified: true, name: 'Ida' })).toString('base64url')
    const { fetch } = fake({
      'https://id.example/.well-known/openid-configuration': { body: JSON.stringify({ authorization_endpoint: 'https://id.example/a', token_endpoint: 'https://id.example/t' }) },
      'https://id.example/t': { body: JSON.stringify({ access_token: 'tok', id_token: `h.${claims}.s` }) },
    })
    expect((await completeProviderSignIn(oidc, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch })).profile.subject).toBe('u-2')
  })

  it('does not believe an unverified e-mail', async () => {
    const { fetch } = fake({ ...routes, 'https://id.example/u': { body: '{"sub":"u-1","email":"a@x.example","email_verified":false}' } })
    await expect(completeProviderSignIn(oidc, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch })).rejects.toMatchObject({ code: 'email_missing' })
  })

  it('does not believe an e-mail the provider does not vouch for, unless the declaration trusts it', async () => {
    const bare = fake({ ...routes, 'https://id.example/u': { body: '{"sub":"u-1","email":"a@x.example"}' } })
    await expect(completeProviderSignIn(oidc, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch: bare.fetch })).rejects.toMatchObject({ code: 'email_missing' })
    const trusting = make({ ...oidc, trustEmail: true })
    const ok = await completeProviderSignIn(trusting, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch: bare.fetch })
    expect(ok.profile.email).toBe('a@x.example')
  })

  it.each([
    ['nested', 'data.mail', '{"sub":"u","data":{"mail":"n@x.example"}', 'n@x.example'],
    ['array', 'emails[0].value', '{"sub":"u","emails":[{"value":"a@x.example"}]', 'a@x.example'],
  ])('a %s e-mail path follows the same verification rule', async (_k, path, base, address) => {
    const p = (extra: Record<string, unknown>) => make({ ...oidc, profile: { subject: 'sub', email: path, name: 'name' }, ...extra })
    const run = (provider: IdentityProvider, claim: string) =>
      completeProviderSignIn(provider, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch: fake({ ...routes, 'https://id.example/u': { body: `${base}${claim}}` } }).fetch })
    await expect(run(p({}), ',"email_verified":false')).rejects.toMatchObject({ code: 'email_missing' })
    await expect(run(p({}), '')).rejects.toMatchObject({ code: 'email_missing' })
    expect((await run(p({ trustEmail: true }), '')).profile.email).toBe(address)
    expect((await run(p({}), ',"email_verified":true')).profile.email).toBe(address)
    await expect(run(p({ trustEmail: true }), ',"email_verified":false')).rejects.toMatchObject({ code: 'email_missing' })
  })

  it('stated endpoints win over discovery (no discovery request)', async () => {
    const stated = make({ ...oidc, authorizeUrl: 'https://gw.example/a', tokenUrl: 'https://gw.example/t', userinfoUrl: 'https://gw.example/u' })
    const { fetch, calls } = fake({ 'https://gw.example/t': { body: '{"access_token":"x"}' }, 'https://gw.example/u': { body: '{"sub":"s","email":"e@x.example","email_verified":true}' } })
    await completeProviderSignIn(stated, { code: 'c', redirectUri: 'https://a.example/cb', codeVerifier: 'v', fetch })
    expect(calls.some((c) => c.url.includes('well-known'))).toBe(false)
    expect((await providerEndpoints(stated, fetch)).authorizeUrl).toBe('https://gw.example/a')
  })

  it('reports an unreachable discovery document and one with no endpoints', async () => {
    await expect(providerEndpoints(oidc, fake({}).fetch)).rejects.toMatchObject({ code: 'provider_error' })
    const empty = fake({ 'https://id.example/.well-known/openid-configuration': { body: '{}' } })
    await expect(providerEndpoints(oidc, empty.fetch)).rejects.toMatchObject({ code: 'provider_error' })
  })
})

describe('completeProviderSignIn — oauth2', () => {
  const routes = {
    'https://id.example/token': { type: 'application/x-www-form-urlencoded', body: 'access_token=gho_1&token_type=bearer&scope=read%3Auser%2Cuser%3Aemail' },
    'https://id.example/me': { body: '{"data":{"id":42,"login":"ada","mail":null}}' },
    'https://id.example/me/emails': { body: '[{"email":"old@x.example","primary":false,"verified":true},{"email":"main@x.example","primary":true,"verified":true},{"email":"x@x.example","primary":false,"verified":false}]' },
  }

  it('exchanges with the host-held secret in the body, maps by path, and fetches the e-mail from the list', async () => {
    const { fetch, calls } = fake(routes)
    const r = await completeProviderSignIn(oauth2, { code: 'c0de', redirectUri: 'https://app.example/cb', clientSecret: 'S3CRET', fetch })
    expect(r.profile).toEqual({ subject: '42', email: 'main@x.example', name: 'ada' })
    const form = new URLSearchParams(calls[0]!.body)
    expect(form.get('client_secret')).toBe('S3CRET')
    expect(form.has('code_verifier')).toBe(false)
    expect(calls.find((c) => c.url.endsWith('/me/emails'))!.headers.authorization).toBe('Bearer gho_1')
    expect(r.tokens.refreshToken).toBeUndefined()
  })

  it('sends the secret as HTTP Basic when the provider wants client_secret_basic', async () => {
    const basic = make({ ...oauth2, clientAuth: 'basic' })
    const { fetch, calls } = fake(routes)
    await completeProviderSignIn(basic, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 'S3CRET', fetch })
    expect(calls[0]!.headers.authorization).toBe(`Basic ${btoa('c-2:S3CRET')}`)
    expect(new URLSearchParams(calls[0]!.body).has('client_secret')).toBe(false)
  })

  it('refuses a confidential client the host holds no secret for, and PKCE without its verifier', async () => {
    const { fetch } = fake(routes)
    await expect(completeProviderSignIn(oauth2, { code: 'c', redirectUri: 'https://a.example/cb', fetch })).rejects.toMatchObject({ code: 'server_error' })
    const withPkce = make({ ...oauth2, pkce: true })
    await expect(completeProviderSignIn(withPkce, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })).rejects.toMatchObject({ code: 'server_error' })
  })

  it('a confidential client may use PKCE as well', async () => {
    const both = make({ ...oauth2, pkce: true })
    const { fetch, calls } = fake(routes)
    await completeProviderSignIn(both, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', codeVerifier: 'v', fetch })
    const form = new URLSearchParams(calls[0]!.body)
    expect(form.get('code_verifier')).toBe('v')
    expect(form.get('client_secret')).toBe('s')
  })

  it('fails with email_missing when the profile and the list give no verified address', async () => {
    const { fetch } = fake({ ...routes, 'https://id.example/me/emails': { body: '[{"email":"x@x.example","primary":true,"verified":false}]' } })
    await expect(completeProviderSignIn(oauth2, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })).rejects.toMatchObject({ code: 'email_missing' })
  })

  it('fails with email_missing when there is no lookup either', async () => {
    const noLookup = make({ ...oauth2, emailLookup: undefined })
    const { fetch } = fake(routes)
    await expect(completeProviderSignIn(noLookup, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })).rejects.toMatchObject({ code: 'email_missing' })
  })

  it('takes the e-mail from the profile when it has one (no second request), and reads a list at a path', async () => {
    const { fetch, calls } = fake({ ...routes, 'https://id.example/me': { body: '{"data":{"id":"u","mail":"p@x.example"}}' } })
    const r = await completeProviderSignIn(oauth2, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })
    expect(r.profile).toEqual({ subject: 'u', email: 'p@x.example', name: 'p@x.example' })
    expect(calls.some((c) => c.url.endsWith('/emails'))).toBe(false)
    const nested = make({ ...oauth2, emailLookup: { url: 'https://id.example/me/emails', list: 'result.items', address: 'addr', primary: 'main', verified: 'ok' } })
    const n = fake({ ...routes, 'https://id.example/me/emails': { body: '{"result":{"items":[{"addr":"n@x.example","main":true,"ok":true}]}}' } })
    expect((await completeProviderSignIn(nested, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch: n.fetch })).profile.email).toBe('n@x.example')
  })

  it('reports a refused token request, a failing userinfo, a profile with no subject', async () => {
    const args = { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's' }
    const denied = fake({ ...routes, 'https://id.example/token': { body: 'error=bad_verification_code', type: 'application/x-www-form-urlencoded' } })
    await expect(completeProviderSignIn(oauth2, { ...args, fetch: denied.fetch })).rejects.toMatchObject({ code: 'provider_error' })
    const noInfo = fake({ ...routes, 'https://id.example/me': { status: 401, body: '{}' } })
    await expect(completeProviderSignIn(oauth2, { ...args, fetch: noInfo.fetch })).rejects.toMatchObject({ code: 'provider_error' })
    const noSub = fake({ ...routes, 'https://id.example/me': { body: '{"data":{}}' } })
    await expect(completeProviderSignIn(oauth2, { ...args, fetch: noSub.fetch })).rejects.toMatchObject({ code: 'provider_error' })
    const noList = fake({ ...routes, 'https://id.example/me/emails': { status: 500, body: '' } })
    await expect(completeProviderSignIn(oauth2, { ...args, fetch: noList.fetch })).rejects.toMatchObject({ code: 'provider_error' })
  })

  it('keeps the refresh token when issued and asked for', async () => {
    const keep = make({ ...oauth2, refresh: true })
    const { fetch } = fake({ ...routes, 'https://id.example/token': { body: '{"access_token":"t","refresh_token":"r"}' } })
    expect((await completeProviderSignIn(keep, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })).tokens.refreshToken).toBe('r')
  })
})

describe('no token over plain http — the host side', () => {
  it('refuses to exchange a code at a plain http address', async () => {
    const plain = { ...oauth2, tokenUrl: 'http://id.example/token' } as IdentityProvider
    const { fetch, calls } = fake({})
    await expect(completeProviderSignIn(plain, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch })).rejects.toMatchObject({ code: 'server_error', message: expect.stringContaining('tokenUrl') })
    expect(calls).toEqual([])
    const lookup = { ...oauth2, emailLookup: { ...oauth2.emailLookup!, url: 'http://id.example/emails' } } as IdentityProvider
    const routes = { 'https://id.example/token': { body: '{"access_token":"t"}' }, 'https://id.example/me': { body: '{"data":{"id":"u"}}' } }
    const second = fake(routes)
    await expect(completeProviderSignIn(lookup, { code: 'c', redirectUri: 'https://a.example/cb', clientSecret: 's', fetch: second.fetch })).rejects.toMatchObject({ code: 'server_error' })
    expect(second.calls.some((c) => c.url.includes('emails'))).toBe(false)
  })

  it('allows a loopback address for development', async () => {
    const dev = { ...oauth2, authorizeUrl: 'http://localhost:9/a', tokenUrl: 'http://localhost:9/t', userinfoUrl: 'http://localhost:9/u', emailLookup: undefined } as IdentityProvider
    const { fetch } = fake({ 'http://localhost:9/t': { body: '{"access_token":"t"}' }, 'http://localhost:9/u': { body: '{"data":{"id":"u","mail":"m@x.example"}}' } })
    expect((await completeProviderSignIn(dev, { code: 'c', redirectUri: 'http://localhost:9/cb', clientSecret: 's', fetch })).profile.email).toBe('m@x.example')
  })
})
