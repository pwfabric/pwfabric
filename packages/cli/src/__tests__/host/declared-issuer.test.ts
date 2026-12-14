import { afterEach, describe, expect, it } from 'vitest'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { IssuerKeys, verifyIssuerToken } from '../../host/issuer-jwt.js'
import { authAddresses } from '../../host/local-host.js'
import type { AuthDeclaration } from '../../host/definitions.js'
import { serve, type Served } from './serve.js'

const ISSUER = 'https://login.example.com/tenant/v2.0'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig' }

const keys = (): IssuerKeys =>
  new IssuerKeys(async (url) => ({
    ok: true,
    json: async () => (url.endsWith('openid-configuration') ? { jwks_uri: 'https://login.example.com/keys' } : { keys: [jwk] }),
  }))

const enc = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url')
function jwt(claims: Record<string, unknown>, kid = 'k1', key = privateKey): string {
  const head = enc({ alg: 'RS256', kid, typ: 'JWT' })
  const body = enc(claims)
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`
}
const now = Math.floor(Date.now() / 1000)
const GOOD = { iss: ISSUER, aud: 'api://client-1', exp: now + 600, sub: 'u-1', email: 'p@example.com', email_verified: true, name: 'P', scp: 'access_as_user' }
const CHECK = { issuer: ISSUER, clientId: 'client-1', audience: 'api://client-1' }

describe('issuer key discovery', () => {
  const via = (jwksUri: string, calls: string[] = []): IssuerKeys =>
    new IssuerKeys(async (url) => {
      calls.push(url)
      return { ok: true, json: async () => (url.endsWith('openid-configuration') ? { jwks_uri: jwksUri } : { keys: [jwk] }) }
    })
  it('fetches no keys from another origin, a plain-http address, or an internal one', async () => {
    for (const bad of ['https://evil.example/keys', 'http://login.example.com/keys', 'http://169.254.169.254/latest']) {
      const calls: string[] = []
      expect(await verifyIssuerToken(jwt(GOOD), CHECK, via(bad, calls))).toBeUndefined()
      expect(calls.some((u) => u === bad), bad).toBe(false)
    }
  })
  it('refuses an issuer that is plain http off loopback, sending no request', async () => {
    const calls: string[] = []
    const k = via('http://corp.internal/keys', calls)
    expect(await verifyIssuerToken(jwt({ ...GOOD, iss: 'http://corp.internal' }), { ...CHECK, issuer: 'http://corp.internal' }, k)).toBeUndefined()
    expect(calls).toEqual([])
  })
})

describe('a jwksUri the declaration names', () => {
  // Google: issuer https://accounts.google.com, keys at https://www.googleapis.com/oauth2/v3/certs
  const GOOGLE = { issuer: 'https://accounts.google.com', clientId: 'client-1', audience: 'api://client-1' }
  const KEYS = 'https://www.googleapis.com/oauth2/v3/certs'
  const record = (calls: string[]): IssuerKeys =>
    new IssuerKeys(async (url) => {
      calls.push(url)
      return { ok: true, json: async () => (url.endsWith('openid-configuration') ? { jwks_uri: KEYS } : { keys: [jwk] }) }
    })
  it('keeps the strict default: a discovery document that points to another origin is refused', async () => {
    const calls: string[] = []
    expect(await verifyIssuerToken(jwt({ ...GOOD, iss: GOOGLE.issuer }), GOOGLE, record(calls))).toBeUndefined()
    expect(calls).not.toContain(KEYS)
  })
  it('accepts the keys of another origin when the declaration names them, without asking the discovery document', async () => {
    const calls: string[] = []
    const v = await verifyIssuerToken(jwt({ ...GOOD, iss: GOOGLE.issuer }), { ...GOOGLE, jwksUri: KEYS }, record(calls))
    expect(v?.principal.id).toBe('u-1')
    expect(calls).toEqual([KEYS])
  })
  it('still refuses a declared jwksUri that is plain http off loopback or internal, fetching nothing', async () => {
    for (const bad of ['http://www.googleapis.com/oauth2/v3/certs', 'http://169.254.169.254/latest', 'ftp://x/keys']) {
      const calls: string[] = []
      expect(await verifyIssuerToken(jwt({ ...GOOD, iss: GOOGLE.issuer }), { ...GOOGLE, jwksUri: bad }, record(calls)), bad).toBeUndefined()
      expect(calls, bad).toEqual([])
    }
  })
  it('does not widen what it believes: a token signed by another key, or for another issuer, is still refused', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const check = { ...GOOGLE, jwksUri: KEYS }
    expect(await verifyIssuerToken(jwt({ ...GOOD, iss: GOOGLE.issuer }, 'k1', other.privateKey), check, record([]))).toBeUndefined()
    expect(await verifyIssuerToken(jwt({ ...GOOD, iss: 'https://evil.example' }), check, record([]))).toBeUndefined()
  })
  it('refuses a redirect on the declared key request', async () => {
    const hits: string[] = []
    const server = createServer((req, res) => {
      hits.push(req.url ?? '')
      if (req.url === '/keys') return void res.writeHead(302, { location: '/real-keys' }).end()
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }))
    })
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const check = { issuer: base, clientId: 'client-1', audience: 'api://client-1', jwksUri: `${base}/keys` }
      expect(await verifyIssuerToken(jwt({ ...GOOD, iss: base }), check, new IssuerKeys())).toBeUndefined()
      expect(hits).not.toContain('/real-keys')
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()))
    }
  })
})

describe('issuer key discovery with the default fetcher', () => {
  async function issuerAt(redirect: 'discovery' | 'keys'): Promise<{ url: string; hits: string[]; close: () => Promise<void> }> {
    const hits: string[] = []
    const server = createServer((req, res) => {
      hits.push(req.url ?? '')
      const json = (o: unknown): void => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o))
      if (req.url === '/.well-known/openid-configuration') {
        if (redirect === 'discovery') return void res.writeHead(302, { location: '/elsewhere' }).end()
        return json({ jwks_uri: `http://127.0.0.1:${(server.address() as AddressInfo).port}/keys` })
      }
      if (req.url === '/keys') return redirect === 'keys' ? void res.writeHead(302, { location: '/real-keys' }).end() : json({ keys: [jwk] })
      if (req.url === '/real-keys' || req.url === '/elsewhere') return json({ keys: [jwk] })
      res.writeHead(404).end()
    })
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    return { url, hits, close: () => new Promise<void>((ok) => server.close(() => ok())) }
  }
  it.each([['discovery'], ['keys']] as const)('refuses a redirect on the %s request', async (where) => {
    const s = await issuerAt(where)
    try {
      const claims = { ...GOOD, iss: s.url }
      expect(await verifyIssuerToken(jwt(claims), { ...CHECK, issuer: s.url }, new IssuerKeys())).toBeUndefined()
      expect(s.hits).not.toContain('/real-keys')
      expect(s.hits).not.toContain('/elsewhere')
    } finally {
      await s.close()
    }
  })
  it('reads the keys when nothing redirects', async () => {
    const s = await issuerAt('none' as never)
    try {
      expect(await verifyIssuerToken(jwt({ ...GOOD, iss: s.url }), { ...CHECK, issuer: s.url }, new IssuerKeys())).toBeDefined()
    } finally {
      await s.close()
    }
  })
})

describe('verifyIssuerToken', () => {
  it('admits a signed access token of the declared issuer and audience', async () => {
    const v = await verifyIssuerToken(jwt(GOOD), CHECK, keys())
    expect(v?.principal).toEqual({ id: 'u-1', email: 'p@example.com', displayName: 'P' })
  })
  it('accepts the audience written without its URI scheme', async () => {
    expect(await verifyIssuerToken(jwt({ ...GOOD, aud: 'client-1' }), CHECK, keys())).toBeDefined()
  })
  it('refuses a wrong issuer, audience, expiry, signature, or an ID token', async () => {
    expect(await verifyIssuerToken(jwt({ ...GOOD, iss: 'https://evil' }), CHECK, keys())).toBeUndefined()
    expect(await verifyIssuerToken(jwt({ ...GOOD, aud: 'other' }), CHECK, keys())).toBeUndefined()
    expect(await verifyIssuerToken(jwt({ ...GOOD, exp: now - 1 }), CHECK, keys())).toBeUndefined()
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    expect(await verifyIssuerToken(jwt(GOOD, 'k1', other), CHECK, keys())).toBeUndefined()
    expect(await verifyIssuerToken(jwt(GOOD, 'unknown'), CHECK, keys())).toBeUndefined()
    const { scp: _s, ...idLike } = GOOD
    expect(await verifyIssuerToken(jwt({ ...idLike, aud: 'client-1', nonce: 'n' }), CHECK, keys())).toBeUndefined()
    expect(await verifyIssuerToken('a.b', CHECK, keys())).toBeUndefined()
  })
})

describe('authAddresses with the declared issuer', () => {
  const auth: AuthDeclaration = {
    required: false,
    topology: 'external',
    methods: [],
    registration: 'open',
    issuer: { issuer: ISSUER, clientId: 'client-1', scopes: ['openid', 'Records.Read'] },
    access: { roles: [], rules: [] },
  } as AuthDeclaration
  it('keeps the stand-in by default and names the real issuer when asked', () => {
    expect(authAddresses(auth, 'http://x/_host')?.['issuer']).toBe('http://x/_host/oidc')
    expect(authAddresses(auth, 'http://x/_host', 'declared')?.['issuer']).toBe(ISSUER)
    expect(authAddresses(auth, 'http://x/_host', 'declared')?.['scopes']).toEqual(['openid', 'Records.Read', 'offline_access'])
  })
})

let served: Served | undefined
afterEach(async () => {
  await served?.close()
  served = undefined
})

describe('the stand-in issuer echoes the nonce', () => {
  it('puts the authorize nonce into the ID token', async () => {
    served = await serve('l-issuer')
    const { createHash, randomBytes } = await import('node:crypto')
    const verifier = randomBytes(32).toString('hex')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const redirectUri = `${served.origin}/`
    const clientId = 'client-1'
    const authorize = await fetch(
      `${served.base}/oidc/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${challenge}&code_challenge_method=S256&state=s&nonce=n-42&scope=openid`,
      { redirect: 'manual' }
    )
    const location = authorize.headers.get('location')
    expect(location).toBeTruthy()
    const code = new URL(location!).searchParams.get('code')!
    const token = await fetch(`${served.base}/oidc/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }),
    })
    const body = (await token.json()) as { id_token: string }
    const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1]!, 'base64url').toString()) as { nonce?: string }
    expect(claims.nonce).toBe('n-42')
  })
})

describe('verifiedEmail', () => {
  it('trusts email only when verified, or a claim the declaration names', async () => {
    const { verifiedEmail } = await import('../../host/issuer-jwt.js')
    expect(verifiedEmail({ email: 'a@x.test', email_verified: true })).toBe('a@x.test')
    expect(verifiedEmail({ email: 'a@x.test' })).toBe('')
    expect(verifiedEmail({ email: 'a@x.test', email_verified: false, login_name: 'b@x.test' })).toBe('')
    // a claim the declaration names counts as written; one it does not name never does
    expect(verifiedEmail({ login_name: 'b@x.test' }, 'login_name')).toBe('b@x.test')
    expect(verifiedEmail({ login_name: 'b@x.test' })).toBe('')
    expect(verifiedEmail({ email: 'a@x.test' }, 'email')).toBe('')
  })
})

describe('issuer principal never equals the dev user', () => {
  it('refuses a token whose subject is the local dev user id', async () => {
    expect(await verifyIssuerToken(jwt({ ...GOOD, sub: 'dev-user' }), CHECK, keys())).toBeUndefined()
  })
  it('leaves the e-mail empty without a verified claim', async () => {
    const { email_verified: _v, ...unverified } = GOOD
    expect((await verifyIssuerToken(jwt(unverified), CHECK, keys()))?.principal.email).toBe('')
  })
  it('reads the id and e-mail from the claims the declaration names', async () => {
    const token = jwt({ ...GOOD, sub: 'pairwise', oid: 'u-9', email_verified: undefined, login_name: 'q@example.com' })
    const v = await verifyIssuerToken(token, { ...CHECK, subjectClaim: 'oid', emailClaim: 'login_name' }, keys())
    expect(v?.principal).toEqual({ id: 'u-9', email: 'q@example.com', displayName: 'P' })
  })
})
