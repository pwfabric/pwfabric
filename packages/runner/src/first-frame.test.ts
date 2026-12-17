import { describe, expect, it } from 'vitest'
import {
  anchorPageOf,
  FIRST_FRAME_SESSION_UNKNOWN,
  FIRST_FRAME_USER,
  firstFrameAuthState,
  firstFrameDoorOf,
  firstFrameLocale,
  firstFrameOptions,
  pageBlocksOf,
  pageSurfaceOf,
} from './first-frame.js'
import { addressStateKeys, queryStateSeed } from './helpers.js'
import { runnerMessages } from './messages.js'
import type { PwappProject, SurfaceReceipt } from './types.js'

const project = (over: Partial<PwappProject> = {}): PwappProject =>
  ({ id: 'app', surfaceReceiptFiles: {home:'surfaces/home.receipt.json',dish:'surfaces/dish.receipt.json'}, surfaceOrder: ['home', 'dish'], entrySurfaceId: 'home', ...over }) as PwappProject

const receipt: SurfaceReceipt = {
  blocks: [
    { id: 'nav', type: 'navbar', props: { brand: 'Cafe' } },
    { id: 'go', type: 'link', props: { href: 'dish', label: '{{state.id}}' } },
  ],
  capabilities: [
    {
      capability: 'platform/persistence',
      config: { initialState: { tab: 'all' }, urlState: ['tab'], successRedirect: 'home' },
    },
  ],
} as unknown as SurfaceReceipt

const ctx = (user = FIRST_FRAME_USER) => ({
  entry: 'home',
  toHref: (k: string) => `#/${k}`,
  navigation: { navbar: { links: [{ label: 'Dish', href: 'dish' }] } },
  door: false,
  user,
  messages: runnerMessages(undefined),
})

describe('the first frame (pwapp-format §2.5)', () => {
  it('is the page as the runner draws it with nothing read from the address', () => {
    const first = pageSurfaceOf(receipt, 'home', new URLSearchParams(), ctx())
    // Hrefs in the router's form, the capabilities carried with their links rewritten.
    expect(JSON.stringify(first.blocks)).toContain('"#/dish"')
    const config = (first.capabilities[0] as { config: Record<string, unknown> }).config
    expect(config['initialState']).toEqual({ tab: 'all' })
    expect(config['successRedirect']).toBe('#/home')
  })

  it('an address that seeds the page gives a different surface — that visit is not the build’s first frame', () => {
    const seeded = pageSurfaceOf(receipt, 'home', new URLSearchParams('tab=new&id=3'), ctx())
    const config = (seeded.capabilities[0] as { config: Record<string, unknown> }).config
    expect(config['initialState']).toEqual({ tab: 'new', id: '3' })
    // What the shell's first-paint script checks: a key of this list in the query.
    expect(addressStateKeys(receipt).sort()).toEqual(['id', 'tab'])
    expect(Object.keys(queryStateSeed(receipt, new URLSearchParams('utm_source=x')))).toEqual([])
  })

  it('nobody is signed in, nothing is reported, and who the visitor is is not known yet (E-6)', () => {
    expect(firstFrameAuthState({ door: true, methods: ['password'], registration: 'open' })).toEqual({
      signedIn: false,
      user: null,
      methods: ['password'],
      registration: 'open',
      error: null,
      pending: true,
    })
    // An app with no way in has nobody to wait for.
    expect(firstFrameAuthState({ door: false, methods: [], registration: 'closed' })).not.toHaveProperty('pending')
    expect(FIRST_FRAME_USER).toBeNull()
  })

  it('draws the account control as unknown: not signed out, not a visitor, no words (the first frame never shows "Sign in")', () => {
    const nav = { navbar: { links: [] }, account: { placement: 'navbar' as const } }
    const accountOf = (over: Record<string, unknown>): unknown => {
      const blocks = pageBlocksOf(receipt.blocks, 'home', { ...ctx(), navigation: nav, door: true, ...over })
      return (blocks.find((b) => b.type === 'navbar')?.props as { account?: unknown } | undefined)?.account
    }
    expect(FIRST_FRAME_SESSION_UNKNOWN).toBe(true)
    expect(accountOf({ accountUnknown: FIRST_FRAME_SESSION_UNKNOWN })).toEqual({ state: 'unknown' })
    // The visit that knows the session draws it.
    expect(accountOf({})).toMatchObject({ state: 'signed-out', signInLabel: expect.any(String) })
    // No door: the slot stays empty either way.
    expect(accountOf({ door: false, accountUnknown: true })).toBeUndefined()
  })

  it('the door is the app’s declaration (project.json identity), never the deployment’s auth.json', () => {
    // conference-companion: a password door the build has no auth.json for.
    const declared = project({ identity: { required: false, topology: 'app', methods: ['alpha', 'password'], registration: 'closed', door: false } })
    expect(firstFrameDoorOf(declared)).toEqual({ door: true, methods: ['password', 'alpha'], registration: 'closed' })
    expect(firstFrameDoorOf(project({ identity: { required: true, topology: 'external' } }))).toEqual({
      door: true,
      methods: ['issuer'],
      registration: 'closed',
    })
    // Declared entry with no way in, and no identity at all.
    expect(firstFrameDoorOf(project({ identity: { required: false, topology: 'app', methods: [] } }))).toEqual({
      door: false,
      methods: [],
      registration: 'open',
    })
    expect(firstFrameDoorOf(project())).toEqual({ door: false, methods: [], registration: 'open' })
  })

  it('is written in the app’s locale, and in English when it names none (never the build machine’s)', () => {
    expect(firstFrameLocale(project({ locale: 'tr-TR' } as Partial<PwappProject>))).toBe('tr-TR')
    expect(firstFrameLocale(project())).toBe('en')
    // The visit's options keep the app's own (absent: the visitor's).
    const opts = firstFrameOptions({ project: project(), appearanceRef: undefined, receipt, entry: 'home', toHref: (k) => `#/${k}` })
    expect(opts['locale']).toBeUndefined()
    expect(opts['loadingStrategy']).toBe('immediate')
  })

  it('hands the app’s own icons to the blocks, the same in the build and the visit', () => {
    const icons = { qr: ['<rect width="5" height="5" x="3" y="3"/>'] }
    const opts = firstFrameOptions({ project: project({ icons } as Partial<PwappProject>), appearanceRef: undefined, receipt, entry: 'home', toHref: (k) => `#/${k}` })
    expect(opts['icons']).toBe(icons)
    expect(firstFrameOptions({ project: project(), appearanceRef: undefined, receipt, entry: 'home', toHref: (k) => `#/${k}` })['icons']).toBeUndefined()
  })

  it('a page that names its own appearance wears it; any other page wears the app’s', () => {
    const app = { config: { theme: { colors: { primary: '#18181b' } } } }
    const own = { config: { theme: { colors: { primary: '#b45309' } } } }
    const options = (r: SurfaceReceipt) => firstFrameOptions({ project: project(), appearanceRef: app, receipt: r, entry: 'home', toHref: (k) => `#/${k}` })
    expect(options({ ...receipt, appearance: own } as SurfaceReceipt)['appearance']).toEqual(own)
    expect(options(receipt)['appearance']).toBe(app)
    // A bare configuration is read as the app's is.
    expect(options({ ...receipt, appearance: own.config } as unknown as SurfaceReceipt)['appearance']).toEqual(own)
    // A name the build could not resolve and the runner does not know: the app's.
    expect(options({ ...receipt, appearance: { use: 'theme-unknown' } } as unknown as SurfaceReceipt)['appearance']).toBe(app)
  })
})

describe('the account control on the app’s own sign-in screen', () => {
  const withAccount = (user: Parameters<typeof ctx>[0], signInSurfaceId?: string) => ({
    ...ctx(user),
    navigation: { navbar: { links: [] }, account: { placement: 'navbar' as const } },
    door: true,
    ...(signInSurfaceId ? { signInSurfaceId } : {}),
  })
  const accountOf = (blocks: SurfaceReceipt['blocks']): unknown =>
    (blocks[0] as { props?: Record<string, unknown> }).props?.['account']

  it('is not injected there while no visitor is signed in: the form is the one way in', () => {
    const page = pageBlocksOf(receipt.blocks, 'signin', withAccount(null, 'signin'))
    expect(accountOf(page)).toBeUndefined()
  })

  it('is injected on every other page, and on the sign-in screen once someone is signed in (positive control)', () => {
    expect(accountOf(pageBlocksOf(receipt.blocks, 'home', withAccount(null, 'signin')))).toMatchObject({ state: 'signed-out' })
    expect(accountOf(pageBlocksOf(receipt.blocks, 'signin', withAccount({ name: 'Ada' }, 'signin')))).toMatchObject({ state: 'signed-in' })
    expect(accountOf(pageBlocksOf(receipt.blocks, 'signin', withAccount(null)))).toMatchObject({ state: 'signed-out' })
  })
})

describe('a fragment-only link on a page without an address (envelope §2.3, §3)', () => {
  const jump = { blocks: [{ id: 'skip', type: 'link', props: { href: '#main', label: 'Skip' } }] } as unknown as SurfaceReceipt
  const hrefOf = (blocks: SurfaceReceipt['blocks']): unknown => (blocks[0] as { props: { href: unknown } }).props.href
  const path = (lang?: string) => (k: string) => (lang ? `/${lang}/${k}/` : `/${k}/`)
  const pathCtx = (toHref: (k: string) => string) => ({ ...ctx(), toHref, notFoundSurfaceId: 'not-found', signInSurfaceId: 'signin' })

  it('a page writes it onto its own address, with and without a locale prefix', () => {
    expect(hrefOf(pageBlocksOf(jump.blocks, 'pricing', pathCtx(path())))).toBe('/pricing/#main')
    expect(hrefOf(pageBlocksOf(jump.blocks, 'pricing', pathCtx(path('de'))))).toBe('/de/pricing/#main')
  })

  it('the not-found page and the sign-in screen keep it a fragment: they are drawn at whatever address asked', () => {
    for (const toHref of [path(), path('de')]) {
      expect(hrefOf(pageBlocksOf(jump.blocks, 'not-found', pathCtx(toHref)))).toBe('#main')
      expect(hrefOf(pageBlocksOf(jump.blocks, 'signin', pathCtx(toHref)))).toBe('#main')
    }
  })

  it('the link writer a block draws through (`appHref`) follows the same rule', () => {
    const own = project({ notFoundSurfaceId: 'not-found' })
    const linkHref = (pageKey: string) =>
      firstFrameOptions({ project: own, appearanceRef: undefined, receipt: jump, entry: 'home', toHref: path(), pageKey })['linkHref'] as (h: string) => string
    expect(linkHref('pricing')('#main')).toBe('/pricing/#main')
    expect(linkHref('not-found')('#main')).toBe('#main')
  })

  it('anchorPageOf: the page itself, or none for a page that is no route', () => {
    expect(anchorPageOf('home', { notFoundSurfaceId: 'not-found' })).toBe('home')
    expect(anchorPageOf('not-found', { notFoundSurfaceId: 'not-found' })).toBeUndefined()
    expect(anchorPageOf('signin', { signInSurfaceId: 'signin' })).toBeUndefined()
    expect(anchorPageOf(undefined, {})).toBeUndefined()
  })
})
