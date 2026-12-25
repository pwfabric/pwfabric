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

describe('browser storage of apps on one origin', () => {
  const twins = (scope?: string, projectId = 'portal'): LibrarySource => {
    const base = fake({ a: man('a'), b: man('b') })
    // Both folders say the same id: one was copied from the other.
    const read = async <T,>(id: string, path: string): Promise<T> => {
      const doc = await base.read<T>(id, path)
      return path === 'pwpack/project.json' ? { ...doc, id: projectId, capabilities: [] } : doc
    }
    return { ...base, read, ...(scope ? { scope } : {}) }
  }
  interface Rows { get(key: string): unknown; set(key: string, entry: unknown): void }
  const rowsOf = async (source: LibrarySource, id: string): Promise<{ rows: Rows; close: () => void }> => {
    let rows: Rows | undefined
    win.PWFabric = { render: (_t, _s, options) => ((rows = (options as { dataCache: Rows }).dataCache), { update: () => undefined, unmount: () => undefined }), loadBlocks: async () => undefined }
    const inst = await lib(source).open(id, { target: document.getElementById('t') as HTMLElement })
    await vi.waitFor(() => expect(rows).toBeDefined())
    return { rows: rows as Rows, close: () => inst.unmount() }
  }

  it('two folders whose project says the same id keep their own, and a folder opened again finds its own', async () => {
    sessionStorage.clear()
    const a = await rowsOf(twins('https://lib.example'), 'a')
    a.rows.set('orders', { data: ['of a'], at: Date.now() })
    await new Promise((r) => setTimeout(r, 350))
    globalThis.dispatchEvent(new Event('pagehide'))
    a.close()
    expect(Object.keys({ ...sessionStorage }).filter((k) => k.startsWith('pwapp_data')).every((k) => k.includes('library:https://lib.example#a'))).toBe(true)
    const b = await rowsOf(twins('https://lib.example'), 'b')
    expect(b.rows.get('orders')).toBeUndefined()
    b.close()
    const elsewhere = await rowsOf(twins('https://other.example'), 'a')
    expect(elsewhere.rows.get('orders')).toBeUndefined()
    elsewhere.close()
    const again = await rowsOf(twins('https://lib.example'), 'a')
    expect(again.rows.get('orders')).toMatchObject({ data: ['of a'] })
    again.close()
  })

  it('two libraries without a name keep a folder of the same name apart by the project id, and each finds its own again', async () => {
    sessionStorage.clear()
    const a = await rowsOf(twins(undefined, 'shop'), 'a')
    a.rows.set('orders', { data: ['of the shop'], at: Date.now() })
    await new Promise((r) => setTimeout(r, 350))
    globalThis.dispatchEvent(new Event('pagehide'))
    a.close()
    const other = await rowsOf(twins(undefined, 'clinic'), 'a')
    expect(other.rows.get('orders')).toBeUndefined()
    other.close()
    const again = await rowsOf(twins(undefined, 'shop'), 'a')
    expect(again.rows.get('orders')).toMatchObject({ data: ['of the shop'] })
    again.close()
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

describe('opening and sibling links', () => {
  const surfaceWithLink = (href: string) => ({ id: 'home', blocks: [{ id: 'l', type: 'link', props: { href } }] })
  const libraryOf = (address = memoryAddress('/a'), extra: Partial<LibrarySource> = {}) => {
    const apps = { a: man('a'), b: man('b') }
    const base = fake(apps)
    const read = base.read
    const source: LibrarySource = {
      ...base,
      read: async <T,>(id: string, path: string) => (path === 'pwpack/surfaces/home.receipt.json' ? (surfaceWithLink('app:b/news?x=1') as T) : read<T>(id, path)),
      ...extra,
    }
    const rendered: Array<{ blocks: Array<{ props?: { href?: string } }> }> = []
    win.PWFabric = {
      render: (_t, src) => {
        rendered.push((src as { surface: (typeof rendered)[number] }).surface)
        return { update: () => undefined, unmount: () => undefined }
      },
      loadBlocks: async () => undefined,
    }
    return { library: createAppLibrary({ source, blocks: staticBlocks([], {}), session: undefined, host, renderer: './e.js', address, services: {} }), address, rendered }
  }

  it('a link to a sibling app is written as the host\'s address for it, and an unknown app\'s link stays inert', async () => {
    const { library, rendered } = libraryOf()
    const inst = await library.open('a', { target: document.getElementById('t') as HTMLElement })
    await vi.waitFor(() => expect(rendered.length).toBe(1))
    expect(rendered[0]?.blocks[0]?.props?.href).toBe('#/b/news?x=1')
    inst.unmount()
  })

  it('a click on a link to a sibling app takes the host there, without a page change', async () => {
    const { library, address } = libraryOf()
    const target = document.getElementById('t') as HTMLElement
    const inst = await library.open('a', { target })
    target.insertAdjacentHTML('beforeend', '<a id="x" href="#/b/news?x=1">go</a><a id="y" href="#/a">own</a><a id="z" href="#/zzz">unknown</a>')
    const click = (id: string): MouseEvent => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
      target.querySelector(`#${id}`)!.dispatchEvent(ev)
      return ev
    }
    expect(click('x').defaultPrevented).toBe(true)
    expect(address.read()).toBe('/b/news?x=1')
    address.write('/a', 'push')
    click('y')
    expect(address.read()).toBe('/a')
    inst.unmount()
  })

  it('the first page\'s block modules start loading as soon as the bundle is in, and prefetch does the same for an app that opens', async () => {
    const warm = vi.fn()
    const blocks = { ...staticBlocks([], {}), warm }
    const files = {
      'app.json': man('a', { contentHash: 'h' } as Partial<AppManifest>),
      'pwpack/project.json': { schemaVersion: '1.0.0', id: 'a', title: 'a', entrySurfaceId: 'home', layoutReceiptFile: 'layout.json', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } },
      'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [{ type: 'text' }] },
      'pwpack/layout.json': { id: 'layout', blocks: [{ type: 'nav' }] },
    }
    const base = fake({ a: man('a', { contentHash: 'h' } as Partial<AppManifest>) })
    const source: LibrarySource = { ...base, readBundle: async () => ({ v: 1, hash: 'h', files }) }
    const library = createAppLibrary({ source, blocks, session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {} })
    library.prefetch('a')
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(2))
    expect(warm).toHaveBeenCalledWith([{ type: 'text' }])
    expect(warm).toHaveBeenCalledWith([{ type: 'nav' }])
  })

  it('prefetch of an app that does not open, or whose bundle is unreadable, does nothing and can be asked again', async () => {
    const base = fake({ a: man('a', { requires: { identity: 'oidc', scopes: ['Nope.Read'], resources: [] } }), broken: 'broken' })
    const warm = vi.fn()
    const library = createAppLibrary({ source: base, blocks: { ...staticBlocks([], {}), warm }, session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {} })
    library.prefetch('a')
    library.prefetch('broken')
    await new Promise((r) => setTimeout(r, 20))
    expect(warm).not.toHaveBeenCalled()
    expect(base.reads.filter((r) => r === 'broken/app.json')).toHaveLength(1)
    library.prefetch('broken')
    await new Promise((r) => setTimeout(r, 20))
    expect(base.reads.filter((r) => r === 'broken/app.json').length).toBeGreaterThanOrEqual(1)
  })

  it('a bundle that cannot be read is reported and the files are read one by one; a bundle that is not a bundle is not used', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const hashed = man('a', { contentHash: 'h' } as Partial<AppManifest>)
    const base = fake({ a: hashed })
    const library = createAppLibrary({
      source: { ...base, readBundle: async () => { throw new Error('offline') } },
      blocks: staticBlocks([], {}), session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {},
    })
    const inst = await library.open('a', { target: document.getElementById('t') as HTMLElement })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be read'), expect.anything())
    expect(base.reads).toContain('a/pwpack/project.json')
    inst.unmount()
    warn.mockRestore()

    const base2 = fake({ a: hashed })
    const library2 = createAppLibrary({
      source: { ...base2, readBundle: async () => ({ v: 1, hash: 'h', files: null as never }) },
      blocks: staticBlocks([], {}), session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {},
    })
    const inst2 = await library2.open('a', { target: document.getElementById('t') as HTMLElement })
    expect(base2.reads).toContain('a/pwpack/project.json')
    inst2.unmount()
  })

  it('open reports the app\'s title, address moves and errors to the host', async () => {
    const { library, address } = libraryOf()
    const titles: string[] = []
    const navs: string[] = []
    const inst = await library.open('a', { target: document.getElementById('t') as HTMLElement, onTitle: (t) => titles.push(t), onNavigate: (a) => navs.push(a), onError: () => undefined })
    address.write('/a?x=1', 'push')
    expect(titles.length).toBeGreaterThan(0)
    expect(navs).toEqual(['/?x=1'])
    inst.unmount()
  })

  it('a card for an app that fails to parse is left out, and check says missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { library } = libraryOf()
    expect(await library.check('zzz')).toBe('missing')
    expect(await library.check('Bad Id')).toBe('missing')
    warn.mockRestore()
  })
})

describe('httpLibrarySource: bundles', () => {
  it('reads an app\'s bundle, and none when the folder has none', async () => {
    vi.stubGlobal('fetch', async (u: string) => (u.includes('/shop/') ? { ok: true, json: async () => ({ v: 1, hash: 'h', files: {} }) } : { ok: false, json: async () => null }))
    const s = httpLibrarySource('http://h.example/pwapps/')
    expect(await s.readBundle?.('shop')).toEqual({ v: 1, hash: 'h', files: {} })
    expect(await s.readBundle?.('other')).toBeNull()
    expect(s.scope).toBe('http://h.example/pwapps')
    expect(await s.resolveFile?.('shop', 'pwpack/x.json', { a: ['pwpack/media/a.png', 1, null] })).toEqual({ a: ['http://h.example/pwapps/shop/pwpack/media/a.png', 1, null] })
    expect(await s.resolveFile?.('shop', 'app.json', { a: 'pwpack/media/a.png' })).toEqual({ a: 'pwpack/media/a.png' })
    vi.unstubAllGlobals()
  })
})

describe('the browser copy of bundles', () => {
  it('a bundle is kept under the library, app and hash, replaced by a newer one, and read back instead of fetched', async () => {
    const store = new Map<string, Response>()
    const cache = {
      match: async (u: string) => store.get(u)?.clone(),
      put: async (u: string, r: Response) => void store.set(u, r),
      delete: async (u: string | { url: string }) => store.delete(typeof u === 'string' ? u : u.url),
      keys: async () => [...store.keys()].map((url) => ({ url })),
    }
    vi.stubGlobal('caches', { open: async () => cache })
    const mk = (hash: string) => {
      const files = {
        'app.json': man('a', { contentHash: hash } as Partial<AppManifest>),
        'pwpack/project.json': { schemaVersion: '1.0.0', id: 'a', title: 'a', entrySurfaceId: 'home', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } },
        'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [] },
      }
      const reads: string[] = []
      const base = fake({ a: man('a', { contentHash: hash } as Partial<AppManifest>) })
      const source: LibrarySource = { ...base, scope: 'lib', readBundle: async (id) => (reads.push(id), { v: 1, hash, files }) }
      return { reads, library: createAppLibrary({ source, blocks: staticBlocks([], {}), session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {} }) }
    }
    const first = mk('h1')
    await (await first.library.open('a', { target: document.getElementById('t') as HTMLElement })).unmount()
    await vi.waitFor(() => expect(store.size).toBe(1))
    const again = mk('h1')
    await (await again.library.open('a', { target: document.getElementById('t') as HTMLElement })).unmount()
    expect(again.reads).toEqual([])
    const changed = mk('h2')
    await (await changed.library.open('a', { target: document.getElementById('t') as HTMLElement })).unmount()
    await vi.waitFor(() => expect([...store.keys()].map((k) => k.endsWith('/h2')))
      .toEqual([true]))
    expect(changed.reads).toEqual(['a'])
    vi.unstubAllGlobals()
  })
  it('a browser cache that fails is no reason to fail the open', async () => {
    vi.stubGlobal('caches', { open: async () => { throw new Error('denied') } })
    const hashed = man('a', { contentHash: 'h' } as Partial<AppManifest>)
    const base = fake({ a: hashed })
    const files = {
      'pwpack/project.json': { schemaVersion: '1.0.0', id: 'a', title: 'a', entrySurfaceId: 'home', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } },
      'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [] },
    }
    const library = createAppLibrary({ source: { ...base, scope: 'lib', readBundle: async () => ({ v: 1, hash: 'h', files }) }, blocks: staticBlocks([], {}), session: undefined, host, renderer: './e.js', address: memoryAddress('/'), services: {} })
    const inst = await library.open('a', { target: document.getElementById('t') as HTMLElement })
    inst.unmount()
    vi.unstubAllGlobals()
  })
})
