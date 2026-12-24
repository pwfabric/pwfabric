import { afterEach, describe, expect, it } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { createLocalHost } from '../../index.js'
import { authAddresses, SESSION_COOKIE } from '../../host/local-host.js'
import { fixture, PREFIX, serve, type Served } from './serve.js'

let served: Served | undefined
afterEach(async () => {
  await served?.close()
  served = undefined
})

async function start(name: string, options: Parameters<typeof serve>[1] = {}): Promise<Served> {
  served = await serve(name, options)
  return served
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

async function signIn(base: string, email = 'dev@example.test'): Promise<string> {
  const res = await fetch(`${base}/login`, json({ email, password: 'x' }))
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: { token: string } }).data.token
}

const withSession = (token: string, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { ...(init.headers as Record<string, string> | undefined), 'x-app-session': token },
})

describe('mounting', () => {
  it('resolves false outside its prefix and handles everything under it', async () => {
    const s = await start('l-shop')
    const outside = await fetch(`${s.origin}/_hostile`)
    expect(outside.status).toBe(404)
    expect(await outside.text()).toBe('not the host')
    const root = await fetch(`${s.origin}${PREFIX}`)
    expect(root.status).toBe(404)
    expect(await root.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } })
  })

  it('normalises the prefix and refuses an empty one', async () => {
    const s = await start('l-shop', { prefix: '/dev-host/' })
    expect((await fetch(`${s.origin}/dev-host/session`)).status).toBe(200)
    expect(() => createLocalHost({ root: fixture('l-shop'), prefix: '/' })).toThrow(/prefix/)
  })

  it('answers a malformed path segment with 400', async () => {
    const s = await start('l-shop')
    const res = await fetch(`${s.base}/records/%E0%A4%A`)
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_PATH')
  })

  it('reports a broken definition file as a host error, naming the file', async () => {
    const s = await start('l-broken')
    const res = await fetch(`${s.base}/session`)
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('HOST_ERROR')
    expect(body.error.message).toMatch(/auth\.json is not valid JSON/)
  })
})

describe('envelopeEntries', () => {
  it('points the app door and the pages at the host', async () => {
    const host = createLocalHost({ root: fixture('l-shop'), prefix: '/_host' })
    const entries = host.envelopeEntries('http://127.0.0.1:4600/')
    const base = 'http://127.0.0.1:4600/_host'
    expect(entries['auth.json']).toEqual({
      provider: 'password',
      loginUrl: `${base}/login`,
      registerUrl: `${base}/register`,
      logoutUrl: `${base}/logout`,
      sessionUrl: `${base}/session`,
      providers: [{ method: 'alpha', label: 'Alpha' }],
      startUrl: `${base}/_auth/start`,
      gatewaySessionUrl: `${base}/_auth/session`,
      gatewayLogoutUrl: `${base}/_auth/logout`,
      methods: ['password', 'alpha'],
      registration: 'open',
      apiBase: base,
    })
    expect(Object.keys(entries).sort()).toEqual(['auth.json', 'surfaces/home.receipt.json', 'surfaces/orders.receipt.json'])
    const home = entries['surfaces/home.receipt.json'] as { capabilities: { config?: { dataSources?: unknown[] } }[] }
    expect(home.capabilities[0]!.config!.dataSources).toEqual([
      {
        id: 'products',
        kind: 'rest',
        method: 'GET',
        endpoint: `${base}/records/Product`,
        authProviderRef: base,
        returns: 'data',
        serverQuery: true,
        query: { sort: [{ field: 'name', direction: 'asc' }] },
        fallback: [],
        fields: { name: 'text', price: 'number' },
      },
      {
        id: 'spend',
        kind: 'rest',
        method: 'GET',
        endpoint: `${base}/records/Product/aggregate?fn=sum&field=price&filter=${encodeURIComponent(
          JSON.stringify({ field: 'price', operator: 'gt', value: 4 })
        ).replace(/%20/g, '+')}`,
        authProviderRef: base,
        returns: 'data',
        // Kept, so it binds { fn, field, value, count } and not a list (data-protocol §2.3).
        aggregate: { fn: 'sum', field: 'price', filter: { field: 'price', operator: 'gt', value: 4 } },
      },
      // Orders are `member` `read own`: only a session can be answered (session-sources.ts).
      {
        id: 'howMany',
        kind: 'rest',
        method: 'GET',
        endpoint: `${base}/records/Order/count`,
        authProviderRef: base,
        returns: 'data',
        aggregate: { fn: 'count' },
        requiresSession: true,
      },
      { id: 'remote', kind: 'entity', entityType: 'Product', connector: 'shop-api' },
      { id: 'unknown', kind: 'entity', entityType: 'Ghost' },
      { id: 'static', kind: 'static', staticData: [1, 2] },
      'not-a-source',
    ])
    // A capability without a source list is passed through.
    expect(home.capabilities[2]).toEqual({ capability: 'persistence' })
  })

  it('writes only the provider half for a provider-only door', () => {
    const entries = createLocalHost({ root: fixture('l-social'), prefix: '/h' }).envelopeEntries('http://x')
    expect(entries).toEqual({
      'auth.json': {
        provider: 'platform',
        providers: [{ method: 'alpha', label: 'Alpha' }, { method: 'beta', label: 'Beta' }],
        startUrl: 'http://x/h/_auth/start',
        gatewaySessionUrl: 'http://x/h/_auth/session',
        gatewayLogoutUrl: 'http://x/h/_auth/logout',
        methods: ['alpha', 'beta'],
        apiBase: 'http://x/h',
      },
    })
  })

  it('names the gateway addresses for a password-only door too, since the runner calls them on boot and sign-out', () => {
    const entries = createLocalHost({ root: fixture('l-members'), prefix: '/h' }).envelopeEntries('http://x')
    expect(entries['auth.json']).toMatchObject({
      provider: 'password',
      loginUrl: 'http://x/h/login',
      gatewaySessionUrl: 'http://x/h/_auth/session',
      gatewayLogoutUrl: 'http://x/h/_auth/logout',
    })
    expect(entries['auth.json']).not.toHaveProperty('startUrl')
  })

  it('points an external issuer at the stand-in, keeping client, scopes and audience', () => {
    const entries = createLocalHost({ root: fixture('l-issuer'), prefix: '/h' }).envelopeEntries('http://x')
    expect(entries['auth.json']).toEqual({
      provider: 'oauth2-pkce',
      apiBase: 'http://x/h',
      issuer: 'http://x/h/oidc',
      clientId: 'client-1',
      scopes: ['openid', 'profile', 'email', 'offline_access'],
      audience: 'api://client-1',
      doorScope: 'api://client-1/.default',
    })
    const plain = createLocalHost({ root: fixture('l-issuer-plain'), prefix: '/h' }).envelopeEntries('http://x')
    expect((plain['auth.json'] as { scopes: string[] }).scopes).toEqual(['openid', 'offline_access'])
    expect(plain['auth.json']).not.toHaveProperty('audience')
  })

  it('carries the declared resource, and with --issuer declared the declared issuer, endpoints and API base', () => {
    const external = {
      required: true,
      topology: 'external' as const,
      methods: [] as string[],
      registration: 'open' as const,
      providers: [],
      access: { roles: [], rules: [] },
      issuer: {
        issuer: 'https://id.example',
        clientId: 'spa',
        scopes: ['openid'],
        resource: 'https://api.example.com',
        apiBase: 'https://api.example.com/v1',
        tokenUrl: 'https://id.example/token',
        authorizeUrl: 'https://id.example/authorize',
      },
    } as never
    // the stand-in answers for the issuer (and the host for the base); the stated endpoints belong to the declared issuer
    expect(authAddresses(external, 'http://x/h')).toEqual({
      provider: 'oauth2-pkce',
      issuer: 'http://x/h/oidc',
      clientId: 'spa',
      scopes: ['openid', 'offline_access'],
      resource: 'https://api.example.com',
      apiBase: 'http://x/h',
    })
    expect(authAddresses(external, 'http://x/h', 'declared')).toEqual({
      provider: 'oauth2-pkce',
      issuer: 'https://id.example',
      clientId: 'spa',
      scopes: ['openid', 'offline_access'],
      authorizeUrl: 'https://id.example/authorize',
      tokenUrl: 'https://id.example/token',
      resource: 'https://api.example.com',
      apiBase: 'https://api.example.com/v1',
    })
  })

  it('writes no auth.json when the app has no way in', () => {
    expect(createLocalHost({ root: fixture('l-badseed'), prefix: '/h' }).envelopeEntries('http://x')).toEqual({})
    expect(authAddresses(undefined, 'b')).toBeUndefined()
    const base = { required: true, methods: [] as string[], access: { rules: [] } }
    expect(authAddresses({ ...base, topology: 'app' }, 'b')).toBeUndefined()
    expect(authAddresses({ ...base, topology: 'external' }, 'b')).toBeUndefined()
  })
})

describe('the app door', () => {
  it('signs the development user in and out', async () => {
    const s = await start('l-shop', { user: { id: 'u-7', name: 'Ada', email: 'ada@example.com' } })
    const anon = await fetch(`${s.base}/session`)
    expect(await anon.json()).toEqual({ data: { principal: null } })

    const login = await fetch(`${s.base}/login`, json({ email: 'Ada@Example.com', password: 'anything' }))
    expect(login.status).toBe(200)
    const door = (await login.json()) as { data: { token: string; expiresAt: string; principal: unknown } }
    expect(door.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Date.parse(door.data.expiresAt)).toBeGreaterThan(Date.now())
    expect(door.data.principal).toEqual({ id: 'u-7', email: 'ada@example.com', displayName: 'Ada', roles: ['staff'] })

    const me = await fetch(`${s.base}/session`, withSession(door.data.token))
    expect(await me.json()).toEqual({ data: { principal: door.data.principal } })
    const viaBearer = await fetch(`${s.base}/session`, { headers: { authorization: `Bearer ${door.data.token}` } })
    expect(viaBearer.status).toBe(200)

    const out = await fetch(`${s.base}/logout`, withSession(door.data.token, { method: 'POST' }))
    expect(await out.json()).toEqual({ data: { signedOut: true } })
    const again = await fetch(`${s.base}/logout`, withSession(door.data.token, { method: 'POST' }))
    expect(again.status).toBe(200)
    const stale = await fetch(`${s.base}/session`, withSession(door.data.token))
    expect(stale.status).toBe(401)
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe('SIGN_IN_REQUIRED')
  })

  it('registers with 201; the development e-mail (or none) is the development user', async () => {
    const s = await start('l-shop')
    for (const email of ['dev@example.test', undefined]) {
      const res = await fetch(`${s.base}/register`, json({ email, password: 'longenough' }))
      expect(res.status).toBe(201)
      const body = (await res.json()) as { data: { principal: unknown } }
      expect(body.data.principal).toEqual({ id: 'dev-user', email: 'dev@example.test', displayName: 'Developer', roles: ['staff'] })
    }
  })

  it('signs the development user in with only the roles it is given (pwf dev --as)', async () => {
    const plain = await start('l-shop', { roles: [] })
    const token = await signIn(plain.base)
    const session = (await (await fetch(`${plain.base}/session`, withSession(token))).json()) as { data: { principal: { roles: string[] } } }
    expect(session.data.principal.roles).toEqual([])
    // Booking: staff read it; a plain member may not.
    expect((await fetch(`${plain.base}/records/Booking`, withSession(token))).status).toBe(403)
    const staff = await start('l-shop', { roles: ['staff'] })
    expect((await fetch(`${staff.base}/records/Booking`, withSession(await signIn(staff.base)))).status).toBe(200)
  })

  it('signs any other e-mail in as a plain member', async () => {
    const s = await start('l-shop')
    const res = await fetch(`${s.base}/login`, json({ email: ' N@E.w ', password: 'x' }))
    const body = (await res.json()) as { data: { principal: unknown } }
    expect(body.data.principal).toEqual({ id: 'dev-n@e.w', email: 'n@e.w', displayName: 'n@e.w', roles: [] })
  })

  it('refuses a password sign-in the app does not declare', async () => {
    for (const name of ['l-social', 'l-issuer', 'l-badseed']) {
      const s = await serve(name)
      const res = await fetch(`${s.base}/login`, json({ email: 'a', password: 'b' }))
      expect(res.status).toBe(404)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NO_PASSWORD_DOOR')
      await s.close()
    }
  })

  it('a required app takes no new accounts by default: no register door, no stranger signs in', async () => {
    // `member` is any signed-in account: if anyone could make one, every
    // member rule of a team's app would be public.
    const s = await start('l-members')
    const entries = createLocalHost({ root: fixture('l-members'), prefix: '/h' }).envelopeEntries('http://x')
    expect(entries['auth.json']).toMatchObject({ registration: 'closed' })
    expect((entries['auth.json'] as Record<string, unknown>).registerUrl).toBeUndefined()
    const reg = await fetch(`${s.base}/register`, json({ email: 'eve@example.com', password: 'x' }))
    expect([reg.status, ((await reg.json()) as { error: { code: string } }).error.code]).toEqual([403, 'REGISTRATION_CLOSED'])
    const stranger = await fetch(`${s.base}/login`, json({ email: 'eve@example.com', password: 'x' }))
    expect(stranger.status).toBe(401)
    expect((await fetch(`${s.base}/records/Task`)).status).toBe(401)
    // The account that exists still signs in.
    await signIn(s.base)
  })

  it('an invite-only app makes an account only with an invitation', async () => {
    const s = await start('l-invite')
    const bare = await fetch(`${s.base}/register`, json({ email: 'new@example.com', password: 'x' }))
    expect([bare.status, ((await bare.json()) as { error: { code: string } }).error.code]).toEqual([403, 'INVITATION_REQUIRED'])
    expect((await fetch(`${s.base}/login`, json({ email: 'new@example.com', password: 'x' }))).status).toBe(401)
    const made = await fetch(`${s.base}/register`, json({ email: 'new@example.com', password: 'x', invitation: 'tok' }))
    expect(made.status).toBe(201)
    // Invited, they are an account now — and hold no role for it.
    const again = await fetch(`${s.base}/login`, json({ email: 'new@example.com', password: 'x' }))
    expect(again.status).toBe(200)
    expect(((await again.json()) as { data: { principal: { roles: string[] } } }).data.principal.roles).toEqual([])
  })

  it('serves the sign-in screen to a visitor who has not signed in, and no other page', async () => {
    const s = await start('l-members')
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`)).status).toBe(401)
    expect((await fetch(`${s.base}/surfaces/sign-in.receipt.json`)).status).toBe(200)
  })

  it('needs a session at /session when sign-in is required', async () => {
    const s = await start('l-members')
    expect((await fetch(`${s.base}/session`)).status).toBe(401)
  })

  it('takes JSON only, up to 1 MiB', async () => {
    const s = await start('l-shop')
    const form = await fetch(`${s.base}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=a',
    })
    expect(form.status).toBe(415)
    const broken = await fetch(`${s.base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    expect(broken.status).toBe(400)
    expect(((await broken.json()) as { error: { code: string } }).error.code).toBe('INVALID_JSON')
    const array = await fetch(`${s.base}/login`, json([1]))
    expect(((await array.json()) as { error: { code: string } }).error.code).toBe('INVALID_BODY')
    const big = await fetch(`${s.base}/login`, json({ pad: 'x'.repeat(1024 * 1024) }))
    expect(big.status).toBe(413)
    const empty = await fetch(`${s.base}/login`, { method: 'POST' })
    expect(empty.status).toBe(200)
  })

  it('refuses a body that grows past 1 MiB without declaring its length', async () => {
    const s = await start('l-shop')
    const url = new URL(`${s.base}/login`)
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: url.hostname, port: url.port, path: url.pathname, method: 'POST', headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' } },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        }
      )
      req.on('error', reject)
      const chunk = 'x'.repeat(64 * 1024)
      for (let i = 0; i < 20; i++) req.write(chunk)
      req.end()
    })
    expect(status).toBe(413)
  })

  it('answers the wrong method with 405 and an unknown route with 404', async () => {
    const s = await start('l-shop')
    expect((await fetch(`${s.base}/login`)).status).toBe(405)
    expect((await fetch(`${s.base}/session`, { method: 'POST' })).status).toBe(405)
    expect((await fetch(`${s.base}/session/extra`)).status).toBe(404)
    expect((await fetch(`${s.base}/nothing`)).status).toBe(404)
  })
})

describe('provider sign-in through the gateway', () => {
  async function roundTrip(s: Served, method: string, returnTo: string): Promise<{ location: string; cookie: string | null }> {
    const startRes = await fetch(`${s.base}/_auth/start/${method}?returnTo=${encodeURIComponent(returnTo)}`, { redirect: 'manual' })
    expect(startRes.status).toBe(302)
    const callback = startRes.headers.get('location') ?? ''
    if (!callback.startsWith(`${PREFIX}/_auth/callback/`)) return { location: callback, cookie: null }
    const back = await fetch(s.origin + callback, { redirect: 'manual' })
    expect(back.status).toBe(302)
    return { location: back.headers.get('location') ?? '', cookie: back.headers.get('set-cookie') }
  }

  it('leaves an HttpOnly cookie on the way back and reads the session out of it', async () => {
    const s = await start('l-social')
    const { location, cookie } = await roundTrip(s, 'beta', '/app/#/orders')
    expect(location).toBe('/app/#/orders')
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]+; Path=${PREFIX}/_auth; HttpOnly; SameSite=Lax; Max-Age=28800$`))
    const pair = cookie!.split(';')[0]!

    const refused = await fetch(`${s.base}/_auth/session`, { headers: { cookie: pair } })
    expect(refused.status).toBe(403)
    const session = await fetch(`${s.base}/_auth/session`, { headers: { cookie: pair, 'x-pwapp-request': '1' } })
    expect(session.status).toBe(200)
    const body = (await session.json()) as { data: { signedIn: boolean; token: string; principal: { id: string } } }
    expect(body.data.signedIn).toBe(true)
    expect(body.data.principal.id).toBe('dev-user')
    expect(pair.endsWith(body.data.token)).toBe(true)

    expect((await fetch(`${s.base}/_auth/logout`, { method: 'POST', headers: { cookie: pair } })).status).toBe(403)
    const out = await fetch(`${s.base}/_auth/logout`, { method: 'POST', headers: { cookie: pair, 'x-pwapp-request': '1' } })
    expect(out.status).toBe(200)
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/)
    // Signed out again: nobody, said with a 200 (E4).
    const after = await fetch(`${s.base}/_auth/session`, { headers: { cookie: pair, 'x-pwapp-request': '1' } })
    expect([after.status, await after.json()]).toEqual([200, { data: { signedIn: false } }])
  })

  it('keeps returnTo on this origin and reports an undeclared provider', async () => {
    const s = await start('l-social')
    expect((await roundTrip(s, 'beta', '//evil.example/x')).location).toBe('/')
    expect((await roundTrip(s, 'beta', '/\\evil')).location).toBe('/')
    expect((await roundTrip(s, 'beta', 'relative')).location).toBe('/')
    expect((await roundTrip(s, 'unknown', '/p?x=1#/a')).location).toBe('/p?x=1&auth_error=method_unavailable#/a')
    const plain = await serve('l-badseed')
    expect((await roundTrip(plain, 'beta', '/')).location).toBe('/?auth_error=method_unavailable')
    await plain.close()
  })

  it('plays both declared kinds (oidc and oauth2) as buttons of the same door', async () => {
    const s = await start('l-social')
    for (const id of ['alpha', 'beta']) {
      const r = await roundTrip(s, id, '/')
      expect(r.location).toBe('/')
      expect(r.cookie).toContain(SESSION_COOKIE)
    }
  })

  it('brings a declined consent back to the app with a reason and no session', async () => {
    const s = await start('l-social')
    const startRes = await fetch(`${s.base}/_auth/start/beta?returnTo=${encodeURIComponent('/p#/a')}`, { redirect: 'manual' })
    const callback = startRes.headers.get('location')!
    const back = await fetch(`${s.origin}${callback}&error=access_denied&error_description=no`, { redirect: 'manual' })
    expect(back.headers.get('location')).toBe('/p?auth_error=access_denied#/a')
    expect(back.headers.get('set-cookie')).toBeNull()
    // Another refusal is a provider error; either way the transaction is spent.
    const again = await fetch(`${s.origin}${callback}`, { redirect: 'manual' })
    expect(again.headers.get('location')).toBe('/?auth_error=invalid_state')
    const second = await fetch(`${s.base}/_auth/start/alpha?returnTo=/`, { redirect: 'manual' })
    const other = await fetch(`${s.origin}${second.headers.get('location')!}&error=server_gone`, { redirect: 'manual' })
    expect(other.headers.get('location')).toBe('/?auth_error=provider_error')
  })

  it('refuses a replayed or mismatched transaction', async () => {
    const s = await start('l-social')
    const startRes = await fetch(`${s.base}/_auth/start/beta?returnTo=/`, { redirect: 'manual' })
    const callback = startRes.headers.get('location')!
    const wrong = await fetch(s.origin + callback.replace('/beta?', '/host?'), { redirect: 'manual' })
    expect(wrong.headers.get('location')).toBe('/?auth_error=invalid_state')
    // The mismatched attempt spent the transaction.
    const replay = await fetch(s.origin + callback, { redirect: 'manual' })
    expect(replay.headers.get('location')).toBe('/?auth_error=invalid_state')
  })

  it('answers only the cookie of an app session, and the right methods', async () => {
    const s = await start('l-social')
    // THE SIGNED-OUT PROBE is not an HTTP error (session-protocol §4.2): a 401 here was
    // a failed request in every signed-out visitor's console (E4).
    for (const cookie of [undefined, 'other=1; broken; pwf_dev_session=%E0%A4%A']) {
      const probe = await fetch(`${s.base}/_auth/session`, { headers: { 'x-pwapp-request': '1', ...(cookie ? { cookie } : {}) } })
      expect([probe.status, await probe.json()]).toEqual([200, { data: { signedIn: false } }])
    }
    expect((await fetch(`${s.base}/_auth/session`, { method: 'POST' })).status).toBe(405)
    expect((await fetch(`${s.base}/_auth/logout`)).status).toBe(405)
    expect((await fetch(`${s.base}/_auth/start/beta`, { method: 'POST' })).status).toBe(405)
    expect((await fetch(`${s.base}/_auth/start`)).status).toBe(404)
    expect((await fetch(`${s.base}/_auth/session/x`)).status).toBe(404)
    expect((await fetch(`${s.base}/_auth/other`)).status).toBe(404)
  })
})

describe('records', () => {
  it('lists seeded rows in file order, with filter, sort, limit and offset', async () => {
    const s = await start('l-shop')
    const all = (await (await fetch(`${s.base}/records/Product`)).json()) as {
      data: { id: string; name: string; entityType: string; createdAt: string }[]
      meta: { total: number; scope: string; timestamp: string }
    }
    // The seed's order — not newest-touched first, which reversed every list.
    expect(all.data.map((r) => r.name)).toEqual(['Tea', 'Coffee', 'Cocoa'])
    expect(all.data[0]).toMatchObject({ id: 'p1', entityType: 'Product', price: 4 })
    expect(all.data[2]!.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(all.meta).toMatchObject({ total: 3, scope: 'project' })

    const q = new URLSearchParams({
      filter: JSON.stringify({ field: 'price', operator: 'gte', value: 5 }),
      sort: 'price:desc,name',
      limit: '1',
      offset: '1',
    })
    const page = (await (await fetch(`${s.base}/records/Product?${q}`)).json()) as { data: { name: string }[]; meta: { total: number } }
    expect(page.data.map((r) => r.name)).toEqual(['Cocoa'])
    expect(page.meta.total).toBe(2)

    const clamp = (await (await fetch(`${s.base}/records/Product?limit=0&offset=-4`)).json()) as { data: unknown[] }
    expect(clamp.data).toHaveLength(1)
    const junk = (await (await fetch(`${s.base}/records/Product?limit=abc&offset=x`)).json()) as { data: unknown[] }
    expect(junk.data).toHaveLength(3)
    const bad = await fetch(`${s.base}/records/Product?filter=${encodeURIComponent('[1]')}`)
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('INVALID_QUERY')
  })

  it('creates, reads, updates and deletes', async () => {
    const s = await start('l-shop')
    const created = await fetch(`${s.base}/records/Product`, json({ name: 'Mate', price: 3, id: 'forged', createdAt: 'x' }))
    expect(created.status).toBe(201)
    const c = (await created.json()) as { id: string; data: { id: string; name: string; createdAt: string; updatedAt: string } }
    expect(c.id).toBe(c.data.id)
    expect(c.data.id).not.toBe('forged')
    expect(c.data.createdAt).not.toBe('x')

    const read = (await (await fetch(`${s.base}/records/Product/${c.id}`)).json()) as { id: string; data: { name: string } }
    expect(read).toEqual({ id: c.id, data: c.data })

    const patched = await fetch(`${s.base}/records/Product/${c.id}`, { ...json({ data: { price: 7 } }), method: 'PATCH' })
    const p = (await patched.json()) as { data: { name: string; price: number; createdAt: string } }
    expect(p.data).toMatchObject({ name: 'Mate', price: 7, createdAt: c.data.createdAt })
    // A created record comes after the seed; an update keeps it where it is.
    const list = (await (await fetch(`${s.base}/records/Product`)).json()) as { data: { id: string }[] }
    expect(list.data.map((r) => r.id)).toEqual(['p1', 'p2', list.data[2]!.id, c.id])
    await fetch(`${s.base}/records/Product/p1`, { ...json({ data: { price: 9 } }), method: 'PATCH' })
    const after = (await (await fetch(`${s.base}/records/Product`)).json()) as { data: { id: string }[] }
    expect(after.data.map((r) => r.id)).toEqual(list.data.map((r) => r.id))

    const del = await fetch(`${s.base}/records/Product/${c.id}`, { method: 'DELETE' })
    expect(await del.json()).toEqual({ data: { id: c.id, deleted: true } })
    expect((await fetch(`${s.base}/records/Product/${c.id}`)).status).toBe(404)
    expect((await fetch(`${s.base}/records/Product/${c.id}`, { method: 'DELETE' })).status).toBe(404)
  })

  it('validates required fields on create and update', async () => {
    const s = await start('l-shop')
    const missing = await fetch(`${s.base}/records/Product`, json({ price: 1 }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: { code: 'VALIDATION_FAILED', message: 'name: is required' } })
    const cleared = await fetch(`${s.base}/records/Product/p1`, { ...json({ name: '' }), method: 'PATCH' })
    expect(cleared.status).toBe(400)
  })

  it('D2: sets the server-owned fields, refuses a client value for them, an undeclared field and a wrong type', async () => {
    const s = await start('l-shop')
    const token = await signIn(s.base)
    const code = async (res: Response) => ({ status: res.status, body: (await res.json()) as { error?: { code: string; message: string } } })

    const created = await fetch(`${s.base}/records/Order`, withSession(token, json({ item: 'A40', qty: 2, finish: 'sand', gift: true })))
    expect(created.status).toBe(201)
    const order = ((await created.json()) as { data: Record<string, unknown> }).data
    expect(order).toMatchObject({ item: 'A40', qty: 2, finish: 'sand', gift: true, buyer: 'dev-user', status: 'placed' })
    expect(order['placedAt']).toBe(order['createdAt'])

    const forged = await code(await fetch(`${s.base}/records/Order`, withSession(token, json({ item: 'A40', status: 'shipped', buyer: 'eve' }))))
    expect(forged).toEqual({
      status: 400,
      body: { error: { code: 'VALIDATION_FAILED', message: 'status: is set by the server; buyer: is set by the server' } },
    })
    const undeclared = await code(await fetch(`${s.base}/records/Order`, withSession(token, json({ item: 'A40', total: 698 }))))
    expect(undeclared.body.error?.message).toBe('total: is not a field of this record')
    const typed = await code(await fetch(`${s.base}/records/Order`, withSession(token, json({ item: 'A40', qty: 'two', finish: 'red' }))))
    expect(typed.body.error?.message).toBe('qty: must be a number; finish: must be one of "graphite", "sand"')
    // Strict: the writer converts a form's strings; the host refuses them.
    const numeral = await code(await fetch(`${s.base}/records/Order`, withSession(token, json({ item: 'A40', qty: '2', gift: 'on' }))))
    expect(numeral.body.error?.message).toBe('qty: must be a number; gift: must be true or false')

    // An update may move a default field on, never the owner or the creation time.
    const moved = await fetch(`${s.base}/records/Order/${String(order['id'])}`, withSession(token, { ...json({ status: 'shipped' }), method: 'PATCH' }))
    expect(((await moved.json()) as { data: Record<string, unknown> }).data).toMatchObject({ status: 'shipped', buyer: 'dev-user' })
    const stolen = await fetch(`${s.base}/records/Order/${String(order['id'])}`, withSession(token, { ...json({ buyer: 'eve' }), method: 'PATCH' }))
    expect(stolen.status).toBe(400)
  })

  it('counts and aggregates', async () => {
    const s = await start('l-shop')
    const count = await fetch(`${s.base}/records/Product/count`)
    expect(((await count.json()) as { data: unknown }).data).toEqual({ fn: 'count', value: 3, count: 3 })
    const filter = encodeURIComponent(JSON.stringify({ field: 'price', operator: 'gt', value: 4 }))
    const sum = await fetch(`${s.base}/records/Product/aggregate?fn=sum&field=price&filter=${filter}`)
    expect(((await sum.json()) as { data: unknown }).data).toEqual({ fn: 'sum', field: 'price', value: 11, count: 2 })
    const avg = await fetch(`${s.base}/records/Product/aggregate?fn=avg&field=price`)
    expect(((await avg.json()) as { data: { value: number } }).data.value).toBe(5)
    const none = await fetch(`${s.base}/records/Product/aggregate?fn=avg&field=nothing`)
    expect(((await none.json()) as { data: { value: unknown } }).data.value).toBeNull()
    const cnt = await fetch(`${s.base}/records/Product/aggregate?fn=count&field=price`)
    expect(((await cnt.json()) as { data: { value: number } }).data.value).toBe(3)
    expect((await fetch(`${s.base}/records/Product/aggregate?fn=max&field=price`)).status).toBe(400)
    expect((await fetch(`${s.base}/records/Product/aggregate?fn=sum`)).status).toBe(400)
    expect((await fetch(`${s.base}/records/Product/count`, { method: 'POST' })).status).toBe(405)
  })

  it('refuses an undeclared type, an unknown route and a wrong method', async () => {
    const s = await start('l-shop')
    const ghost = await fetch(`${s.base}/records/Ghost`)
    expect(ghost.status).toBe(404)
    expect(((await ghost.json()) as { error: { code: string } }).error.code).toBe('UNKNOWN_ENTITY_TYPE')
    expect((await fetch(`${s.base}/records`)).status).toBe(404)
    expect((await fetch(`${s.base}/records/Product/p1/extra`)).status).toBe(404)
    expect((await fetch(`${s.base}/records/Product`, { method: 'PUT' })).status).toBe(405)
    expect((await fetch(`${s.base}/records/Product/p1`, { method: 'POST' })).status).toBe(405)
  })

  it('keeps an `own` collection per visitor', async () => {
    const s = await start('l-shop')
    // Each is granted to members only, `own`.
    for (const type of ['Order', 'Note', 'Draft']) {
      const anon = await fetch(`${s.base}/records/${type}`)
      expect(anon.status).toBe(401)
      expect(((await anon.json()) as { error: { code: string } }).error.code).toBe('SIGN_IN_REQUIRED')
    }
    const token = await signIn(s.base)
    const notes = (await (await fetch(`${s.base}/records/Note`, withSession(token))).json()) as {
      data: { id: string }[]
      meta: { scope: string }
    }
    expect(notes.data.map((n) => n.id)).toEqual(['n1'])
    expect(notes.meta.scope).toBe('owner')
    expect((await fetch(`${s.base}/records/Note/n2`, withSession(token))).status).toBe(404)
    expect((await fetch(`${s.base}/records/Note/n2`, withSession(token, { method: 'DELETE' }))).status).toBe(404)

    const note = await fetch(`${s.base}/records/Note`, withSession(token, json({ text: 'new' })))
    expect(((await note.json()) as { data: { ownerId: string } }).data.ownerId).toBe('dev-user')
    const count = await fetch(`${s.base}/records/Note/count`, withSession(token))
    expect(((await count.json()) as { data: { value: number } }).data.value).toBe(2)

    // A public read grant keeps Review readable by anyone, and only readable.
    expect((await fetch(`${s.base}/records/Review`)).status).toBe(200)
    expect((await fetch(`${s.base}/records/Review`, json({ stars: 5 }))).status).toBe(401)
  })

  it('applies the access rules by who calls (definitions, `access`)', async () => {
    const s = await start('l-shop')
    const code = async (res: Response): Promise<string | undefined> =>
      ((await res.json()) as { error?: { code: string } }).error?.code
    // Booking: public create + count, staff read and update.
    const anonCreate = await fetch(`${s.base}/records/Booking`, json({ name: 'Ada', phone: '555' }))
    expect(anonCreate.status).toBe(201)
    const id = ((await anonCreate.json()) as { data: { id: string } }).data.id
    const anonList = await fetch(`${s.base}/records/Booking`)
    expect([anonList.status, await code(anonList)]).toEqual([401, 'SIGN_IN_REQUIRED'])
    expect((await fetch(`${s.base}/records/Booking/${id}`)).status).toBe(401)
    // Counting is not showing.
    const counted = await fetch(`${s.base}/records/Booking/count`)
    expect(((await counted.json()) as { data: { value: number } }).data.value).toBe(1)
    // A count grant is the plain count only: a filter or a sum would read field values out one number at a time.
    const byPhone = encodeURIComponent(JSON.stringify({ field: 'phone', operator: 'eq', value: '555' }))
    const filtered = await fetch(`${s.base}/records/Booking/count?filter=${byPhone}`)
    expect([filtered.status, await code(filtered)]).toEqual([401, 'SIGN_IN_REQUIRED'])
    expect((await fetch(`${s.base}/records/Booking/aggregate?fn=count`)).status).toBe(401)
    expect((await fetch(`${s.base}/records/Booking/aggregate?fn=sum&field=phone`)).status).toBe(401)

    const member = await signIn(s.base, 'someone@example.com')
    const memberList = await fetch(`${s.base}/records/Booking`, withSession(member))
    expect([memberList.status, await code(memberList)]).toEqual([403, 'FORBIDDEN'])
    expect((await fetch(`${s.base}/records/Booking/count?filter=${byPhone}`, withSession(member))).status).toBe(403)
    const memberCount = await fetch(`${s.base}/records/Booking/count`, withSession(member))
    expect(((await memberCount.json()) as { data: { value: number } }).data.value).toBe(1)
    expect((await fetch(`${s.base}/records/Booking/${id}`, withSession(member, { ...json({ phone: '1' }), method: 'PATCH' }))).status).toBe(403)
    expect((await fetch(`${s.base}/records/Booking/${id}`, withSession(member, { method: 'DELETE' }))).status).toBe(403)

    // The development user carries the declared role `staff`.
    const staff = await signIn(s.base)
    const staffList = (await (await fetch(`${s.base}/records/Booking`, withSession(staff))).json()) as {
      data: { name: string }[]
      meta: { scope: string }
    }
    expect(staffList.data.map((b) => b.name)).toEqual(['Ada'])
    expect(staffList.meta.scope).toBe('project')
    expect((await fetch(`${s.base}/records/Booking/${id}`, withSession(staff, { ...json({ phone: '1' }), method: 'PATCH' }))).status).toBe(200)
    // No rule grants delete.
    expect((await fetch(`${s.base}/records/Booking/${id}`, withSession(staff, { method: 'DELETE' }))).status).toBe(403)
  })

  it('keeps one member out of another member’s `own` records', async () => {
    const s = await start('l-shop')
    const a = await signIn(s.base, 'a@example.com')
    const b = await signIn(s.base, 'b@example.com')
    const made = await fetch(`${s.base}/records/Order`, withSession(a, json({ item: 'Cake' })))
    const id = ((await made.json()) as { data: { id: string } }).data.id
    const listA = (await (await fetch(`${s.base}/records/Order`, withSession(a))).json()) as { data: { item: string }[]; meta: { scope: string } }
    expect([listA.data.map((o) => o.item), listA.meta.scope]).toEqual([['Cake'], 'owner'])
    const listB = (await (await fetch(`${s.base}/records/Order`, withSession(b))).json()) as { data: unknown[] }
    expect(listB.data).toEqual([])
    expect((await fetch(`${s.base}/records/Order/${id}`, withSession(b))).status).toBe(404)
    expect((await fetch(`${s.base}/records/Order/${id}`, withSession(b, { ...json({ qty: 9 }), method: 'PATCH' }))).status).toBe(404)
  })

  it('closes a model no rule names once the app declares any rule', async () => {
    const s = await start('l-shop')
    expect((await fetch(`${s.base}/records/Stock`)).status).toBe(401)
    expect((await fetch(`${s.base}/records/Stock/count`)).status).toBe(401)
    expect((await fetch(`${s.base}/records/Stock`, json({ sku: 'a' }))).status).toBe(401)
    // Signed in — even with every declared role — nobody was granted it.
    const staff = await signIn(s.base)
    expect((await fetch(`${s.base}/records/Stock`, withSession(staff))).status).toBe(403)
    expect((await fetch(`${s.base}/records/Stock`, withSession(staff, json({ sku: 'a' })))).status).toBe(403)
  })

  it('leaves every model open when the app declares no rule at all', async () => {
    const s = await start('l-members')
    const token = await signIn(s.base)
    const made = await fetch(`${s.base}/records/Task`, withSession(token, json({ title: 'Bread' })))
    expect(made.status).toBe(201)
    const id = ((await made.json()) as { data: { id: string } }).data.id
    expect((await fetch(`${s.base}/records/Task/${id}`, withSession(token, { method: 'DELETE' }))).status).toBe(200)
  })

  it('needs a session for every record when sign-in is required', async () => {
    const s = await start('l-members')
    expect((await fetch(`${s.base}/records/Task`)).status).toBe(401)
    expect((await fetch(`${s.base}/records/Task`, json({ title: 't' }))).status).toBe(401)
    // A stale credential is an anonymous caller.
    expect((await fetch(`${s.base}/records/Task`, withSession('nope'))).status).toBe(401)
    const token = await signIn(s.base)
    const created = await fetch(`${s.base}/records/Task`, withSession(token, json({ title: 't', points: 2 })))
    expect(created.status).toBe(201)
  })

  it('reports unusable seed files', async () => {
    const s = await start('l-badseed')
    const bad = await fetch(`${s.base}/records/Bad`)
    expect(bad.status).toBe(500)
    expect(((await bad.json()) as { error: { message: string } }).error.message).toMatch(/Bad\.jsonl:2 is not valid JSON/)
    expect(((await (await fetch(`${s.base}/records/Arr`)).json()) as { error: { message: string } }).error.message).toMatch(
      /Arr\.jsonl:1 is not a JSON object/
    )
    expect(((await (await fetch(`${s.base}/records/Obj`)).json()) as { error: { message: string } }).error.message).toMatch(
      /must be \{ "data": \[ \.\.\.records \] \}/
    )
    const ok = (await (await fetch(`${s.base}/records/Ok`)).json()) as { data: unknown[] }
    expect(ok.data).toEqual([])
  })

  it('forgets everything on reset', async () => {
    const s = await start('l-shop')
    const token = await signIn(s.base)
    await fetch(`${s.base}/records/Product`, json({ name: 'Gone' }))
    s.host.reset()
    expect((await fetch(`${s.base}/session`, withSession(token))).status).toBe(401)
    const list = (await (await fetch(`${s.base}/records/Product`)).json()) as { data: { name: string }[] }
    expect(list.data.map((r) => r.name)).not.toContain('Gone')
  })

  it('reseed() seeds the records again and keeps the session (E17)', async () => {
    const s = await start('l-shop')
    const token = await signIn(s.base)
    await fetch(`${s.base}/records/Product`, json({ name: 'Gone' }))
    s.host.reseed()
    expect((await fetch(`${s.base}/session`, withSession(token))).status).toBe(200)
    const list = (await (await fetch(`${s.base}/records/Product`)).json()) as { data: { name: string }[] }
    expect(list.data.map((r) => r.name)).not.toContain('Gone')
    expect(list.data.length).toBeGreaterThan(0)
  })
})

describe('pages', () => {
  it('serves a receipt with its entity sources pointed at the host', async () => {
    const s = await start('l-shop')
    const res = await fetch(`${s.base}/surfaces/orders.receipt.json`)
    expect(res.status).toBe(200)
    const receipt = (await res.json()) as { capabilities: { config: { dataSources?: unknown[] } }[] }
    expect(receipt.capabilities[0]!.config.dataSources).toEqual([
      {
        id: 'orders',
        kind: 'rest',
        method: 'GET',
        endpoint: `${s.base}/records/Order`,
        authProviderRef: s.base,
        returns: 'data',
        serverQuery: true,
        fields: { item: 'text', qty: 'number', finish: 'enum', gift: 'boolean', status: 'text' },
        requiresSession: true,
      },
    ])
  })

  it('refuses a page without a session when sign-in is required', async () => {
    const s = await start('l-members')
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`)).status).toBe(401)
    const token = await signIn(s.base)
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`, withSession(token))).status).toBe(200)
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200)
  })

  it('answers unknown pages and file names with 404', async () => {
    const s = await start('l-shop')
    expect((await fetch(`${s.base}/surfaces/nope.receipt.json`)).status).toBe(404)
    expect((await fetch(`${s.base}/surfaces/home.json`)).status).toBe(404)
    expect((await fetch(`${s.base}/surfaces/..%2Fdefinitions%2Fauth.receipt.json`)).status).toBe(404)
    expect((await fetch(`${s.base}/surfaces`)).status).toBe(404)
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`, { method: 'POST' })).status).toBe(405)
  })
})

describe('the issuer stand-in', () => {
  const verifier = randomBytes(32).toString('hex')
  const challenge = createHash('sha256').update(verifier).digest('base64url')

  function authorizeUrl(s: Served, overrides: Record<string, string | null> = {}): string {
    const params: Record<string, string | null> = {
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: `${s.origin}/app/`,
      scope: 'openid profile',
      state: 'st-1',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...overrides,
    }
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== null) q.set(k, v)
    return `${s.base}/oidc/authorize?${q}`
  }

  const form = (fields: Record<string, string>): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })

  async function code(s: Served): Promise<string> {
    const res = await fetch(authorizeUrl(s), { redirect: 'manual' })
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(back.searchParams.get('state')).toBe('st-1')
    return back.searchParams.get('code')!
  }

  it('publishes discovery at the declared issuer path', async () => {
    const s = await start('l-issuer')
    const doc = (await (await fetch(`${s.base}/oidc/.well-known/openid-configuration`)).json()) as Record<string, unknown>
    expect(doc).toMatchObject({
      issuer: `${s.base}/oidc`,
      authorization_endpoint: `${s.base}/oidc/authorize`,
      token_endpoint: `${s.base}/oidc/token`,
      end_session_endpoint: `${s.base}/oidc/logout`,
      code_challenge_methods_supported: ['S256'],
    })
  })

  it('runs the code exchange, refresh and door-token redemption', async () => {
    const s = await start('l-issuer')
    const c = await code(s)
    const tok = await fetch(
      `${s.base}/oidc/token`,
      form({ grant_type: 'authorization_code', code: c, redirect_uri: `${s.origin}/app/`, client_id: 'client-1', code_verifier: verifier })
    )
    expect(tok.status).toBe(200)
    const t = (await tok.json()) as Record<string, string | number>
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'openid profile' })
    const [header, payload, signature] = String(t.id_token).split('.')
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'none', typ: 'JWT' })
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toMatchObject({
      iss: `${s.base}/oidc`,
      sub: 'dev-user',
      aud: 'client-1',
      name: 'Developer',
      email: 'dev@example.test',
    })
    expect(signature).toBe('')

    // The access token is a credential of this host.
    expect((await fetch(`${s.base}/session`, { headers: { authorization: `Bearer ${t.access_token}` } })).status).toBe(200)
    // The code is single use.
    const replay = await fetch(
      `${s.base}/oidc/token`,
      form({ grant_type: 'authorization_code', code: c, redirect_uri: `${s.origin}/app/`, client_id: 'client-1', code_verifier: verifier })
    )
    expect(((await replay.json()) as { error: string }).error).toBe('invalid_grant')

    const door = await fetch(
      `${s.base}/oidc/token`,
      form({ grant_type: 'refresh_token', refresh_token: String(t.refresh_token), client_id: 'client-1', scope: 'api://client-1/.default' })
    )
    const d = (await door.json()) as Record<string, string>
    expect(d.scope).toBe('api://client-1/.default')
    expect(d).not.toHaveProperty('id_token')
    expect((await fetch(`${s.base}/surfaces/home.receipt.json`, { headers: { authorization: `Bearer ${d.access_token}` } })).status).toBe(200)

    // The rotated refresh token still carries the data scopes.
    const refreshed = await fetch(`${s.base}/oidc/token`, form({ grant_type: 'refresh_token', refresh_token: d.refresh_token!, client_id: 'client-1' }))
    const r = (await refreshed.json()) as Record<string, string>
    expect(r.scope).toBe('openid profile')
    expect(r.id_token).toBeTruthy()
    // The old refresh token rotated away.
    const old = await fetch(`${s.base}/oidc/token`, form({ grant_type: 'refresh_token', refresh_token: String(t.refresh_token), client_id: 'client-1' }))
    expect(old.status).toBe(400)
  })

  it('refuses bad exchanges with OAuth errors', async () => {
    const s = await start('l-issuer')
    const base = { grant_type: 'authorization_code', redirect_uri: `${s.origin}/app/`, client_id: 'client-1', code_verifier: verifier }
    const wrongVerifier = await fetch(`${s.base}/oidc/token`, form({ ...base, code: await code(s), code_verifier: 'x' }))
    expect(((await wrongVerifier.json()) as { error: string }).error).toBe('invalid_grant')
    const wrongRedirect = await fetch(`${s.base}/oidc/token`, form({ ...base, code: await code(s), redirect_uri: `${s.origin}/other` }))
    expect(((await wrongRedirect.json()) as { error: string }).error).toBe('invalid_grant')
    const wrongClient = await fetch(`${s.base}/oidc/token`, form({ ...base, code: await code(s), client_id: 'nope' }))
    expect(wrongClient.status).toBe(401)
    expect(((await wrongClient.json()) as { error: string }).error).toBe('invalid_client')
    const grant = await fetch(`${s.base}/oidc/token`, form({ grant_type: 'password', client_id: 'client-1' }))
    expect(((await grant.json()) as { error: string }).error).toBe('unsupported_grant_type')
    const json1 = await fetch(`${s.base}/oidc/token`, json({ grant_type: 'refresh_token' }))
    expect(json1.status).toBe(415)
    const tok = (await (
      await fetch(`${s.base}/oidc/token`, form({ ...base, code: await code(s) }))
    ).json()) as Record<string, string>
    const scope = await fetch(
      `${s.base}/oidc/token`,
      form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token!, client_id: 'client-1', scope: 'https://api.example/.default' })
    )
    expect(((await scope.json()) as { error: string }).error).toBe('invalid_scope')
    const missing = await fetch(`${s.base}/oidc/token`, form({ grant_type: 'refresh_token', client_id: 'client-1' }))
    expect(((await missing.json()) as { error: string }).error).toBe('invalid_grant')
  })

  it('refuses an audience scope when the app declares no audience', async () => {
    const s = await start('l-issuer-plain')
    const authorize = new URLSearchParams({
      response_type: 'code',
      client_id: 'client-2',
      redirect_uri: `${s.origin}/`,
      state: 's',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    const res = await fetch(`${s.base}/oidc/authorize?${authorize}`, { redirect: 'manual' })
    const c = new URL(res.headers.get('location')!).searchParams.get('code')!
    const tok = (await (
      await fetch(
        `${s.base}/oidc/token`,
        form({ grant_type: 'authorization_code', code: c, redirect_uri: `${s.origin}/`, client_id: 'client-2', code_verifier: verifier })
      )
    ).json()) as Record<string, string>
    expect(tok.scope).toBe('')
    const door = await fetch(
      `${s.base}/oidc/token`,
      form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token!, client_id: 'client-2', scope: 'api://x/.default' })
    )
    expect(((await door.json()) as { error: string }).error).toBe('invalid_scope')
  })

  it('validates the authorize request', async () => {
    const s = await start('l-issuer')
    expect((await fetch(authorizeUrl(s, { client_id: 'nope' }), { redirect: 'manual' })).status).toBe(400)
    expect((await fetch(authorizeUrl(s, { redirect_uri: 'not a url' }), { redirect: 'manual' })).status).toBe(400)
    expect((await fetch(authorizeUrl(s, { redirect_uri: 'https://elsewhere.example/' }), { redirect: 'manual' })).status).toBe(400)
    expect((await fetch(authorizeUrl(s, { redirect_uri: `ftp://${new URL(s.origin).host}/` }), { redirect: 'manual' })).status).toBe(400)

    const rt = await fetch(authorizeUrl(s, { response_type: 'token' }), { redirect: 'manual' })
    expect(new URL(rt.headers.get('location')!).searchParams.get('error')).toBe('unsupported_response_type')
    const plain = await fetch(authorizeUrl(s, { code_challenge_method: 'plain', state: null }), { redirect: 'manual' })
    const back = new URL(plain.headers.get('location')!)
    expect(back.searchParams.get('error')).toBe('invalid_request')
    expect(back.searchParams.has('state')).toBe(false)
  })

  it('ends a session by sending the person back to this server, with the state, and nowhere else', async () => {
    const s = await start('l-issuer')
    const out = (q: Record<string, string>): Promise<Response> => fetch(`${s.base}/oidc/logout?${new URLSearchParams(q)}`, { redirect: 'manual' })
    const back = await out({ client_id: 'client-1', post_logout_redirect_uri: `${s.origin}/app/`, state: 'st-2' })
    expect([back.status, back.headers.get('location')]).toEqual([302, `${s.origin}/app/?state=st-2`])
    for (const q of [
      { client_id: 'nope', post_logout_redirect_uri: `${s.origin}/app/` },
      { client_id: 'client-1', post_logout_redirect_uri: 'https://elsewhere.example.test/' },
      { client_id: 'client-1', post_logout_redirect_uri: 'javascript:alert(1)' },
      { client_id: 'client-1' },
    ]) {
      const refused = await out(q as Record<string, string>)
      expect([refused.status, refused.headers.get('location')]).toEqual([400, null])
    }
    expect((await fetch(`${s.base}/oidc/logout`, { method: 'POST' })).status).toBe(405)
  })

  it('exists only for an external-issuer app, on its own routes and methods', async () => {
    const s = await start('l-issuer')
    expect((await fetch(`${s.base}/oidc/.well-known/openid-configuration`, { method: 'POST' })).status).toBe(405)
    expect((await fetch(`${s.base}/oidc/authorize`, { method: 'POST' })).status).toBe(405)
    expect((await fetch(`${s.base}/oidc/token`)).status).toBe(405)
    expect((await fetch(`${s.base}/oidc/jwks`)).status).toBe(404)
    const app = await serve('l-shop')
    const res = await fetch(`${app.base}/oidc/.well-known/openid-configuration`)
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NO_ISSUER')
    await app.close()
  })
})
