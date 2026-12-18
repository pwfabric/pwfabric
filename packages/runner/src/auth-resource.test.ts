/**
 * One access token per resource (RFC 8707): the runner redeems the refresh
 * token with `resource=` for each API a connection names, keeps each token
 * until it nears expiry, and falls back to sign-in when none can be had.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuthBridge } from './auth.js'
import { buildAuthorizeUrl, pendingKeyFor, authScopeKey, savePendingPkce } from './pkce.js'
import type { PwappAuth } from './types.js'

const AUTH: PwappAuth = {
  provider: 'oauth2-pkce',
  issuer: 'https://id.example',
  authorizeUrl: 'https://id.example/authorize',
  tokenUrl: 'https://id.example/token',
  clientId: 'spa',
  scopes: ['openid', 'offline_access'],
}
const API_A = 'https://a.example/v1'
const API_B = 'https://b.example/v1'

const g = globalThis as Record<string, unknown>

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage
}

beforeEach(() => {
  g.sessionStorage = memoryStorage()
  g.window = {}
  g.history = { replaceState: vi.fn() }
  g.location = { origin: 'https://app.example', pathname: '/', hash: '', search: '', assign: vi.fn() }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete g.sessionStorage
  delete g.history
  delete g.location
  delete g.window
})

type Answer = { status?: number; body?: Record<string, unknown>; reject?: boolean }

/** A token endpoint that answers in order and keeps what it was asked. */
function issuer(answers: Answer[]) {
  const queue = [...answers]
  const asked: URLSearchParams[] = []
  const fetchMock = vi.fn(async (_url: string, init?: { body?: URLSearchParams }) => {
    asked.push(init?.body as URLSearchParams)
    const next = queue.shift() ?? { status: 500 }
    if (next.reject) throw new Error('network down')
    const status = next.status ?? 200
    return { ok: status < 400, status, json: async () => next.body ?? {}, text: async () => JSON.stringify(next.body ?? {}) }
  })
  return { fetchMock, asked }
}

async function signedIn(auth: PwappAuth, answers: Answer[]) {
  const scopeKey = authScopeKey(auth)
  savePendingPkce(g.sessionStorage as Storage, pendingKeyFor(scopeKey), { state: 's', verifier: 'v', redirectUri: 'https://app.example/', returnTo: '/' })
  ;(g.location as Record<string, unknown>).search = '?code=c&state=s'
  const ep = issuer([{ body: { access_token: 'own-token', refresh_token: 'rt-1', expires_in: 3600 } }, ...answers])
  g.fetch = ep.fetchMock
  const bridge = createAuthBridge(auth)
  await bridge.init()
  expect(bridge.session?.token?.accessToken).toBe('own-token')
  return { bridge, ...ep }
}

describe('the resource on the authorize and code requests', () => {
  it('is sent when auth.json names a resource, and left out when it names none', async () => {
    const base = { challenge: 'ch', state: 'st', redirectUri: 'https://app.example/', authorizeUrl: AUTH.authorizeUrl as string }
    expect(new URL(buildAuthorizeUrl({ ...AUTH, resource: API_A }, base)).searchParams.get('resource')).toBe(API_A)
    expect(new URL(buildAuthorizeUrl(AUTH, base)).searchParams.has('resource')).toBe(false)
    const { asked } = await signedIn({ ...AUTH, resource: API_A }, [])
    expect(asked[0]?.get('grant_type')).toBe('authorization_code')
    expect(asked[0]?.get('resource')).toBe(API_A)
  })
})

describe('a token per resource', () => {
  it('redeems the refresh token with resource=, keeps the token, and asks once per resource', async () => {
    const { bridge, asked, fetchMock } = await signedIn(AUTH, [
      { body: { access_token: 'tok-a', refresh_token: 'rt-2', expires_in: 3600 } },
      { body: { access_token: 'tok-b', refresh_token: 'rt-3', expires_in: 3600 } },
    ])
    expect(await bridge.getAccessToken(API_A)).toBe('tok-a')
    expect(asked[1]?.get('grant_type')).toBe('refresh_token')
    expect(asked[1]?.get('resource')).toBe(API_A)
    expect(asked[1]?.get('refresh_token')).toBe('rt-1')
    expect(asked[1]?.get('client_id')).toBe('spa')
    // the second resource uses the ROTATED refresh token
    expect(await bridge.getAccessToken(API_B)).toBe('tok-b')
    expect(asked[2]?.get('resource')).toBe(API_B)
    expect(asked[2]?.get('refresh_token')).toBe('rt-2')
    // kept: no new request
    expect(await bridge.getAccessToken(API_A)).toBe('tok-a')
    expect(await bridge.getAccessToken(API_B)).toBe('tok-b')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    // the session's own token and its refresh token follow the rotation
    expect(bridge.session?.token?.accessToken).toBe('own-token')
    expect((g.sessionStorage as Storage).getItem(`pwapp_pkce_rt:${authScopeKey(AUTH)}`)).toBe('rt-3')
  })

  it('answers the session token for no resource and for the app\'s own resource, redeeming nothing', async () => {
    const own = { ...AUTH, resource: API_A }
    const { bridge, fetchMock } = await signedIn(own, [])
    expect(await bridge.getAccessToken()).toBe('own-token')
    expect(await bridge.getAccessToken(API_A)).toBe('own-token')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shares one request between callers of one resource and queues two resources one behind the other', async () => {
    const { bridge, asked } = await signedIn(AUTH, [
      { body: { access_token: 'tok-a', refresh_token: 'rt-2', expires_in: 3600 } },
      { body: { access_token: 'tok-b', refresh_token: 'rt-3', expires_in: 3600 } },
    ])
    const [a1, a2, b] = await Promise.all([bridge.getAccessToken(API_A), bridge.getAccessToken(API_A), bridge.getAccessToken(API_B)])
    expect([a1, a2, b]).toEqual(['tok-a', 'tok-a', 'tok-b'])
    expect(asked.length).toBe(3) // code, A once, B once
    expect(asked[2]?.get('refresh_token')).toBe('rt-2')
  })

  it('redeems again once the token nears its expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { bridge, asked } = await signedIn(AUTH, [
      { body: { access_token: 'tok-1', refresh_token: 'rt-2', expires_in: 120 } },
      { body: { access_token: 'tok-2', refresh_token: 'rt-3', expires_in: 120 } },
    ])
    expect(await bridge.getAccessToken(API_A)).toBe('tok-1')
    vi.setSystemTime(new Date('2026-01-01T00:01:00Z'))
    expect(await bridge.getAccessToken(API_A)).toBe('tok-1') // 60 s left: still fresh
    vi.setSystemTime(new Date('2026-01-01T00:01:40Z')) // 20 s left: inside the 30 s guard
    expect(await bridge.getAccessToken(API_A)).toBe('tok-2')
    expect(asked.length).toBe(3)
    expect(asked[2]?.get('refresh_token')).toBe('rt-2')
  })

  it('falls back to sign-in when the session holds no refresh token', async () => {
    const scopeKey = authScopeKey(AUTH)
    savePendingPkce(g.sessionStorage as Storage, pendingKeyFor(scopeKey), { state: 's', verifier: 'v', redirectUri: 'https://app.example/', returnTo: '/' })
    ;(g.location as Record<string, unknown>).search = '?code=c&state=s'
    const ep = issuer([{ body: { access_token: 'own-token', expires_in: 3600 } }])
    g.fetch = ep.fetchMock
    const bridge = createAuthBridge(AUTH)
    await bridge.init()
    expect(bridge.session).toBeDefined()
    const seen = vi.fn()
    bridge.subscribe(seen)
    expect(await bridge.getAccessToken(API_A)).toBeUndefined()
    expect(bridge.session).toBeUndefined() // the gate shows sign-in again
    expect(seen).toHaveBeenCalled()
    expect(ep.fetchMock).toHaveBeenCalledTimes(1) // nothing was asked of the issuer
  })

  it('falls back to sign-in when the issuer refuses the refresh grant, and keeps the session when it is merely unreachable', async () => {
    const refused = await signedIn(AUTH, [{ status: 400, body: { error: 'invalid_grant' } }])
    expect(await refused.bridge.getAccessToken(API_A)).toBeUndefined()
    expect(refused.bridge.session).toBeUndefined()
    expect((g.sessionStorage as Storage).getItem(`pwapp_pkce_rt:${authScopeKey(AUTH)}`)).toBeNull()

    const down = await signedIn(AUTH, [{ reject: true }, { status: 503 }, { body: { access_token: 'tok-a', refresh_token: 'rt-2', expires_in: 3600 } }])
    expect(await down.bridge.getAccessToken(API_A)).toBeUndefined()
    expect(down.bridge.session).toBeDefined()
    expect(await down.bridge.getAccessToken(API_A)).toBeUndefined() // 503
    expect(down.bridge.session).toBeDefined()
    expect(await down.bridge.getAccessToken(API_A)).toBe('tok-a') // back up
  })

  it('is nothing without a session, and drops every resource token on sign-out', async () => {
    const { bridge, fetchMock } = await signedIn(AUTH, [{ body: { access_token: 'tok-a', refresh_token: 'rt-2', expires_in: 3600 } }])
    await bridge.getAccessToken(API_A)
    bridge.logout()
    expect(await bridge.getAccessToken(API_A)).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('hands the host token seam the connection\'s resource', async () => {
    const seam = vi.fn(async (resource: string | undefined) => `host:${resource ?? 'none'}`)
    g.window = { __pwfabric_getToken: seam }
    const { bridge } = await signedIn(AUTH, [])
    expect(await bridge.getAccessToken(API_B)).toBe(`host:${API_B}`)
    expect(seam).toHaveBeenCalledWith(API_B)
  })
})

describe('renewing the session token', () => {
  it('two callers of an expired token share one renewal: the rotated refresh token is never sent twice', async () => {
    const { bridge, asked } = await signedIn(AUTH, [
      { body: { access_token: 'renewed', refresh_token: 'rt-2', expires_in: 3600 } },
      // A second renewal with the retired rt-1 would be reuse: the issuer revokes the family.
      { status: 400, body: { error: 'invalid_grant' } },
    ])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3600_000)
    const [a, b] = await Promise.all([bridge.getAccessToken(), bridge.getAccessToken()])
    expect([a, b]).toEqual(['renewed', 'renewed'])
    const refreshes = asked.filter((body) => body.get('grant_type') === 'refresh_token')
    expect(refreshes.map((body) => body.get('refresh_token'))).toEqual(['rt-1'])
    expect(bridge.session?.token?.refreshToken).toBe('rt-2')
  })

  it('a renewal queued behind a resource redemption uses the refresh token that redemption rotated', async () => {
    const { bridge, asked } = await signedIn(AUTH, [
      { body: { access_token: 'token-a', refresh_token: 'rt-2', expires_in: 3600 } },
      { body: { access_token: 'renewed', refresh_token: 'rt-3', expires_in: 3600 } },
    ])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3600_000)
    const [a, own] = await Promise.all([bridge.getAccessToken(API_A), bridge.getAccessToken()])
    expect([a, own]).toEqual(['token-a', 'renewed'])
    const sent = asked.filter((body) => body.get('grant_type') === 'refresh_token').map((body) => body.get('refresh_token'))
    expect(sent).toEqual(['rt-1', 'rt-2'])
  })
})

describe('a duplicated tab', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

  it('takes the refresh token another tab of the same sign-in rotated, so its own renewal is not reuse', async () => {
    // Tab A signs in and holds rt-1; the duplicate, tab B, starts from a copy of A's storage.
    const { bridge: a, asked } = await signedIn(AUTH, [
      { body: { access_token: 'b-token', refresh_token: 'rt-2', expires_in: 3600 } },
      { body: { access_token: 'a-renewed', refresh_token: 'rt-3', expires_in: 3600 } },
    ])
    ;(g.location as Record<string, unknown>).search = ''
    const b = createAuthBridge(AUTH)
    await b.init() // B restores from the copied rt-1 and rotates it to rt-2
    expect(b.session?.token?.refreshToken).toBe('rt-2')
    await settle()
    expect(a.session?.token?.refreshToken).toBe('rt-2')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3600_000)
    expect(await a.getAccessToken()).toBe('a-renewed')
    const sent = asked.filter((body) => body.get('grant_type') === 'refresh_token').map((body) => body.get('refresh_token'))
    expect(sent).toEqual(['rt-1', 'rt-2'])
  })

  it('ignores a rotation of another sign-in, whose token it does not hold', async () => {
    const { bridge: a } = await signedIn(AUTH, [])
    const other = new BroadcastChannel(`pwapp-auth:${authScopeKey(AUTH)}`)
    other.postMessage({ type: 'rotated', from: 'rt-of-someone-else', to: 'rt-x' })
    other.postMessage({ type: 'rotated', from: 'rt-1' }) // malformed: no `to`
    await settle()
    other.close()
    expect(a.session?.token?.refreshToken).toBe('rt-1')
  })
})

describe('the renewal lock across tabs', () => {
  it('runs every redemption inside one Web Lock named for the app', async () => {
    const names: string[] = []
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { locks: { request: (name: string, task: () => Promise<unknown>) => (names.push(name), task()) } },
    })
    try {
      const { bridge } = await signedIn(AUTH, [{ body: { access_token: 'renewed', refresh_token: 'rt-2', expires_in: 3600 } }])
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 3600_000)
      expect(await bridge.getAccessToken()).toBe('renewed')
      expect(names).toEqual([`pwapp-auth:${authScopeKey(AUTH)}`])
    } finally {
      if (desc) Object.defineProperty(globalThis, 'navigator', desc)
      else delete (globalThis as { navigator?: unknown }).navigator
    }
  })
})

describe('two duplicated tabs booting at the same instant', () => {
  it('the second tab restores with the token the first just rotated, not the copy it read on boot', async () => {
    // One Web Lock across the "tabs" of this test, as the browser gives.
    let chain: Promise<unknown> = Promise.resolve()
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { locks: { request: (_n: string, task: () => Promise<unknown>) => { const run = chain.then(task, task); chain = run.catch(() => undefined); return run } } },
    })
    try {
      // An app of its own: no other test's tab hears or posts on its channel.
      const OWN: PwappAuth = { ...AUTH, clientId: 'spa-boot-race' }
      const { asked } = await signedIn(OWN, [
        { body: { access_token: 'a-boot', refresh_token: 'rt-2', expires_in: 3600 } },
        { body: { access_token: 'b-boot', refresh_token: 'rt-3', expires_in: 3600 } },
      ])
      ;(g.location as Record<string, unknown>).search = ''
      // Both tabs reload together: each restores from the stored refresh token.
      const a = createAuthBridge(OWN)
      const b = createAuthBridge(OWN)
      await Promise.all([a.init(), b.init()])
      const sent = asked.filter((body) => body.get('grant_type') === 'refresh_token').map((body) => body.get('refresh_token'))
      expect(sent).toEqual(['rt-1', 'rt-2'])
      expect(a.session).toBeDefined()
      expect(b.session).toBeDefined()
    } finally {
      if (desc) Object.defineProperty(globalThis, 'navigator', desc)
      else delete (globalThis as { navigator?: unknown }).navigator
    }
  })
})
