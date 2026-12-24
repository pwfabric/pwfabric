/**
 * One sign-in in several tabs, and a renewal that is refused (session-protocol
 * §3.3, §3.5): a used refresh token is never sent; a refused one is followed by
 * one silent sign-in at the start of a page, where that is allowed; signing out
 * in one tab ends it in all of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuthBridge, type AuthBridge } from './auth.js'
import { asksOfThePerson, authScopeKey, buildAuthorizeUrl, clearDiscoveryCache, refreshTokenKeyFor } from './pkce.js'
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
/** A page that left for the issuer is gone in a browser; here its timers would outlive the test. */
const timers: ReturnType<typeof setTimeout>[] = []
const realSetTimeout = globalThis.setTimeout

beforeEach(() => {
  vi.stubGlobal('setTimeout', (run: () => void, ms?: number) => {
    const timer = realSetTimeout(run, ms)
    timers.push(timer)
    return timer
  })
  ;[person, down, sent, used, revoked, minted, went, assigned, landed, lastNonce] = ['ada', false, [], new Set(), false, 0, [], [], undefined, undefined]
  g.sessionStorage = memory()
  g.localStorage = memory()
  g.window = {}
  g.history = { replaceState: (_s: unknown, _t: string, url: string) => void (landed = url.slice(APP.length)) }
  g.fetch = vi.fn(issuer)
  let chain: Promise<unknown> = Promise.resolve()
  vi.stubGlobal('navigator', { locks: { request: (_n: string, task: () => Promise<unknown>) => (chain = chain.then(task, task)) } })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  at('/')
})
afterEach(() => {
  vi.useRealTimers()
  for (const timer of timers.splice(0)) clearTimeout(timer)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const k of ['sessionStorage', 'localStorage', 'history', 'location', 'window']) delete g[k]
})

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * Waits for `is` while `setTimeout` is faked. The bridge awaits WebCrypto digests, which finish on another thread
 * in real time: so the wait is measured in real time, not in turns of the event loop, which an idle main thread
 * runs through before a busy machine has computed one digest. The fake clock stands still: only what is due now
 * runs, and the seconds a test counts are the ones it advances itself.
 */
const until = async (is: () => boolean): Promise<void> => {
  for (const end = performance.now() + 3000; !is() && performance.now() < end; ) {
    await vi.advanceTimersByTimeAsync(0)
    await new Promise((resolve) => realSetTimeout(resolve, 1))
  }
}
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
  expect(back.session?.user?.id).toBe(person)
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
    await until(() => went.length > 0)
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
  it.each(['prompt=login', 'prompt=select_account', 'prompt=', 'Prompt=login', 'MAX_AGE=60', 'max_age=0', 'x=1&prompt=login%20consent', 'request=eyJ', 'request_uri=urn%3Ax'])('an authorize address with `%s` is kept as written, and no silent sign-in is tried', async (own) => {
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

describe('an endpoint the app states by itself', () => {
  it('an authorizeUrl without a tokenUrl keeps its own prompt, by hand and against a silent sign-in', async () => {
    clearDiscoveryCache()
    const { tokenUrl: _none, ...auth } = app({ authorizeUrl: 'https://id.example/authorize?prompt=login' })
    g.fetch = vi.fn(async (url: string, init: { body: URLSearchParams }) =>
      String(url).endsWith('openid-configuration') ? answer(200, { authorization_endpoint: 'https://id.example/authorize', token_endpoint: 'https://id.example/token' }) : issuer(url, init)
    )
    const bridge = createAuthBridge(auth as PwappAuth)
    bridge.loginWithPkce()
    await vi.waitFor(() => expect(assigned).toHaveLength(1))
    expect(assigned[0]?.searchParams.getAll('prompt')).toEqual(['login'])
    expect((await comeBack(auth as PwappAuth, assigned[0] as URL, 'code=c')).session).toBeDefined()
    leaveDuringRenewal(auth as PwappAuth)
    expect((await load(auth as PwappAuth)).bridge.session).toBeUndefined()
    expect(went).toEqual([])
    clearDiscoveryCache()
  })
  it('reads the names in any case, and a request object as one that may hold them', () => {
    for (const q of ['prompt=login', 'PROMPT=x', 'Max_Age=1', 'request=j', 'Request_URI=u']) expect(asksOfThePerson(`https://id.example/a?${q}`)).toBe(true)
    for (const q of ['', 'ui_locales=tr', 'requested=1', 'x=prompt']) expect(asksOfThePerson(`https://id.example/a?${q}`)).toBe(false)
  })
})

describe('a silent sign-in goes on with the sign-in it stands in for', () => {
  /** Two tabs of one sign-in; A was left during its renewal and came back silently. */
  async function twoTabs() {
    const auth = app()
    await signIn(auth)
    const inA = g.sessionStorage as Storage
    const inB = copyOf(inA)
    g.sessionStorage = inB
    const { bridge: b } = await load(auth)
    await settle()
    g.sessionStorage = inA
    used.add(token(auth) as string)
    revoked = true
    ;(inA as Storage).setItem(refreshTokenKeyFor(authScopeKey(auth)), token(auth) as string)
    await load(auth)
    expect(went).toHaveLength(1)
    const a = await comeBack(auth, went[0] as URL, 'code=c')
    expect(a.session).toBeDefined()
    await settle()
    return { auth, a, b, inA, inB }
  }
  it.each(['the tab that came back', 'its sister'])('signing out in %s reaches the other', async (where) => {
    const { auth, a, b, inA, inB } = await twoTabs()
    const [here, there] = where === 'its sister' ? [b, a] : [a, b]
    g.sessionStorage = where === 'its sister' ? inB : inA
    here.logout()
    g.sessionStorage = where === 'its sister' ? inA : inB
    await settle()
    expect(there.session).toBeUndefined()
    expect((await load(auth)).bridge.session).toBeUndefined()
  })
  it('and its sister gets the new token', async () => {
    const { a, b } = await twoTabs()
    expect(b.session?.token?.refreshToken).toBe(a.session?.token?.refreshToken)
  })
})

describe('three tabs', () => {
  it('a tab in the middle holds a used token itself: it is neither given nor taken, and the newest is waited for', async () => {
    const auth = app()
    const key = authScopeKey(auth)
    const bridge = await signIn(auth)
    const record = JSON.parse((g.sessionStorage as Storage).getItem(`pwapp_pkce_signin:${key}`) as string) as { id: string; turn: number }
    ;(bridge as { gone?: boolean }).gone = true
    // Noted: turn 2. This tab boots with turn 0; somebody answers with 1, then somebody with 2.
    const turns = `pwapp_pkce_turns:${key}`
    const first = createAuthBridge(auth)
    at('/')
    await first.init()
    const noted = JSON.parse((g.localStorage as Storage).getItem(turns) as string) as Record<string, unknown>
    const short = Object.keys(noted).find((k) => Array.isArray(noted[k])) as string
    await settle()
    const store = copyOf(g.sessionStorage as Storage)
    ;(g.localStorage as Storage).setItem(turns, JSON.stringify({ [short]: [9, 1] }))
    store.setItem(`pwapp_pkce_signin:${key}`, JSON.stringify({ ...record, turn: 5 }))
    g.sessionStorage = store
    const other = new BroadcastChannel(`pwapp-auth:${key}`)
    const answers: unknown[] = []
    other.addEventListener('message', (e) => {
      const m = (e as MessageEvent).data as { type: string; id: string }
      if (m.type === 'have') answers.push(m)
      if (m.type !== 'ask') return
      other.postMessage({ type: 'have', id: m.id, turn: 7, token: 'used-middle' })
      setTimeout(() => other.postMessage({ type: 'have', id: m.id, turn: 9, token: 'newest' }), 30)
    })
    sent = []
    const { bridge: late } = await load(auth)
    expect([sent, late.session !== undefined]).toEqual([['newest'], true])
    // Nor does a tab that is behind itself answer, or anybody a count below zero.
    ;(g.localStorage as Storage).setItem(turns, JSON.stringify({ [short]: [99, 1] }))
    answers.length = 0
    other.postMessage({ type: 'ask', id: record.id, turn: 0 })
    ;(g.localStorage as Storage).removeItem(turns)
    await settle()
    other.postMessage({ type: 'ask', id: record.id, turn: -1 })
    await settle()
    other.close()
    expect(answers.filter((m) => (m as { turn: number }).turn > 10 || (m as { token: string }).token === 'used-middle')).toEqual([])
  })
})

describe('a tab that is told while it asks', () => {
  it('has the newest token then, and goes on with it', async () => {
    const auth = app()
    const key = authScopeKey(auth)
    const a = await signIn(auth)
    const { id } = JSON.parse((g.sessionStorage as Storage).getItem(`pwapp_pkce_signin:${key}`) as string) as { id: string }
    // Another tab went two turns on; its messages are late, and its answer comes after them.
    const { bridge: b } = await load(auth)
    const turns = `pwapp_pkce_turns:${key}`
    const noted = JSON.parse((g.localStorage as Storage).getItem(turns) as string) as Record<string, unknown>
    const short = Object.keys(noted).find((k) => Array.isArray(noted[k])) as string
    await settle()
    const held = a.session?.token?.refreshToken as string
    expect(held).toBe(b.session?.token?.refreshToken)
    ;(g.localStorage as Storage).setItem(turns, JSON.stringify({ [short]: [3, 1] }))
    const other = new BroadcastChannel(`pwapp-auth:${key}`)
    let told = false
    other.addEventListener('message', (e) => {
      const m = (e as MessageEvent).data as { type: string }
      if (m.type !== 'ask' || told) return
      told = true
      other.postMessage({ type: 'rotated', from: held, to: 'two', turn: 2 })
      other.postMessage({ type: 'rotated', from: 'two', to: 'three', turn: 3 })
      other.postMessage({ type: 'have', id, turn: 3, token: 'three' })
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3_600_000)
    sent = []
    expect(await a.getAccessToken()).toBeDefined()
    expect(sent).toEqual(['three'])
    other.close()
  })
})

describe('the note of a sign-out', () => {
  const full = (): void => {
    const real = g.localStorage as Storage
    const kept = new Map<string, number>()
    for (let i = 0; i < real.length; i++) kept.set(real.key(i) as string, (real.getItem(real.key(i) as string) as string).length)
    // Full: nothing new, nothing longer than it was.
    g.localStorage = new Proxy(real, {
      get: (t, k) => (k === 'setItem' ? (key: string, v: string) => { if (v.length > (kept.get(key) ?? -1)) throw new DOMException('full', 'QuotaExceededError'); t.setItem(key, v) } : typeof t[k as keyof Storage] === 'function' ? (t[k as keyof Storage] as (...a: unknown[]) => unknown).bind(t) : t[k as keyof Storage]),
    })
  }
  it('has its room since the sign-in: a storage that filled up does not bring the person back', async () => {
    const auth = app()
    const a = await signIn(auth)
    const asleep = copyOf(g.sessionStorage as Storage)
    full()
    a.logout()
    g.sessionStorage = asleep
    expect((await load(auth)).bridge.session).toBeUndefined()
    expect([sent, went]).toEqual([[], []])
  })
  it('that is gone, or cannot be written at all, reads as signed out', async () => {
    const auth = app()
    const a = await signIn(auth)
    const asleep = copyOf(g.sessionStorage as Storage)
    const real = g.localStorage as Storage
    g.localStorage = new Proxy(real, { get: (t, k) => (k === 'setItem' ? () => { throw new DOMException('full', 'QuotaExceededError') } : (t[k as keyof Storage] as (...x: unknown[]) => unknown).bind(t)) })
    a.logout()
    g.sessionStorage = asleep
    expect((await load(auth)).bridge.session).toBeUndefined()
    expect([sent, went]).toEqual([[], []])
  })
  it('counts, so a clock set back undoes nothing', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    await load(auth)
    const tab = g.sessionStorage
    g.sessionStorage = memory()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() - 3_600_000)
    createAuthBridge(auth).logout()
    vi.useRealTimers()
    g.sessionStorage = tab
    expect((await comeBack(auth, went[0] as URL, 'code=c')).session).toBeUndefined()
  })
  it('is read when the page comes back out of the back/forward cache', async () => {
    const auth = app()
    const shown: ((e: unknown) => void)[] = []
    vi.stubGlobal('addEventListener', (type: string, run: (e: unknown) => void) => void (type === 'pageshow' && shown.push(run)))
    const a = await signIn(auth)
    const note = `pwapp_pkce_out:${authScopeKey(auth)}`
    // Another page of this tab signed out; this one was frozen and heard nothing.
    ;(g.localStorage as Storage).removeItem(note)
    for (const run of shown) run({ persisted: false })
    expect(a.session).toBeDefined()
    for (const run of shown) run({ persisted: true })
    expect(a.session).toBeUndefined()
    // What it knew before it slept is not written back: it names nobody who signed out meanwhile.
    expect([await a.getAccessToken(), (g.localStorage as Storage).getItem(note)]).toEqual([undefined, null])
  })
  it('made again after the storage was emptied brings nobody back', async () => {
    for (const next of ['ada', 'bob']) {
      const auth = app()
      const a = await signIn(auth)
      const asleep = copyOf(g.sessionStorage as Storage)
      a.logout()
      ;(g.localStorage as Storage).clear()
      person = next
      await signIn(auth)
      person = 'ada'
      g.sessionStorage = asleep
      expect((await load(auth)).bridge.session).toBeUndefined()
      expect([sent, went]).toEqual([[], []])
    }
  })
  it('names the last twenty: a sign-in ended before those is over too', async () => {
    const auth = app()
    const a = await signIn(auth)
    const asleep = copyOf(g.sessionStorage as Storage)
    a.logout()
    for (let i = 0; i < 20; i++) (await signIn(auth)).logout()
    g.sessionStorage = asleep
    expect((await load(auth)).bridge.session).toBeUndefined()
    expect([sent, went]).toEqual([[], []])
  })
  it('emptied by the app in the middle of a visit ends nothing, and the next page finds it again', async () => {
    const auth = app()
    const key = `pwapp_pkce_out:${authScopeKey(auth)}`
    const a = await signIn(auth)
    const before = (g.localStorage as Storage).getItem(key)
    ;(g.localStorage as Storage).clear()
    expect([await a.getAccessToken() !== undefined, a.session !== undefined]).toEqual([true, true])
    expect(JSON.parse((g.localStorage as Storage).getItem(key) ?? '{}')).toEqual(JSON.parse(before ?? ''))
    expect((await load(auth)).bridge.session).toBeDefined()
  })
  it('written back by a tab still open names the person who signed out', async () => {
    const auth = app()
    const key = `pwapp_pkce_out:${authScopeKey(auth)}`
    const a = await signIn(auth)
    const asleep = copyOf(g.sessionStorage as Storage)
    const b = createAuthBridge(auth)
    await b.init()
    a.logout()
    ;(g.localStorage as Storage).clear() // before the other tab has heard
    await vi.waitFor(() => expect(b.session).toBeUndefined())
    expect(await b.getAccessToken()).toBeUndefined()
    const note = JSON.parse((g.localStorage as Storage).getItem(key) ?? '{"of":[]}') as { of: string[] }
    expect(note.of).toHaveLength(1)
    g.sessionStorage = asleep
    expect((await load(auth)).bridge.session).toBeUndefined()
  })
})

describe('a renewal that answers for somebody else', () => {
  it('is refused, in a visit and at a page start, and ends the session', async () => {
    const auth = app()
    const a = await signIn(auth)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3_600_000)
    person = 'mallory'
    expect([await a.getAccessToken(), a.session, token(auth)]).toEqual([undefined, undefined, null])
    vi.useRealTimers()
    person = 'ada'
    await signIn(auth)
    person = 'mallory'
    const { bridge } = await load(auth)
    expect([bridge.session, token(auth), went]).toEqual([undefined, null, []])
  })
})

describe('a page that must not stay blank', () => {
  it('an address of two slashes comes back whole', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    g.location = { ...(g.location as object), pathname: '//plans/', search: '?q=1', hash: '' }
    const bridge = createAuthBridge(auth)
    void bridge.init()
    await vi.waitFor(() => expect(went).toHaveLength(1))
    const urls: string[] = []
    g.history = { replaceState: (_s: unknown, _t: string, url: string) => void urls.push(url) }
    expect((await comeBack(auth, went[0] as URL, 'code=c')).session).toBeDefined()
    expect(urls).toEqual(['https://app.example//plans/?q=1'])
  })
  it('init settles whatever goes wrong', async () => {
    const auth = app()
    await signIn(auth)
    g.history = { replaceState: () => { throw new DOMException('no', 'SecurityError') } }
    at('/?code=x&state=unknown')
    await expect(createAuthBridge(auth).init()).resolves.toBeUndefined()
    g.sessionStorage = new Proxy(memory(), { get: () => { throw new Error('denied') } })
    await expect(createAuthBridge(auth).init()).resolves.toBeUndefined()
  })
  /** The issuer answers when `answer` is called; the request it got is then done. */
  const slowly = (): { asked: () => number; answer: () => void } => {
    const waiting: (() => void)[] = []
    let asked = 0
    g.fetch = vi.fn(async (u: string, init: { signal: AbortSignal }) => {
      asked++
      const answer = await issuer(u, init as never) // used up at once, as a rotating issuer does
      await new Promise<void>((resolve, reject) => {
        waiting.push(resolve)
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
      return answer
    })
    return { asked: () => asked, answer: () => waiting.splice(0).forEach((run) => run()) }
  }

  it('a slow issuer: the page is drawn after ten seconds, its answer is taken when it comes', async () => {
    const auth = app()
    await signIn(auth)
    const slow = slowly()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = createAuthBridge(auth, { messages: ((id: string) => id) as never })
    let done = false
    void a.init().then(() => (done = true))
    await until(() => slow.asked() === 1)
    await vi.advanceTimersByTimeAsync(9000)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1100)
    await until(() => done)
    expect([done, a.session, a.lastError]).toEqual([true, undefined, 'bridge.issuerUnreachable'])
    slow.answer()
    await until(() => a.session !== undefined)
    expect([a.session !== undefined, a.lastError, slow.asked(), went]).toEqual([true, undefined, 1, []])
  })

  it('an issuer that answers a sign-in slowly: the page is drawn at its address, the person comes later', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    await load(auth)
    const slow = slowly()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let bridge: Awaited<ReturnType<typeof comeBack>> | undefined
    void comeBack(auth, went[0] as URL, 'code=c').then((b) => (bridge = b))
    await until(() => slow.asked() === 1)
    await vi.advanceTimersByTimeAsync(10_000)
    await until(() => bridge !== undefined)
    expect([bridge?.session, slow.asked()]).toEqual([undefined, 1])
    slow.answer()
    await until(() => bridge?.session !== undefined)
    expect(bridge?.session).toBeDefined()
  })

  /** A page back from the issuer whose code is being exchanged; `answer` lets the issuer's answer through. */
  const exchanging = async (auth: PwappAuth): Promise<{ bridge: AuthBridge; done: Promise<void>; answer: () => void }> => {
    createAuthBridge(auth).loginWithPkce()
    await vi.waitFor(() => expect(assigned).toHaveLength(1))
    const slow = slowly()
    at(`/?code=c&state=${(assigned.pop() as URL).searchParams.get('state')}`)
    const bridge = createAuthBridge(auth, { messages: ((id: string) => id) as never })
    const done = bridge.init()
    await vi.waitFor(() => expect(slow.asked()).toBe(1))
    g.fetch = vi.fn(issuer)
    return { bridge, done, answer: slow.answer }
  }

  it('a sign-in signed out of before its answer comes signs nobody in', async () => {
    const auth = app()
    const late = await exchanging(auth)
    late.bridge.logout()
    late.answer()
    await late.done
    expect([late.bridge.session, late.bridge.lastError, token(auth)]).toEqual([undefined, undefined, null])
    expect((await load(auth)).bridge.session).toBeUndefined()
  })

  it('a sign-in answered after somebody else signed in in the same tab leaves theirs alone', async () => {
    const auth = app()
    const late = await exchanging(auth)
    person = 'bob'
    await signIn(auth)
    const bobs = token(auth)
    late.answer()
    await late.done
    expect([late.bridge.session, late.bridge.lastError, token(auth)]).toEqual([undefined, undefined, bobs])
    expect((await load(auth)).bridge.session?.user?.id).toBe('bob')
  })

  it('a silent sign-in answered after somebody else signed in in the same tab leaves theirs alone', async () => {
    const auth = app()
    await signIn(auth)
    leaveDuringRenewal(auth)
    await load(auth)
    const slow = slowly()
    const late = comeBack(auth, went[0] as URL, 'code=c')
    await vi.waitFor(() => expect(slow.asked()).toBe(1))
    g.fetch = vi.fn(issuer)
    person = 'bob'
    await signIn(auth)
    const bobs = token(auth)
    slow.answer()
    expect([(await late).session, token(auth)]).toEqual([undefined, bobs])
  })

  it('a reload before the answer is the plain signed-out page: not the last person, no error, no silent try', async () => {
    const auth = app()
    await signIn(auth) // ada's token is kept
    person = 'bob'
    const late = await exchanging(auth)
    sent = []
    const { bridge } = await load(auth)
    expect([bridge.session, bridge.lastError, token(auth), sent, went]).toEqual([undefined, undefined, null, [], []])
    late.answer()
    await late.done
  })

  it('a refused exchange says so and leaves nothing of the sign-in', async () => {
    const auth = app()
    createAuthBridge(auth).loginWithPkce()
    await vi.waitFor(() => expect(assigned).toHaveLength(1))
    g.fetch = vi.fn(async () => answer(400, { error: 'invalid_grant' }))
    at(`/?code=c&state=${(assigned.pop() as URL).searchParams.get('state')}`)
    const bridge = createAuthBridge(auth, { messages: ((id: string) => id) as never })
    await bridge.init()
    expect([bridge.session, bridge.lastError, token(auth), (g.sessionStorage as Storage).getItem(`pwapp_pkce_signin:${authScopeKey(auth)}`)]).toEqual([undefined, 'bridge.exchangeFailed', null, null])
  })

  it('an issuer that hangs: given up after thirty seconds, the token kept, and the next tab has its turn', async () => {
    const auth = app()
    await signIn(auth)
    let hung = 0
    g.fetch = vi.fn((_u: string, init: { signal: AbortSignal }) => {
      hung++
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = createAuthBridge(auth)
    void a.init()
    await until(() => hung === 1)
    let free = false
    void navigator.locks.request('any', async () => void (free = true)) // runs once the bridge lets go of its turn
    await vi.advanceTimersByTimeAsync(29_000)
    expect(free).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    await until(() => free)
    expect([free, hung, token(auth)]).toEqual([true, 1, 't1'])
    vi.useRealTimers()
    g.fetch = vi.fn(issuer)
    expect((await load(auth)).bridge.session).toBeDefined()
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
