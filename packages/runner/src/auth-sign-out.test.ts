/**
 * Signing out at the issuer too (OpenID Connect RP-Initiated Logout): only where
 * `auth.json` asks for it, after the sign-out here, once, and never in the way of it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccountController } from './account-controller.js'
import { createAuthBridge, type AuthBridge } from './auth.js'
import { authScopeKey, buildEndSessionUrl, clearDiscoveryCache, endsAtIssuer, refreshTokenKeyFor, resolveEndSession, signOutKeyFor } from './pkce.js'
import type { PwappAuth, PwappProject } from './types.js'

const g = globalThis as Record<string, unknown>
const APP = 'https://app.example.test'
const ISSUER = 'https://id.example.test'
let n = 0
const app = (more: Partial<PwappAuth> = {}): PwappAuth => ({
  provider: 'oauth2-pkce',
  issuer: ISSUER,
  authorizeUrl: `${ISSUER}/authorize`,
  tokenUrl: `${ISSUER}/token`,
  clientId: `out-${++n}`,
  scopes: ['openid', 'offline_access'],
  endSession: true,
  ...more,
})

function memory(from?: Storage): Storage {
  const map = new Map<string, string>()
  for (let i = 0; from && i < from.length; i++) map.set(from.key(i) as string, from.getItem(from.key(i) as string) as string)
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

const jwt = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
const answer = (status: number, body: object) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })

/** What the issuer's discovery document answers now. */
let discovery: () => Promise<unknown> | unknown
let idTokenOnRenewal: boolean
let asked: string[]
let minted: number
let nonce: string | undefined
let assigned: URL[]
let landed: string | undefined
let pageListeners: Record<string, ((event: unknown) => void)[]>

const at = (address: string): void => {
  const url = new URL(address, APP)
  const go = (to: string): void => {
    const u = new URL(to)
    nonce = u.searchParams.get('nonce') ?? undefined
    assigned.push(u)
  }
  g.location = { href: url.href, origin: APP, hostname: url.hostname, pathname: url.pathname, search: url.search, hash: url.hash, assign: go, replace: go }
}

beforeEach(() => {
  clearDiscoveryCache()
  ;[idTokenOnRenewal, asked, minted, nonce, assigned, landed, pageListeners] = [true, [], 0, undefined, [], undefined, {}]
  discovery = () => answer(200, { end_session_endpoint: `${ISSUER}/logout` })
  g.sessionStorage = memory()
  g.localStorage = memory()
  g.window = {}
  g.history = { replaceState: (_s: unknown, _t: string, url: string) => void (landed = url) }
  vi.stubGlobal('addEventListener', (type: string, run: (event: unknown) => void) => void (pageListeners[type] ??= []).push(run))
  g.fetch = vi.fn(async (url: string, init: { body?: URLSearchParams; signal?: AbortSignal }) => {
    asked.push(url)
    if (url.endsWith('/.well-known/openid-configuration')) {
      return Promise.race([discovery(), new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))])
    }
    const renewal = init.body?.get('grant_type') === 'refresh_token'
    return answer(200, {
      access_token: jwt({ sub: 'ada' }),
      ...(renewal && !idTokenOnRenewal ? {} : { id_token: jwt({ sub: 'ada', n: ++minted, ...(renewal ? {} : { nonce }) }) }),
      refresh_token: `t${++minted}`,
      expires_in: 3600,
    })
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  at('/')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const k of ['sessionStorage', 'localStorage', 'history', 'location', 'window', 'fetch']) delete g[k]
})

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const bridgeOf = (auth: PwappAuth): AuthBridge => createAuthBridge(auth, { redirectUri: `${APP}/`, locale: () => 'tr' })
async function load(auth: PwappAuth, address: string): Promise<AuthBridge> {
  at(address)
  const bridge = bridgeOf(auth)
  await bridge.init()
  return bridge
}
async function pressSignIn(bridge: AuthBridge): Promise<URL> {
  const before = assigned.length
  bridge.loginWithPkce()
  await vi.waitFor(() => expect(assigned.length).toBeGreaterThan(before))
  return assigned.pop() as URL
}
/** Signed in, on `/tr/orders/?id=7#top`, with nothing asked or left for since. */
async function signedIn(auth: PwappAuth): Promise<AuthBridge> {
  const to = await pressSignIn(bridgeOf(auth))
  const bridge = await load(auth, `/?code=c&state=${to.searchParams.get('state')}`)
  expect(bridge.session?.user?.id).toBe('ada')
  at('/tr/orders/?id=7#top')
  asked = []
  landed = undefined
  return bridge
}
const store = (): Storage => g.sessionStorage as Storage
const noteOf = (auth: PwappAuth): string | null => store().getItem(signOutKeyFor(authScopeKey(auth)))
const signedOutHere = (auth: PwappAuth, bridge: AuthBridge): void => {
  expect(bridge.session).toBeUndefined()
  expect(store().getItem(refreshTokenKeyFor(authScopeKey(auth)))).toBeNull()
}

describe('an app that asks for it', () => {
  it('is signed out here first, then leaves once for the discovered endpoint, and comes back to its page', async () => {
    const auth = app()
    const bridge = await signedIn(auth)
    const hint = bridge.session?.token?.idToken
    bridge.logout()
    signedOutHere(auth, bridge)
    expect(assigned).toEqual([])
    bridge.logout()
    await settle()
    expect(asked).toEqual([`${ISSUER}/.well-known/openid-configuration`])
    expect(assigned).toHaveLength(1)
    const to = assigned.pop() as URL
    const state = to.searchParams.get('state') as string
    expect(to.origin + to.pathname).toBe(`${ISSUER}/logout`)
    expect(Object.fromEntries(to.searchParams)).toEqual({ id_token_hint: hint, client_id: auth.clientId, post_logout_redirect_uri: `${APP}/`, state, ui_locales: 'tr' })
    expect(state).toMatch(/^[0-9a-f]{32}$/)

    const back = await load(auth, `/?state=${state}`)
    expect(landed).toBe(`${APP}/tr/orders/?id=7#top`)
    expect([back.session, back.lastError, assigned, noteOf(auth)]).toEqual([undefined, undefined, [], null])
    // The issuer said it is done: the next sign-in is an ordinary one.
    expect((await pressSignIn(back)).searchParams.has('prompt')).toBe(false)
  })

  it('stores no ID token, and sends the last one it had when a renewal brings none', async () => {
    const auth = app()
    const first = await signedIn(auth)
    const hint = first.session?.token?.idToken as string
    idTokenOnRenewal = false
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600_000)
    expect(await first.getAccessToken()).toBeDefined()
    expect(first.session?.token?.idToken).toBeUndefined()
    first.logout()
    await settle()
    expect((assigned.pop() as URL).searchParams.get('id_token_hint')).toBe(hint)
    for (const storage of [store(), g.localStorage as Storage]) {
      for (let i = 0; i < storage.length; i++) expect(storage.getItem(storage.key(i) as string)).not.toContain(hint)
    }
  })

  it('goes without the hint after a reload whose renewal brought no ID token: the client id says whose address it is', async () => {
    const auth = app()
    await signedIn(auth)
    idTokenOnRenewal = false
    const bridge = await load(auth, '/')
    bridge.logout()
    await settle()
    const to = assigned.pop() as URL
    expect([to.searchParams.has('id_token_hint'), to.searchParams.get('client_id')]).toEqual([false, auth.clientId])
  })

  it('uses a stated endpoint as stated, its own query kept, and asks the issuer nothing', async () => {
    const auth = app({ endSession: 'https://gate.example.test/out?tenant=7&ui_locales=de' })
    const bridge = await signedIn(auth)
    bridge.logout()
    await settle()
    const to = assigned.pop() as URL
    expect(asked).toEqual([])
    expect([to.origin + to.pathname, to.searchParams.get('tenant'), to.searchParams.get('ui_locales')]).toEqual(['https://gate.example.test/out', '7', 'de'])
  })

  it('the action, the account menu and the session bar are one sign-out', async () => {
    const auth = app()
    const bridge = await signedIn(auth)
    const none = (): void => undefined
    const account = createAccountController({
      project: { identity: { required: false, topology: 'external' } } as unknown as PwappProject,
      auth, bridge, getAppSession: () => null, clearAppSession: none, clearCaches: none, regate: none, rerender: none, openSignIn: none, startProvider: none, onSignedIn: none, onFailed: none,
    })
    account.perform({ type: 'auth:signOut' })
    void account.signOut()
    await account.signOut()
    await settle()
    signedOutHere(auth, bridge)
    expect(assigned).toHaveLength(1)
  })
})

describe('an issuer that cannot do it', () => {
  it.each([
    ['is not reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['answers an error', () => answer(503, {})],
    ['has no such endpoint', () => answer(200, { token_endpoint: `${ISSUER}/token` })],
    ['names one over plain http', () => answer(200, { end_session_endpoint: 'http://id.example.test/logout' })],
    ['names a script', () => answer(200, { end_session_endpoint: 'javascript:alert(1)' })],
  ])('%s: signed out here, the page stays, and the next sign-in asks who it is', async (_what, says) => {
    const auth = app()
    const bridge = await signedIn(auth)
    discovery = says
    bridge.logout()
    await settle()
    signedOutHere(auth, bridge)
    expect(assigned).toEqual([])
    expect(bridge.lastError).toBeUndefined()
    // Also after a reload.
    const next = await load(auth, '/')
    expect(next.session).toBeUndefined()
    const to = await pressSignIn(next)
    expect(to.searchParams.get('prompt')).toBe('login')
    // Somebody signed in: that is over.
    const again = await load(auth, `/?code=c&state=${to.searchParams.get('state')}`)
    expect([again.session?.user?.id, noteOf(auth)]).toEqual(['ada', null])
  })

  it('keeps the app\'s own prompt: nothing is added to it', async () => {
    const auth = app({ authorizeUrl: `${ISSUER}/authorize?prompt=select_account` })
    const bridge = await signedIn(auth)
    discovery = () => answer(503, {})
    bridge.logout()
    await settle()
    expect((await pressSignIn(bridge)).searchParams.getAll('prompt')).toEqual(['select_account'])
  })

  it('that does not answer is not waited for: the page is not taken away late', async () => {
    const auth = app()
    const bridge = await signedIn(auth)
    vi.useFakeTimers()
    let late: (value: unknown) => void = () => undefined
    discovery = () => new Promise((resolve) => (late = resolve))
    bridge.logout()
    signedOutHere(auth, bridge)
    await vi.advanceTimersByTimeAsync(5_000)
    late(answer(200, { end_session_endpoint: `${ISSUER}/logout` }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(assigned).toEqual([])
  })

  it('a browser that is offline does not leave the page', async () => {
    const auth = app({ endSession: `${ISSUER}/logout` })
    const bridge = await signedIn(auth)
    vi.stubGlobal('navigator', { onLine: false })
    bridge.logout()
    await settle()
    signedOutHere(auth, bridge)
    expect(assigned).toEqual([])
  })
})

describe('while the issuer is asked where', () => {
  it.each(['a sign-in begins', 'the page is left'])('%s: the sign-out does not take the page', async (what) => {
    const auth = app()
    const bridge = await signedIn(auth)
    let now: (value: unknown) => void = () => undefined
    discovery = () => new Promise((resolve) => (now = resolve))
    bridge.logout()
    if (what === 'a sign-in begins') expect((await pressSignIn(bridge)).searchParams.get('prompt')).toBe('login')
    else for (const run of pageListeners['pagehide'] ?? []) run({})
    now(answer(200, { end_session_endpoint: `${ISSUER}/logout` }))
    await settle()
    expect(assigned).toEqual([])
  })
})

describe('the way back', () => {
  it('leads nowhere an address says: only this tab\'s own state brings a page back, and the page is this tab\'s note', async () => {
    const auth = app()
    const bridge = await signedIn(auth)
    bridge.logout()
    await settle()
    const state = (assigned.pop() as URL).searchParams.get('state') as string
    await load(auth, `/?state=forged&post_logout_redirect_uri=https://evil.example.test/&returnTo=//evil.example.test`)
    expect([landed, assigned]).toEqual([undefined, []])
    // Another tab that never signed out.
    const mine = g.sessionStorage
    g.sessionStorage = memory()
    await load(auth, `/?state=${state}`)
    expect(landed).toBeUndefined()
    g.sessionStorage = mine
    await load(auth, `/?state=${state}`)
    expect(landed).toBe(`${APP}/tr/orders/?id=7#top`)
    // Used once.
    landed = undefined
    await load(auth, `/?state=${state}`)
    expect(landed).toBeUndefined()
  })

  it('stays on the app\'s origin whatever the note holds', async () => {
    const auth = app()
    store().setItem(signOutKeyFor(authScopeKey(auth)), JSON.stringify({ state: 's', returnTo: '//evil.example.test/x' }))
    await load(auth, '/?state=s')
    expect(landed).toBe(`${APP}//evil.example.test/x`)
    expect(new URL(landed as string).origin).toBe(APP)
    expect(assigned).toEqual([])
  })
})

describe('several tabs', () => {
  it('end with it, one of them goes to the issuer, and none signs in again by itself', async () => {
    const auth = app()
    const a = await signedIn(auth)
    const mine = g.sessionStorage as Storage
    const [second, asleep] = [memory(mine), memory(mine)]
    g.sessionStorage = second
    const b = await load(auth, '/')
    await settle()
    g.sessionStorage = mine
    a.logout()
    await settle()
    expect(b.session).toBeUndefined()
    expect(assigned.map((u) => u.pathname)).toEqual(['/logout'])
    assigned = []
    asked = []
    for (const tab of [second, asleep, memory()]) {
      g.sessionStorage = tab
      signedOutHere(auth, await load(auth, '/'))
    }
    expect([asked, assigned]).toEqual([[], []])
  })
})

describe('where nothing changes', () => {
  it.each([undefined, false, ''])('endSession %j: signed out here, nothing asked, left for, noted or added', async (endSession) => {
    const auth = { ...app(), endSession } as PwappAuth
    const bridge = await signedIn(auth)
    bridge.logout()
    await settle()
    signedOutHere(auth, bridge)
    expect([asked, assigned, noteOf(auth)]).toEqual([[], [], null])
    expect((await pressSignIn(bridge)).searchParams.has('prompt')).toBe(false)
  })

  it('a page inside a frame, one whose host brokers the tokens, and one with nobody signed in do not leave', async () => {
    const framed = app()
    const a = await signedIn(framed)
    g.window = { top: {}, self: {} }
    a.logout()
    const hosted = app()
    g.window = {}
    const b = await signedIn(hosted)
    g.window = { __pwfabric_getToken: async () => undefined }
    b.logout()
    g.window = {}
    bridgeOf(app()).logout()
    await settle()
    expect([a.session, b.session, assigned, asked]).toEqual([undefined, undefined, [], []])
  })

  it('a session the issuer ended is not taken to it', async () => {
    const auth = app()
    const bridge = await signedIn(auth)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600_000)
    g.fetch = vi.fn(async () => answer(400, { error: 'invalid_grant' }))
    expect(await bridge.getAccessToken()).toBeUndefined()
    await settle()
    expect([bridge.session, assigned]).toEqual([undefined, []])
  })
})

describe('the endpoint', () => {
  it('is asked for by true or an address', () => {
    expect([true, 'https://x.example.test/', false, '', undefined].map((endSession) => endsAtIssuer({ endSession } as PwappAuth))).toEqual([true, true, false, false, false])
  })
  it('receives an ID token, so a stated one is https too', async () => {
    await expect(resolveEndSession(app({ endSession: 'http://id.example.test/logout' }))).rejects.toThrow('https')
    expect(await resolveEndSession(app({ endSession: '/_host/oidc/logout' }))).toBe(`${APP}/_host/oidc/logout`)
  })
  it('is given what there is to give', () => {
    expect(buildEndSessionUrl(`${ISSUER}/logout`, { client_id: 'c', post_logout_redirect_uri: `${APP}/`, state: undefined, id_token_hint: undefined, ui_locales: undefined })).toBe(
      `${ISSUER}/logout?client_id=c&post_logout_redirect_uri=${encodeURIComponent(`${APP}/`)}`
    )
  })
})

describe('the refresh token at a sign-out', () => {
  const posted = (): Array<[string, Record<string, string>]> =>
    (g.fetch as ReturnType<typeof vi.fn>).mock.calls.filter(([url]) => String(url).endsWith('/revoke')).map(([url, init]) => [url as string, Object.fromEntries(init.body as URLSearchParams)])
  const discovering = (more: object = {}) => {
    discovery = () => answer(200, { authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, ...more })
    return app({ authorizeUrl: undefined, tokenUrl: undefined, endSession: undefined })
  }

  it('is revoked where the issuer\'s document names the endpoint, with no `endSession` and without leaving the page', async () => {
    const auth = discovering({ revocation_endpoint: `${ISSUER}/revoke` })
    const bridge = await signedIn(auth)
    const token = store().getItem(refreshTokenKeyFor(authScopeKey(auth)))
    bridge.logout()
    signedOutHere(auth, bridge)
    await settle()
    expect(posted()).toEqual([[`${ISSUER}/revoke`, { token, token_type_hint: 'refresh_token', client_id: auth.clientId }]])
    expect(assigned).toEqual([])
  })

  it('is sent nowhere when the document names no endpoint or a plain http one, or was never read', async () => {
    for (const auth of [discovering(), discovering({ revocation_endpoint: 'http://id.example.test/revoke' }), app({ endSession: undefined })]) {
      clearDiscoveryCache()
      const bridge = await signedIn(auth)
      bridge.logout()
      await settle()
      expect(posted()).toEqual([])
      expect(asked).toEqual([])
    }
  })
})
