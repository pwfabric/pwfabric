/**
 * @vitest-environment jsdom
 *
 * One tab, one person after another: nothing read for one is drawn, handed or
 * kept for the next, and the same person's renewed token changes nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addressTable } from '@pwfabric/contracts/app-locales'
import { mountApp } from './mount-app.js'
import { memoryAddress } from './address-adapters.js'
import { staticBlocks } from './block-registry.js'
import { resetRendererLoad } from './renderer.js'
import { readAppSession, writeAppSession } from './app-session.js'
import type { AuthBridge } from './auth.js'
import type { AppInstance, MountAppOptions } from './host-types.js'
import type { PWFabricGlobal } from './types.js'

type Files = Record<string, unknown>
interface Rows { get(key: string): unknown; set(key: string, entry: unknown): void }
interface Drawn { kind: 'render' | 'update'; options: Record<string, any>; blocks: Array<{ props?: { text?: string } }> }

const win = window as unknown as { PWFabric?: PWFabricGlobal }
const page = (id: string, text: string) => ({ id, title: id, blocks: [{ id: 't', type: 'text', props: { text } }] })
const later = (): string => new Date(Date.now() + 3_600_000).toISOString()

let draws: Drawn[]
let instances: AppInstance[]
/** Who the server answers: its files say whose they are. */
let reader: string
let asked: string[]
/** Holds back the files it names. */
let hold: { file: string; until: Promise<void> } | undefined

const files = (project: Record<string, unknown> = {}): Files => ({
  'project.json': {
    schemaVersion: '1.0.0',
    id: 'demo',
    title: 'Demo',
    entrySurfaceId: 'home',
    surfaceOrder: ['home', 'news'],
    surfaceReceiptFiles: { home: 'surfaces/home.json', news: 'surfaces/news.receipt.json' },
    ...project,
  },
  'surfaces/home.json': page('home', 'Home of {reader}'),
  'surfaces/news.receipt.json': page('news', 'News of {reader}'),
})
const door = (required: boolean): Files => ({
  ...files({ identity: { required, topology: 'app' } }),
  'auth.json': { provider: 'password', issuer: '', clientId: '', scopes: [], loginUrl: 'https://api.example.com/login', logoutUrl: 'https://api.example.com/logout' },
})

beforeEach(() => {
  ;[draws, instances, reader, asked, hold] = [[], [], 'nobody', [], undefined]
  document.body.innerHTML = '<div id="app"></div>'
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('scrollTo', () => undefined)
  win.PWFabric = {
    render: (_target, src, options) => {
      draws.push({ kind: 'render', options: options as Drawn['options'], blocks: (src as { surface: Drawn }).surface.blocks })
      return {
        update: (o: Record<string, unknown>) => void draws.push({ kind: 'update', options: o, blocks: (o['surface'] as Drawn).blocks }),
        unmount: () => undefined,
      }
    },
    loadBlocks: async () => undefined,
  }
})
afterEach(() => {
  for (const i of instances) i.unmount()
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const target = (): HTMLElement => document.getElementById('app') as HTMLElement
async function boot(of: Files, over: Partial<MountAppOptions> = {}, start = '/') {
  const address = memoryAddress(start)
  const inst = await mountApp({
    target: target(),
    source: {
      read: async <T,>(path: string): Promise<T> => {
        asked.push(path)
        const answered = JSON.stringify(of[path])?.replaceAll('{reader}', reader)
        if (hold?.file === path) await hold.until
        if (answered === undefined) throw new Error(`${path} → 404`)
        return JSON.parse(answered) as T
      },
    },
    blocks: staticBlocks([], {}),
    engines: async () => null,
    address,
    renderer: './embed.js',
    ...over,
  })
  instances.push(inst)
  return { inst, address }
}
const last = (): Drawn => draws.at(-1) as Drawn
const shown = (): Array<string | undefined> => last().blocks.map((b) => b.props?.text)
const rows = (): Rows => last().options['dataCache'] as Rows
const settle = (ms = 40): Promise<void> => new Promise((r) => setTimeout(r, ms))
const act = (type: string): void => last().options['identity'].onAction({ type, ...(type === 'auth:signIn' ? { method: 'password' } : {}) }, { values: { email: 'a@example.com', password: 'p' } })
const drawnAgain = async (what: () => void): Promise<void> => {
  const before = draws.length
  what()
  await vi.waitFor(() => expect(draws.length).toBeGreaterThan(before))
  await settle()
}

/** An issuer's bridge; `person(...)` is what a sign-in, a renewal or a sign-out does to it. */
function issuer(first?: { id: string; token: string; user?: string }) {
  const listeners = new Set<() => void>()
  const sessionOf = (s?: { id: string; token: string; user?: string }) =>
    s && { id: s.id, user: { id: s.user ?? '', email: '', displayName: '', roles: [], permissions: [], metadata: {} }, token: { accessToken: s.token }, metadata: {} }
  const bridge = {
    session: sessionOf(first) as unknown,
    lastError: undefined,
    init: async () => undefined,
    loginWithPkce: () => undefined,
    logout: () => undefined,
    getAccessToken: async () => 't',
    getDoorToken: async () => undefined,
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
  }
  return {
    bridge: bridge as unknown as AuthBridge,
    person: (s?: { id: string; token: string; user?: string }) => {
      bridge.session = sessionOf(s)
      for (const l of listeners) l()
    },
  }
}

describe('people whose tokens name nobody', () => {
  it('at the app\'s own door, one gets no rows of the other', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 'opaque-1', expiresAt: later() })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { token: 'opaque-2', expiresAt: later() } }) })))
    await boot(door(false))
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    rows().set('orders', 'of the first')
    expect(rows().get('orders')).toBe('of the first')
    await drawnAgain(() => act('auth:signIn'))
    expect(readAppSession(sessionStorage, 'demo')?.token).toBe('opaque-2')
    expect(rows().get('orders')).toBeUndefined()
  })

  it('at an issuer, one gets no rows of the other, and a renewed token clears nothing: the page stays, with what is typed', async () => {
    const { bridge, person } = issuer({ id: 's1', token: 'a' })
    await boot(files(), { session: bridge })
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    const kept = rows()
    kept.set('orders', 'of the first')
    const typed = Object.assign(document.createElement('input'), { value: 'half a word' })
    target().append(typed)
    person({ id: 's1', token: 'a-renewed' })
    await settle()
    expect(draws.filter((d) => d.kind === 'render')).toHaveLength(1)
    expect(target().contains(typed)).toBe(true)
    expect(kept.get('orders')).toBe('of the first')
    await drawnAgain(() => person({ id: 's2', token: 'b' }))
    expect(last().kind).toBe('render')
    expect(target().contains(typed)).toBe(false)
    expect(kept.get('orders')).toBeUndefined()
  })
})

describe('a session that ended while the tab was closed', () => {
  it('leaves no rows in the tab, also when the wall draws no page', async () => {
    const lasting = { token: 't1', expiresAt: later(), principal: { id: 'u1' } }
    writeAppSession(sessionStorage, 'demo', lasting)
    const { inst } = await boot(door(true))
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    rows().set('orders', 'SECRET-ROW')
    globalThis.dispatchEvent(new Event('pagehide'))
    await settle(400)
    const kept = (): boolean => Object.values({ ...sessionStorage }).some((v) => String(v).includes('SECRET-ROW'))
    expect(kept()).toBe(true)
    inst.unmount()
    writeAppSession(sessionStorage, 'demo', { ...lasting, expiresAt: new Date(Date.now() - 1000).toISOString() })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })))
    await boot(door(true))
    await settle(400)
    expect(kept()).toBe(false)
  })
})

describe('the app\'s own files', () => {
  it('a page warmed for one person is asked for again for the next', async () => {
    const { bridge, person } = issuer({ id: 's1', user: 'ada', token: 'a' })
    reader = 'Ada'
    const { address } = await boot(files(), { session: bridge })
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    const link = Object.assign(document.createElement('a'), { href: '/news' })
    target().append(link)
    link.dispatchEvent(new Event('pointerover', { bubbles: true }))
    link.dispatchEvent(new Event('focusin', { bubbles: true }))
    await vi.waitFor(() => expect(asked).toContain('surfaces/news.receipt.json'))
    reader = 'Bora'
    await drawnAgain(() => person({ id: 's2', user: 'bora', token: 'b' }))
    await drawnAgain(() => address.write('/news', 'push'))
    expect(shown()).toEqual(['News of Bora'])
  })

  it('the layout and the words are the next person\'s, not the last one\'s', async () => {
    const languages = { locales: ['en', 'de'], defaultLocale: 'en' }
    const of = files({ ...languages, locale: 'en', layoutReceiptFile: 'layout.json', addresses: addressTable(languages, ['home', 'news'], 'home', () => undefined).addresses })
    of['layout.json'] = { id: 'layout', blocks: [{ id: 'bar', type: 'text', props: { text: 'Bar of {reader}' } }, { type: 'pw:page' }] }
    of['messages/en.json'] = { hello: 'Hello {reader}' }
    of['messages/de.json'] = { hello: 'Hallo {reader}' }
    const { bridge, person } = issuer()
    await boot(of, { session: bridge })
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    expect(shown()).toContain('Bar of nobody')
    for (const name of ['Ada', 'Bora']) {
      reader = name
      await drawnAgain(() => person({ id: name, user: name, token: name }))
      expect(shown()).toContain(`Bar of ${name}`)
      expect(JSON.stringify(last().options['messages'])).toContain(`Hello ${name}`)
    }
  })
})

describe('a theme an administrator keeps in a library', () => {
  it('is read for each person, and worn only by those it is given to', async () => {
    const theme = (primary: string) => ({ theme: { colors: { primary } } })
    const of = files({ editPolicy: true })
    of['appearance.json'] = theme('#002046')
    of['edit-policy.json'] = { version: 1, source: { connection: 'lib', url: 'https://lib.example.com/{file}' }, files: { 'appearance.json': { paths: { 'theme.colors.primary': { format: 'color' } } } } }
    of['connections.json'] = { connections: [{ name: 'lib', config: { host: 'lib.example.com' } }] }
    vi.stubGlobal('fetch', vi.fn(async () => (reader === 'Ada' ? new Response(JSON.stringify(theme('#14532d'))) : new Response('', { status: 404 }))))
    const { bridge, person } = issuer({ id: 's1', user: 'ada', token: 'a' })
    ;(bridge as { getAccessToken: unknown }).getAccessToken = async () => `token-of-${reader}`
    reader = 'Ada'
    const { address } = await boot(of, { session: bridge })
    await vi.waitFor(() => expect(draws.length).toBeGreaterThan(0))
    await drawnAgain(() => address.write('/news', 'push'))
    const worn = (): string => JSON.stringify(last().options['appearance']).toLowerCase()
    expect(worn()).toContain('#14532d')
    reader = 'Bora'
    await drawnAgain(() => person({ id: 's2', user: 'bora', token: 'b' }))
    await drawnAgain(() => address.write('/', 'push'))
    expect(worn()).toContain('#002046')
    expect(worn()).not.toContain('#14532d')
  })
})

describe('an app file still on its way when somebody else signs in at the app\'s own door', () => {
  it('is not handed to them: the page is read again', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 't1', expiresAt: later(), principal: { id: 'u1' } })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { token: 't2', expiresAt: later(), principal: { id: 'u2' } } }) })))
    const of = door(false)
    ;(of['project.json'] as Record<string, unknown>)['editPolicy'] = true
    of['edit-policy.json'] = { version: 1, source: { connection: 'lib', url: 'https://lib.example.com/{file}' }, files: { 'surfaces/news.receipt.json': { paths: { 'blocks.*.props.text': { text: true } } } } }
    of['connections.json'] = { connections: [{ name: 'lib', config: {} }] }
    reader = 'Ada'
    const { address } = await boot(of)
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    let arrive = (): void => undefined
    hold = { file: 'surfaces/news.receipt.json', until: new Promise((r) => (arrive = r)) }
    address.write('/news', 'push')
    await vi.waitFor(() => expect(asked).toContain('surfaces/news.receipt.json'))
    reader = 'Bora'
    act('auth:signIn')
    await vi.waitFor(() => expect(readAppSession(sessionStorage, 'demo')?.token).toBe('t2'))
    await settle()
    arrive()
    await vi.waitFor(() => expect(draws.length).toBeGreaterThan(1))
    expect(shown()).toEqual(['News of Bora'])
  })
})

describe('a sign-out the gateway did not hear', () => {
  it('holds for the app opened alone and inside a host page: they have one cookie', async () => {
    const cookie = { data: { signedIn: true, token: 'left', expiresAt: later(), principal: { id: 'u1' } } }
    const heard = { now: true }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/_auth/session') ? { ok: true, status: 200, json: async () => cookie } : { ok: heard.now, status: 200, json: async () => ({}) })))
    const { inst } = await boot(door(false), { storageScope: 'library:https://lib.example#demo' })
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    expect(readAppSession(sessionStorage, 'library:https://lib.example#demo')?.token).toBe('left')
    heard.now = false
    await drawnAgain(() => act('auth:signOut'))
    inst.unmount()
    await boot(door(false), { page: { document } })
    await settle()
    expect(readAppSession(sessionStorage, 'demo')).toBeNull()
    expect(Object.keys({ ...localStorage })).toEqual([`pwapp_signed_out:${location.origin}/_auth/logout`])
  })
})

describe('signing out while a page is on its way', () => {
  it('that page is not drawn behind the wall', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 't1', expiresAt: later(), principal: { id: 'u1' } })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })))
    const { address } = await boot(door(true))
    await vi.waitFor(() => expect(draws).toHaveLength(1))
    let arrive = (): void => undefined
    hold = { file: 'surfaces/news.receipt.json', until: new Promise((r) => (arrive = r)) }
    address.write('/news', 'push')
    await vi.waitFor(() => expect(asked).toContain('surfaces/news.receipt.json'))
    act('auth:signOut')
    await vi.waitFor(() => expect(readAppSession(sessionStorage, 'demo')).toBeNull())
    await settle()
    arrive()
    await settle(100)
    expect(draws).toHaveLength(1)
    expect(target().hasAttribute('data-pw-navigating')).toBe(false)
  })
})
