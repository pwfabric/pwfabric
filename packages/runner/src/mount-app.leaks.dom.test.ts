/**
 * @vitest-environment jsdom
 *
 * mountApp releases what it takes: a page left is unmounted, and the window
 * and document listeners do not grow per page and are gone after unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from './mount-app.js'
import { hashAddress, pathAddress } from './address-adapters.js'
import { staticBlocks } from './block-registry.js'
import { resetRendererLoad } from './renderer.js'
import type { AppSource } from './host-types.js'
import type { PWFabricGlobal } from './types.js'

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const files: Record<string, unknown> = {
  'project.json': {
    schemaVersion: '1.0.0',
    id: 'leaks',
    title: 'Leaks',
    entrySurfaceId: 'home',
    surfaceOrder: ['home', 'news'],
    surfaceReceiptFiles: { home: 'surfaces/home.receipt.json', news: 'surfaces/news.receipt.json' },
  },
  'surfaces/home.receipt.json': { id: 'home', title: 'Home', blocks: [{ id: 'h', type: 'text', props: { text: 'home' } }] },
  'surfaces/news.receipt.json': { id: 'news', title: 'News', blocks: [{ id: 'n', type: 'text', props: { text: 'news' } }] },
}
const source: AppSource = {
  read: async <T,>(path: string) => {
    if (!(path in files)) throw new Error(`${path} → 404`)
    return structuredClone(files[path]) as T
  },
}

/** Open listeners per target and event type, from the add/remove calls. */
function spyListeners(): { count: () => number; byType: () => Record<string, number> } {
  const open = new Map<string, Set<unknown>>()
  const track = (target: EventTarget, label: string): void => {
    const add = target.addEventListener.bind(target)
    const remove = target.removeEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, fn: unknown, opts?: unknown) => {
      const key = `${label}:${type}`
      if (!open.has(key)) open.set(key, new Set())
      open.get(key)?.add(fn)
      add(type, fn as EventListener, opts as AddEventListenerOptions)
    })
    vi.spyOn(target, 'removeEventListener').mockImplementation((type: string, fn: unknown, opts?: unknown) => {
      open.get(`${label}:${type}`)?.delete(fn)
      remove(type, fn as EventListener, opts as EventListenerOptions)
    })
  }
  track(window, 'window')
  track(document, 'document')
  const byType = (): Record<string, number> => Object.fromEntries([...open].filter(([, s]) => s.size > 0).map(([k, s]) => [k, s.size]))
  return { byType, count: () => Object.values(byType()).reduce((a, b) => a + b, 0) }
}

let mounts: number
let unmounts: ReturnType<typeof vi.fn>

beforeEach(() => {
  mounts = 0
  unmounts = vi.fn()
  document.body.innerHTML = '<div id="a"></div>'
  history.replaceState(null, '', '/')
  sessionStorage.clear()
  vi.stubGlobal('scrollTo', () => undefined)
  win.PWFabric = {
    render: () => {
      mounts++
      return { update: () => undefined, unmount: unmounts }
    },
    loadBlocks: async () => undefined,
  }
})
afterEach(() => {
  delete win.PWFabric
  resetRendererLoad()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe.each([
  ['hash', () => hashAddress(), (key: string) => `#/${key}`],
  ['path', () => pathAddress(''), (key: string) => `/${key}`],
])('%s address: pages come and go', (_name, makeAddress, hrefOf) => {
  it('a page left is unmounted, listeners do not grow per page, and unmount returns them all', async () => {
    const spy = spyListeners()
    const before = spy.count()
    const address = makeAddress()
    const app = await mountApp({
      target: document.querySelector<HTMLElement>('#a') as HTMLElement,
      source,
      blocks: staticBlocks([], {}),
      engines: async () => null,
      address,
      renderer: './embed.js',
    })
    await vi.waitFor(() => expect(mounts).toBe(1))
    const afterFirst = spy.count()
    expect(afterFirst).toBeGreaterThan(before)

    const N = 6
    for (let i = 1; i <= N; i++) {
      address.write(hrefOf(i % 2 ? 'news' : 'home').replace(/^#/, ''), 'push')
      await vi.waitFor(() => expect(mounts).toBe(1 + i))
      // every page but the one on screen has been taken down
      expect(unmounts).toHaveBeenCalledTimes(i)
      expect(spy.count()).toBe(afterFirst)
    }

    app.unmount()
    await vi.waitFor(() => expect(unmounts).toHaveBeenCalledTimes(N + 1))
    expect(spy.byType()).toEqual({})
    expect(spy.count()).toBe(before)
  })
})

describe('address adapters', () => {
  it('hashAddress takes its window listeners away with the last subscriber and again on dispose', () => {
    const spy = spyListeners()
    const a = hashAddress()
    const off1 = a.subscribe(() => undefined)
    const off2 = a.subscribe(() => undefined)
    expect(spy.byType()).toEqual({ 'window:hashchange': 1, 'window:popstate': 1 })
    off1()
    expect(spy.count()).toBe(2)
    off2()
    expect(spy.count()).toBe(0)
    const seen = vi.fn()
    a.subscribe(seen)
    expect(spy.count()).toBe(2)
    a.dispose?.()
    expect(spy.count()).toBe(0)
    a.write('/x', 'push')
    expect(seen).not.toHaveBeenCalled()
  })
})
