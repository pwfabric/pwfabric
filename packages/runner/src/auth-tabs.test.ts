/**
 * One sign-in in several tabs, and a renewal that is refused (session-protocol
 * §3.3, §3.5): a used refresh token is never sent; a refused one is followed by
 * one silent sign-in at the start of a page, where that is allowed; signing out
 * in one tab ends it in all of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuthBridge, type AuthBridge } from './auth.js'
import { authScopeKey, buildAuthorizeUrl, refreshTokenKeyFor } from './pkce.js'
import type { PwappAuth } from './types.js'

const g = globalThis as Record<string, unknown>
const APP = 'https://app.example'
let n = 0
/** An app of its own for every test: no other test's tab is on its channel. */
const app = (more: Partial<PwappAuth> = {}): PwappAuth => ({
  provider: 'oauth2-pkce',
  issuer: 'https://id.example',
  authorizeUrl: 'https://id.example/authorize',
  tokenUrl: 'https://id.example/token',
  clientId: `tabs-${++n}`,
  scopes: ['openid', 'offline_access'],
  ...more,
})

function memory(): Storage {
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
const copyOf = (from: Storage): Storage => {
  const to = memory()
  for (let i = 0; i < from.length; i++) to.setItem(from.key(i) as string, from.getItem(from.key(i) as string) as string)
  return to
}

/** An issuer that rotates refresh tokens, refuses a used one and then ends the sign-in. */
let person: string
let down: boolean
let sent: string[]
let used: Set<string>
let revoked: boolean
let minted: number
const jwt = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
const answer = (status: number, body: object) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
const issuer = async (_url: string, init: { body: URLSearchParams }) => {
  if (down) throw new TypeError('Failed to fetch')
  const rt = init.body.get('refresh_token')
  if (init.body.get('grant_type') === 'refresh_token') {
    sent.push(rt as string)
    if (revoked || used.has(rt as string)) {
      revoked = true
      return answer(400, { error: 'invalid_grant' })
    }
    used.add(rt as string)
  } else revoked = false
  return answer(200, { access_token: jwt({ sub: person }), id_token: jwt({ sub: person, nonce: lastNonce }), refresh_token: `t${++minted}`, expires_in: 3600 })
}

let lastNonce: string | undefined
let went: URL[]
let assigned: URL[]
/** The page's address as this tab has it. */
const at = (address: string, hostname = 'app.example'): void => {
  const url = new URL(address, APP)
  const go = (list: URL[]) => (to: string) => {
    const u = new URL(to)
    lastNonce = u.searchParams.get('nonce') ?? undefined
    list.push(u)
  }
  g.location = { origin: APP, hostname, pathname: url.pathname, search: url.search, hash: url.hash, replace: go(went), assign: go(assigned) }
}
let landed: string | undefined
beforeEach(() => {
  ;[person, down, sent, used, revoked, minted, went, assigned, landed, lastNonce] = ['ada', false, [], new Set(), false, 0, [], [], undefined, undefined]
  g.sessionStorage = memory()
  g.localStorage = memory()
  g.window = {}
  g.history = { replaceState: (_s: unknown, _t: string, url: string) => void (landed = url) }
  g.fetch = vi.fn(issuer)
  let chain: Promise<unknown> = Promise.resolve()
  vi.stubGlobal('navigator', { locks: { request: (_n: string, task: () => Promise<unknown>) => (chain = chain.then(task, task)) } })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  at('/')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const k of ['sessionStorage', 'localStorage', 'history', 'location', 'window']) delete g[k]
})

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const token = (auth: PwappAuth): string | null => (g.sessionStorage as Storage).getItem(refreshTokenKeyFor(authScopeKey(auth)))
/** Comes back from the issuer with `query` beside the state the last request sent. */
const comeBack = async (auth: PwappAuth, from: URL, query: string): Promise<AuthBridge> => {
  at(`/?${query}&state=${from.searchParams.get('state')}`)
  const bridge = createAuthBridge(auth)
  await bridge.init()
  return bridge
}
async function signIn(auth: PwappAuth): Promise<AuthBridge> {
  const bridge = createAuthBridge(auth)
  bridge.loginWithPkce()
  await vi.waitFor(() => expect(assigned.length).toBeGreaterThan(0))
  const back = await comeBack(auth, assigned.pop() as URL, 'code=c')
  expect(back.session?.user?.id).toBe('ada')
  at('/')
  return back
}
/** A page whose renewal the issuer answered, but which was gone by then: what is stored is used. */
const leaveDuringRenewal = (auth: PwappAuth): void => void used.add(token(auth) as string)
/** Loads a page and answers once it settled or left for the issuer. */
async function load(auth: PwappAuth, address = '/'): Promise<{ bridge: AuthBridge; settled: () => boolean }> {
  at(address)
  const bridge = createAuthBridge(auth)
  let done = false
  const before = went.length
  void bridge.init().then(() => (done = true))
  await vi.waitFor(() => expect(done || went.length > before).toBe(true), { timeout: 3000 })
  return { bridge, settled: () => done }
}

describe('a tab that starts late', () => {
  it('asks for the token another tab rotated before it was there, and never sends the used one', async () => {
    const auth = app()
    const a = await signIn(auth)
    const mine = g.sessionStorage as Storage
    const copy = copyOf(mine)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3_600_000)
    expect(await a.getAccessToken()).toBeDefined() // A renews; B is not there to hear it
    await settle()
    g.sessionStorage = copy
    const { bridge: b } = await load(auth)
    expect(b.session?.user?.id).toBe('ada')
    expect(sent).toEqual(['t1', 't2'])
    await settle()
    vi.setSystemTime(Date.now() + 3_600_000)
    g.sessionStorage = mine
    expect(await a.getAccessToken()).toBeDefined()
    expect(sent).toEqual(['t1', 't2', 't3'])
  })

  it('with nobody left to ask it sends nothing: one silent sign-in, or signed out where none is allowed', async () => {
    for (const authorizeUrl of ['https://id.example/authorize', 'https://id.example/authorize?prompt=login']) {
      ;[sent, went] = [[], []]
      const auth = app({ authorizeUrl })
      await signIn(auth)
      // The other tab is gone, and only its note is left.
      const key = `pwapp_pkce_signin:${authScopeKey(auth)}`
      const record = JSON.parse((g.sessionStorage as Storage).getItem(key) as string) as { turn: number }
      const first = createAuthBridge(auth)
      await first.init()
      await settle()
      ;(g.sessionStorage as Storage).setItem(key, JSON.stringify({ ...record, turn: 0 }))
      vi.stubGlobal('BroadcastChannel', undefined)
      sent = []
      const { bridge } = await load(auth)
      vi.unstubAllGlobals()
      vi.stubGlobal('navigator', {})
      expect(sent).toEqual([])
      expect(bridge.session).toBeUndefined()
      expect(went).toHaveLength(authorizeUrl.includes('prompt') ? 0 : 1)
    }
  })

  it('works as before without locks, a channel or localStorage, and tries nothing silently without a note of sign-outs', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('BroadcastChannel', undefined)
    Object.defineProperty(g, 'localStorage', { configurable: true, get: () => { throw new Error('denied') } })
    const auth = app()
    await signIn(auth)
    expect((await load(auth)).bridge.session?.user?.id).toBe('ada')
    leaveDuringRenewal(auth)
    const { bridge } = await load(auth)
    expect(bridge.session).toBeUndefined()
    expect(went).toEqual([])
    Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: undefined })
  })
})

describe('a page left while its renewal is under way', () => {
  it('is followed by one silent sign-in that brings the person back to the page, its query and its fragment', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    const { settled } = await load(auth, '/plans/?q=1#part')
    expect(went).toHaveLength(1)
    expect(went[0]?.searchParams.get('prompt')).toBe('none')
    expect(settled()).toBe(false) // nothing is drawn meanwhile
    const back = await comeBack(auth, went[0] as URL, 'code=c')
    expect(back.session?.user?.id).toBe('ada')
    expect(landed).toBe('/plans/?q=1#part')
    expect(went).toHaveLength(1)
  })

  it.each(['login_required', 'interaction_required', 'consent_required', 'account_selection_required', 'invalid_request'])(
    'answered %s: signed out, without a word, and not tried again',
    async (error) => {
      const auth = app()
      await signIn(auth)
      leaveDuringRenewal(auth)
      await load(auth, '/plans/?q=1#part')
      const back = await comeBack(auth, went[0] as URL, `error=${error}`)
      expect([back.session, back.lastError, landed]).toEqual([undefined, undefined, '/plans/?q=1#part'])
      const again = await load(auth)
      expect(again.settled()).toBe(true)
      expect(went).toHaveLength(1)
    }
  )

  it('an issuer that never answers: the page is shown signed out after a while, once', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    at('/')
    const bridge = createAuthBridge(auth)
    let done = false
    void bridge.init().then(() => (done = true))
    for (let i = 0; i < 200 && went.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(1)
      await new Promise((r) => setImmediate(r))
    }
    expect([went.length, done]).toEqual([1, false])
    await vi.advanceTimersByTimeAsync(10_000)
    expect([done, bridge.session]).toEqual([true, undefined])
  })

  it('brings back only the same person', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    await load(auth)
    person = 'somebody else'
    const back = await comeBack(auth, went[0] as URL, 'code=c')
    expect([back.session, token(auth)]).toEqual([undefined, null])
  })
})

describe('the app\'s own say over sign-in', () => {
  it.each(['prompt=login', 'prompt=select_account', 'prompt=', 'max_age=0', 'max_age=3600', 'x=1&prompt=login%20consent'])('an authorize address with `%s` is kept as written, and no silent sign-in is tried', async (own) => {
    const authorizeUrl = `https://id.example/authorize?${own}`
    const auth = app({ authorizeUrl })
    await signIn(auth)
    leaveDuringRenewal(auth)
    const { bridge, settled } = await load(auth)
    expect([went, settled(), bridge.session, token(auth)]).toEqual([[], true, undefined, null])
    // Signing in by hand sends exactly what the app wrote, and no second `prompt`.
    bridge.loginWithPkce()
    await vi.waitFor(() => expect(assigned).toHaveLength(1))
    for (const [k, v] of new URL(authorizeUrl).searchParams) expect(assigned[0]?.searchParams.getAll(k)).toEqual([v])
    expect(assigned[0]?.searchParams.getAll('prompt')).toEqual(new URL(authorizeUrl).searchParams.getAll('prompt'))
    // Nor can the address be built otherwise.
    const built = new URL(buildAuthorizeUrl(auth, { challenge: 'c', state: 's', redirectUri: APP, authorizeUrl, silent: true }))
    expect(built.searchParams.getAll('prompt')).toEqual(new URL(authorizeUrl).searchParams.getAll('prompt'))
  })

  it.each([
    ['a loopback address', () => at('/', 'localhost'), {}],
    ['a frame', () => (g.window = { top: {}, self: {} }), {}],
    ['scopes without openid', () => undefined, { scopes: ['read'] }],
  ])('is not tried on %s', async (_name, arrange, more) => {
    const auth = app(more)
    await signIn(auth)
    leaveDuringRenewal(auth)
    at('/')
    arrange()
    const host = (g.location as { hostname: string }).hostname
    const bridge = createAuthBridge(auth)
    await bridge.init()
    expect([host === 'localhost' || host === 'app.example', went, bridge.session]).toEqual([true, [], undefined])
  })

  it('never in the middle of a visit: a refused renewal signs out in place', async () => {
    const auth = app()
    const bridge = await signIn(auth)
    leaveDuringRenewal(auth)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3_600_000)
    expect(await bridge.getAccessToken()).toBeUndefined()
    expect([bridge.session, went, assigned]).toEqual([undefined, [], []])
    expect(await bridge.getAccessToken()).toBeUndefined()
    expect(sent).toEqual(['t1']) // and the used token is not sent over and over
  })
})

describe('signing out', () => {
  it('ends the sign-in in the other tabs that share it, and in one that slept through it', async () => {
    const auth = app()
    const a = await signIn(auth)
    const mine = g.sessionStorage as Storage
    const [copy, asleep] = [copyOf(mine), copyOf(mine)]
    g.sessionStorage = copy
    const { bridge: b } = await load(auth)
    await settle()
    g.sessionStorage = mine
    a.logout()
    await settle()
    g.sessionStorage = copy
    expect(b.session).toBeUndefined()
    sent = []
    g.sessionStorage = asleep
    const { bridge: c } = await load(auth)
    expect([c.session, token(auth), sent, went]).toEqual([undefined, null, [], []])
  })

  it('in any tab, of any sign-in, rules out a silent one for those before it, also while one is under way', async () => {
    const auth = app()
    await signIn(auth)
    const older = g.sessionStorage as Storage
    await settle(5)
    // Another window, a sign-in of its own.
    g.sessionStorage = memory()
    const other = await signIn(auth)
    other.logout()
    g.sessionStorage = older
    leaveDuringRenewal(auth)
    expect((await load(auth)).bridge.session).toBeUndefined()
    expect(went).toEqual([])
    // Signed in again by hand: allowed again, and refused when the sign-out comes during the redirect.
    await settle(5)
    await signIn(auth)
    leaveDuringRenewal(auth)
    await load(auth)
    expect(went).toHaveLength(1)
    const tab = g.sessionStorage
    g.sessionStorage = memory()
    createAuthBridge(auth).logout()
    g.sessionStorage = tab
    const back = await comeBack(auth, went[0] as URL, 'code=c')
    expect(back.session).toBeUndefined()
  })

  it('reaches a tab whose storage cannot be used any more', async () => {
    const auth = app()
    const a = await signIn(auth)
    const mine = g.sessionStorage as Storage
    g.sessionStorage = copyOf(mine)
    const { bridge: b } = await load(auth)
    await settle()
    g.sessionStorage = mine
    a.logout()
    delete g.sessionStorage // denied, as far as the other tab can tell
    await settle()
    expect(b.session).toBeUndefined()
  })

  it('puts no token and no name where other tabs can read it', async () => {
    const auth = app()
    const a = await signIn(auth)
    expect((await load(auth)).bridge.session).toBeDefined()
    const id = (JSON.parse((g.sessionStorage as Storage).getItem(`pwapp_pkce_signin:${authScopeKey(auth)}`) as string) as { id: string }).id
    a.logout()
    const shared = g.localStorage as Storage
    expect(shared.length).toBe(2)
    for (let i = 0; i < shared.length; i++) {
      const kept = `${shared.key(i)} ${shared.getItem(shared.key(i) as string)}`
      for (const secret of ['"t1"', '"t2"', 'ada', id]) expect(kept.includes(secret)).toBe(false)
    }
  })
})

describe('an issuer that cannot be reached', () => {
  it('is no sign-out: the token is kept, the page says why, and the next load or the network brings the person back', async () => {
    const auth = app()
    await signIn(auth)
    down = true
    const online: (() => void)[] = []
    vi.stubGlobal('addEventListener', (type: string, run: () => void) => void (type === 'online' && online.push(run)))
    const say = (id: string): string => id
    at('/')
    const bridge = createAuthBridge(auth, { messages: say as never })
    await bridge.init()
    expect([bridge.session, bridge.lastError, token(auth), went]).toEqual([undefined, 'bridge.issuerUnreachable', 't1', []])
    // "Online" comes a moment before a request gets through: the first try fails still.
    online[0]?.()
    await settle(50)
    expect([bridge.session, token(auth), online.length]).toEqual([undefined, 't1', 1])
    down = false
    await vi.waitFor(() => expect(bridge.session?.user?.id).toBe('ada'), { timeout: 3000 })
    expect(bridge.lastError).toBeUndefined()
  })

  it.each([500, 503, 429])('nor is an answer of %s', async (status) => {
    const auth = app()
    await signIn(auth)
    g.fetch = vi.fn(async () => answer(status, {}))
    const { bridge } = await load(auth)
    expect([bridge.session, token(auth), went]).toEqual([undefined, 't1', []])
    g.fetch = vi.fn(issuer)
    expect((await load(auth)).bridge.session).toBeDefined()
  })
})
