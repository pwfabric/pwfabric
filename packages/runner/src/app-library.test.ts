/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppLibrary, httpLibrarySource, type LibrarySource } from './app-library.js'
import { memoryAddress } from './address-adapters.js'
import { staticBlocks } from './block-registry.js'
import type { AppManifest, HostCapabilities } from './app-manifest.js'
import type { AuthBridge } from './auth.js'
import { resetRendererLoad } from './renderer.js'
import type { PWFabricGlobal } from './types.js'

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const man = (id: string, over: Partial<AppManifest> = {}): AppManifest => ({
  id,
  title: { tr: id, en: id },
  version: '1',
  engine: '3.15.0',
  entry: 'home',
  requires: { identity: 'oidc', scopes: ['Records.Read'], resources: ['https://api.example.com'] },
  blocks: [],
  signature: null,
  license: null,
  ...over,
})
const host: HostCapabilities = { identity: 'oidc', scopes: ['Records.Read'], consentable: [], server: false, engine: '3.15.0', blocks: [] }

function fake(apps: Record<string, AppManifest | 'broken'>): LibrarySource & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    list: async () => Object.keys(apps),
    read: async <T,>(id: string, path: string) => {
      reads.push(`${id}/${path}`)
      const a = apps[id]
      if (path === 'app.json') {
        if (a === 'broken') throw new Error('403')
        return a as unknown as T
      }
      if (path === 'pwpack/project.json')
        return { schemaVersion: '1.0.0', id, title: id, entrySurfaceId: 'home', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } } as T
      if (path === 'pwpack/surfaces/home.receipt.json') return { id: 'home', blocks: [] } as T
      throw new Error(`${path} → 404`)
    },
  }
}

beforeEach(() => {
  document.body.innerHTML = '<div id="t"></div>'
  win.PWFabric = { render: () => ({ update: () => undefined, unmount: () => undefined }), loadBlocks: async () => undefined }
})
afterEach(() => {
  delete win.PWFabric
  resetRendererLoad()
})

const parent = (): AuthBridge =>
  ({ session: undefined, lastError: undefined, init: async () => undefined, loginWithPkce: () => undefined, logout: () => undefined, getAccessToken: vi.fn(async () => 'tok'), getDoorToken: async () => undefined, subscribe: () => () => undefined }) as unknown as AuthBridge

const lib = (src: LibrarySource) => createAppLibrary({ source: src, blocks: staticBlocks([], {}), session: parent(), host, renderer: './e.js', address: memoryAddress('/') })

describe('createAppLibrary', () => {
  it('lists cards by order, skips hidden and unreadable folders, and carries the status', async () => {
    const entries = await lib(fake({ b: man('b', { order: 2 }), a: man('a', { order: 1 }), h: man('h', { visible: false }), x: 'broken', n: man('n', { order: 3, requires: { identity: 'oidc', server: true } }) })).entries()
    expect(entries.map((e) => e.manifest.id)).toEqual(['a', 'b', 'n'])
    expect(entries.map((e) => e.status)).toEqual(['opens', 'opens', 'unsupported-here'])
  })
  it('an audience hides the card from everyone outside it, and the app is not opened by its address either', async () => {
    const files = { a: man('a'), y: man('y', { audience: ['ed-admin', 'ed-content'] }) }
    const withGroups = (groups?: string[]) => createAppLibrary({ source: fake(files), blocks: staticBlocks([], {}), session: parent(), host: { ...host, ...(groups ? { groups } : {}) }, renderer: './e.js', address: memoryAddress('/') })
    expect((await withGroups().entries()).map((e) => e.manifest.id)).toEqual(['a'])
    expect((await withGroups(['g-members']).entries()).map((e) => e.manifest.id)).toEqual(['a'])
    expect((await withGroups(['ED-Content']).entries()).map((e) => e.manifest.id)).toEqual(['a', 'y'])
    expect(await withGroups(['g-members']).check('y')).toBe('no-access')
    expect(await withGroups(['ed-admin']).check('y')).toBe('opens')
    expect(await withGroups().check('nope')).toBe('missing')
    await expect(withGroups(['g-members']).open('y', { target: document.getElementById('t') as HTMLElement })).rejects.toThrow(/no-access/)
  })
  it('refuses to open an app that does not open here, and reads nothing of it', async () => {
    const src = fake({ n: man('n', { requires: { identity: 'oidc', server: true } }) })
    await expect(lib(src).open('n', { target: document.getElementById('t') as HTMLElement })).rejects.toThrow(/unsupported-here/)
    expect(src.reads.some((r) => r.startsWith('n/pwpack'))).toBe(false)
  })
  it('refuses an id that is not a plain folder name, before reading anything', async () => {
    const src = fake({ a: man('a') })
    for (const bad of ['../x', 'a/b', 'a\\b', '..', 'A', '']) await expect(lib(src).open(bad, { target: document.getElementById('t') as HTMLElement })).rejects.toThrow(/not an app id/)
    expect(src.reads).toEqual([])
  })
  it('opens an app under its folder', async () => {
    const src = fake({ a: man('a') })
    const inst = await lib(src).open('a', { target: document.getElementById('t') as HTMLElement })
    expect(src.reads).toContain('a/pwpack/project.json')
    expect(document.getElementById('t')?.getAttribute('data-pw-app')).toBe(inst.id)
    inst.unmount()
  })
})

describe('host settings', () => {
  const appearance = { scheme: () => 'dark' as const, subscribe: () => () => undefined }
  const openWith = async (hostSettings?: object) => {
    const source = fake({ a: man('a', hostSettings ? { host: hostSettings } : {}) })
    const library = createAppLibrary({ source, blocks: staticBlocks([], {}), session: parent(), host, renderer: './e.js', address: memoryAddress('/'), services: { hub: 1 }, appearance })
    const target = document.getElementById('t') as HTMLElement
    const inst = await library.open('a', { target })
    const theme = target.getAttribute('data-pw-theme')
    const services = (globalThis as { __pwfabric_host_of?: (e: Element) => { services: Record<string, unknown> } | null }).__pwfabric_host_of?.(target)?.services
    inst.unmount()
    return { theme, services }
  }
  it('an app that does not ask keeps its own design; the host\'s bell and account still replace its own', async () => {
    const r = await openWith()
    expect(r.theme).toBeNull()
    expect(r.services).toMatchObject({ hub: 1, embedded: { followTheme: false, followLanguage: false } })
  })
  it('an app that follows the theme gets the host\'s scheme on its own element', async () => {
    const r = await openWith({ followTheme: true })
    expect(r.theme).toBe('dark')
    expect(r.services).toMatchObject({ embedded: { followTheme: true, followLanguage: false } })
  })
})

describe('httpLibrarySource', () => {
  it('lists folders, reads under them and points media at the folder', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(u)
      const body = u.endsWith('?list') ? ['shop'] : { logo: 'pwpack/media/logo.svg', other: 'x' }
      return { ok: true, status: 200, json: async () => body }
    })
    const s = httpLibrarySource('http://h.example/pwapps')
    expect(await s.list()).toEqual(['shop'])
    expect(await s.read('shop', 'pwpack/surfaces/home.receipt.json')).toEqual({ logo: 'http://h.example/pwapps/shop/pwpack/media/logo.svg', other: 'x' })
    expect(calls).toEqual(['http://h.example/pwapps/?list', 'http://h.example/pwapps/shop/pwpack/surfaces/home.receipt.json'])
    vi.unstubAllGlobals()
  })
})

describe('one file per app', () => {
  const withBundle = (hash: string, bundleHash = hash) => {
    const src = fake({ a: man('a', { contentHash: hash } as Partial<AppManifest>) })
    const bundleReads: string[] = []
    const files = {
      'app.json': man('a', { contentHash: hash } as Partial<AppManifest>),
      'pwpack/project.json': { schemaVersion: '1.0.0', id: 'a', title: 'a', entrySurfaceId: 'home', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } },
      'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [] },
    }
    return { ...src, bundleReads, readBundle: async (id: string) => (bundleReads.push(id), { v: 1 as const, hash: bundleHash, files }) } satisfies LibrarySource & { reads: string[]; bundleReads: string[] }
  }
  it('reads each app.json and the folder list once for the cards, the check and the open', async () => {
    const src = fake({ a: man('a') })
    const l = lib(src)
    await l.entries()
    await l.check('a')
    const inst = await l.open('a', { target: document.getElementById('t') as HTMLElement })
    expect(src.reads.filter((r) => r === 'a/app.json')).toHaveLength(1)
    inst.unmount()
  })
  it('opens from the bundle: one request, none of the files it holds read on their own', async () => {
    const src = withBundle('h1')
    const inst = await lib(src).open('a', { target: document.getElementById('t') as HTMLElement })
    expect(src.bundleReads).toEqual(['a'])
    expect(src.reads).not.toContain('a/pwpack/project.json')
    expect(src.reads).not.toContain('a/pwpack/surfaces/home.receipt.json')
    inst.unmount()
  })
  it('a bundle that is not the version app.json names is not used: the files are read one by one', async () => {
    const src = withBundle('h1', 'other')
    const inst = await lib(src).open('a', { target: document.getElementById('t') as HTMLElement })
    expect(src.reads).toContain('a/pwpack/project.json')
    inst.unmount()
  })
  it('prefetch fetches the bundle once and never rejects', async () => {
    const src = withBundle('h1')
    const l = lib(src)
    l.prefetch('a')
    l.prefetch('a')
    l.prefetch('../x')
    await vi.waitFor(() => expect(src.bundleReads).toEqual(['a']))
  })
})
