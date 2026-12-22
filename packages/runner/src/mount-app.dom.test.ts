/**
 * @vitest-environment jsdom
 *
 * mountApp: two apps in one page, neither owning it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from './mount-app.js'
import { memoryAddress } from './address-adapters.js'
import { staticBlocks } from './block-registry.js'
import { hostOf, liveInstances } from './host-registry.js'
import { resetRendererLoad } from './renderer.js'
import type { AppSource } from './host-types.js'
import type { PWFabricGlobal } from './types.js'

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const appFiles = (id: string, title: string): Record<string, unknown> => ({
  'project.json': {
    schemaVersion: '1.0.0',
    id,
    title,
    entrySurfaceId: 'home',
    surfaceOrder: ['home', 'news'],
    surfaceReceiptFiles: { home: 'surfaces/home.receipt.json', news: 'surfaces/news.receipt.json' },
  },
  'surfaces/home.receipt.json': { id: 'home', title: 'Home', blocks: [{ id: 'h', type: 'text', props: { text: `${title} home` } }] },
  'surfaces/news.receipt.json': { id: 'news', title: 'News', blocks: [{ id: 'n', type: 'text', props: { text: `${title} news` } }] },
})

const source = (files: Record<string, unknown>): AppSource => ({
  read: async <T,>(path: string) => {
    if (!(path in files)) throw new Error(`${path} → 404`)
    return structuredClone(files[path]) as T
  },
})

let renders: { target: unknown; surface: { id?: string; blocks: Array<{ props?: { text?: string } }> } }[]

beforeEach(() => {
  renders = []
  document.body.innerHTML = '<div id="a"></div><div id="b"></div>'
  document.title = 'HOST TITLE'
  sessionStorage.clear()
  vi.stubGlobal('scrollTo', () => undefined)
  win.PWFabric = {
    render: (target, src) => {
      renders.push({ target, surface: (src as { surface: (typeof renders)[number]['surface'] }).surface })
      return { update: () => undefined, unmount: vi.fn() }
    },
    loadBlocks: async () => undefined,
  }
})
afterEach(() => {
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
})

const mount = (id: string, title: string, target: string, onTitle?: (t: string) => void, services?: Record<string, unknown>) =>
  mountApp({
    target: document.querySelector<HTMLElement>(target) as HTMLElement,
    source: source(appFiles(id, title)),
    blocks: staticBlocks([], {}),
    engines: async () => null,
    address: memoryAddress('/'),
    renderer: './embed.js',
    ...(onTitle ? { onTitle } : {}),
    ...(services ? { services } : {}),
  })

describe('mountApp', () => {
  it('two apps share one page without touching its title, location, base or html attributes', async () => {
    const href = location.href
    const attrs = [...document.documentElement.attributes].map((a) => a.name).sort()
    const titles: string[] = []
    const a = await mount('app-a', 'Alpha', '#a', (t) => titles.push(t))
    const b = await mount('app-b', 'Beta', '#b')
    await vi.waitFor(() => expect(renders.length).toBe(2))
    expect(document.title).toBe('HOST TITLE')
    expect(location.href).toBe(href)
    expect(document.querySelector('base')).toBeNull()
    expect([...document.documentElement.attributes].map((x) => x.name).sort()).toEqual(attrs)
    expect(titles.some((t) => t.includes('Alpha'))).toBe(true)
    expect(a.id).not.toBe(b.id)
    expect(document.querySelector('#a')?.getAttribute('data-pw-app')).toBe(a.id)
    // each drew into its own element
    expect(renders[0]?.target).toBe(document.querySelector('#a #pw-root'))
    expect(renders[1]?.target).toBe(document.querySelector('#b #pw-root'))
  })

  it('an embedded app draws its page as a surface of its own id, so its theme rules stay on it', async () => {
    // The dark palette is written under the surface's id; drawn without one,
    // an embedded app's dark rules matched the host's own surfaces too.
    const a = await mount('app-a', 'Alpha', '#a')
    const b = await mount('app-b', 'Beta', '#b')
    await vi.waitFor(() => expect(renders.length).toBe(2))
    expect(renders[0]?.surface.id).toBe(`pwapp-${a.id}`)
    expect(renders[1]?.surface.id).toBe(`pwapp-${b.id}`)
  })

  it('a block finds its own instance services, not the other one', async () => {
    await mount('app-a', 'Alpha', '#a', undefined, { who: 'a' })
    await mount('app-b', 'Beta', '#b', undefined, { who: 'b' })
    await vi.waitFor(() => expect(renders.length).toBe(2))
    const inner = (sel: string): HTMLElement => document.querySelector(`${sel} #pw-root`) as HTMLElement
    expect(hostOf(inner('#a'))?.services['who']).toBe('a')
    expect(hostOf(inner('#b'))?.services['who']).toBe('b')
  })

  it('does not publish the page-wide app files global', async () => {
    delete (globalThis as { __pwfabric_appfiles_io?: unknown }).__pwfabric_appfiles_io
    await mount('app-a', 'Alpha', '#a')
    expect((globalThis as { __pwfabric_appfiles_io?: unknown }).__pwfabric_appfiles_io).toBeUndefined()
  })

  it('after unmount the app tells the host nothing more (a late title does not reach it)', async () => {
    const titles: string[] = []
    const a = await mount('app-a', 'Alpha', '#a', (t) => titles.push(t))
    a.unmount()
    const seen = titles.length
    await new Promise((r) => setTimeout(r, 50))
    expect(titles.length).toBe(seen)
  })

  it('unmount removes the instance, its attribute and its content', async () => {
    const before = liveInstances()
    const a = await mount('app-a', 'Alpha', '#a')
    await vi.waitFor(() => expect(renders.length).toBe(1))
    expect(liveInstances()).toBe(before + 1)
    a.unmount()
    expect(liveInstances()).toBe(before)
    expect(document.querySelector('#a')?.hasAttribute('data-pw-app')).toBe(false)
    expect(document.querySelector('#a')?.childElementCount).toBe(0)
  })
})
