/**
 * @vitest-environment jsdom
 *
 * runApp end to end, with a fake renderer: what the runner hands
 * `window.PWFabric.render` (and a kept mount's `update`).
 *
 * WHY. In 3.10 the runner meant to hand the renderer the visitor's session
 * store (`sessionState` keys) as `session`, but a `session` in scope there —
 * the sign-in session — took its place, so every page got `undefined` and
 * the basket was lost between pages. Unit tests of the session store and of
 * the renderer each passed; only the path between them was wrong. This test
 * runs that path: the real runApp, the real envelope loading and routing,
 * and a renderer that only records its options.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runApp } from './run-app.js'
import { resetRendererLoad } from './renderer.js'
import type { PWFabricGlobal } from './types.js'

type Options = Record<string, unknown>

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const files: Record<string, unknown> = {
  'pwpack/project.json': {
    schemaVersion: '1.0.0',
    id: 'basket-app',
    title: 'Basket',
    entrySurfaceId: 'home',
    surfaceOrder: ['home', 'cart', 'product'],
    surfaceReceiptFiles: { home: 'surfaces/home.receipt.json', cart: 'surfaces/cart.receipt.json', product: 'surfaces/product.receipt.json' },
    layoutReceiptFile: 'layout.receipt.json',
  },
  'pwpack/layout.receipt.json': {
    blocks: [{ id: 'frame', type: 'container', children: [{ id: 'bar', type: 'text', props: { text: 'Bar' } }, { type: 'pw:page' }] }],
  },
  'pwpack/surfaces/home.receipt.json': {
    id: 'home',
    blocks: [{ id: 'h', type: 'text', props: { text: 'Home' } }],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { cart: [] }, sessionState: ['cart'] } }],
  },
  'pwpack/surfaces/cart.receipt.json': {
    id: 'cart',
    blocks: [{ id: 'c', type: 'text', props: { text: 'Cart' } }],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { cart: [] }, sessionState: ['cart'] } }],
  },
  'pwpack/surfaces/product.receipt.json': {
    id: 'product',
    blocks: [{ id: 'p', type: 'text', props: { text: '{{state.id}}' } }],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { id: '', qty: 1 } } }],
  },
  'blocks/manifest.json': [],
}

let renders: { target: unknown; options: Options }[]
let updates: Options[]
/** Every draw in order, a fresh render's options or a kept mount's update. */
let draws: Options[]

beforeEach(() => {
  renders = []
  updates = []
  draws = []
  document.body.innerHTML = '<div id="root"></div>'
  window.location.hash = ''
  sessionStorage.clear()
  // jsdom draws nothing, so it scrolls nothing.
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const path = new URL(String(input), document.baseURI).pathname.replace(/^\/+/, '')
      const body = files[path]
      return body === undefined
        ? { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}), text: async () => '' }
        : { ok: true, status: 200, statusText: 'OK', json: async () => structuredClone(body), text: async () => JSON.stringify(body) }
    })
  )
  win.PWFabric = {
    render: (target, _source, options) => {
      renders.push({ target, options })
      draws.push(options)
      return { update: (o: Options) => (updates.push(o), draws.push(o)), unmount: () => undefined }
    },
    loadBlocks: async () => undefined,
  }
})

afterEach(() => {
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
})

/** The options of the last draw, whether a fresh render or a kept mount's update. */
const lastOptions = (): Options | undefined => draws.at(-1)

const isSessionStore = (v: unknown): v is { read: () => Record<string, unknown>; write: (c: Record<string, unknown>) => void } =>
  typeof v === 'object' && v !== null && typeof (v as { read?: unknown }).read === 'function' && typeof (v as { write?: unknown }).write === 'function'

describe('runApp hands the renderer what a page needs', () => {
  it('the session store (read/write) and the address, on the first page and the next', async () => {
    await runApp({ source: './pwpack', blocks: './blocks/', renderer: './assets/embed.js', mount: '#root' })
    await vi.waitFor(() => expect(renders.length).toBeGreaterThan(0))

    const first = lastOptions() as Options
    expect(isSessionStore(first['session'])).toBe(true)
    const address = first['address'] as { query?: unknown; writeQuery?: unknown; notFound?: unknown }
    expect(typeof address?.query).toBe('function')
    expect(typeof address?.writeQuery).toBe('function')
    expect(typeof address?.notFound).toBe('function')

    // It is the tab's store for this app: what a page writes, the next reads.
    const session = first['session'] as { read: () => Record<string, unknown>; write: (c: Record<string, unknown>) => void }
    session.write({ cart: [{ id: 'tea' }] })
    expect(JSON.parse(sessionStorage.getItem('pwapp_state:basket-app') ?? '{}')).toEqual({ cart: [{ id: 'tea' }] })

    // On to another page in the layout (a kept mount's update, or a fresh render).
    const drawn = renders.length + updates.length
    window.location.hash = '#/cart'
    await vi.waitFor(() => expect(renders.length + updates.length).toBeGreaterThan(drawn))
    const next = lastOptions() as Options
    expect(updates.length + renders.length).toBe(drawn + 1)
    expect((next['surface'] as { blocks?: unknown[] } | undefined)?.blocks).toBeDefined()
    expect(isSessionStore(next['session'])).toBe(true)
    expect((next['session'] as { read: () => Record<string, unknown> }).read()).toEqual({ cart: [{ id: 'tea' }] })
    expect(typeof (next['address'] as { query?: unknown })?.query).toBe('function')
  })

  it('another record on the same page is a new page: its state starts from the seeds (pageKey changes with the address seed)', async () => {
    window.location.hash = '#/product?id=a'
    await runApp({ source: './pwpack', blocks: './blocks/', renderer: './assets/embed.js', mount: '#root' })
    await vi.waitFor(() => expect(renders.length).toBeGreaterThan(0))
    const first = lastOptions()?.['pageKey']
    expect(typeof first).toBe('string')

    // A query key the page does not read is not another page: nothing is drawn again.
    await new Promise((r) => setTimeout(r, 50))
    let drawn = renders.length + updates.length
    window.location.hash = '#/product?id=a&utm_source=x'
    await new Promise((r) => setTimeout(r, 50))
    expect(renders.length + updates.length).toBe(drawn)

    // Another record: drawn again under another page key, so the renderer drops
    // the state the visitor left on the first one (a chosen size, a quantity).
    const updatesBefore = updates.length
    window.location.hash = '#/product?id=b'
    await vi.waitFor(() => expect(renders.length + updates.length).toBeGreaterThan(drawn))
    // Drawn anew, not as a kept mount's update: the blocks keep no state of their own either.
    expect(updates.length).toBe(updatesBefore)
    const second = lastOptions()?.['pageKey']
    expect(typeof second).toBe('string')
    expect(second).not.toBe(first)

    // And back to the first record: its own key again.
    drawn = renders.length + updates.length
    window.location.hash = '#/product?id=a'
    await vi.waitFor(() => expect(renders.length + updates.length).toBeGreaterThan(drawn))
    expect(lastOptions()?.['pageKey']).toBe(first)
  })
})
