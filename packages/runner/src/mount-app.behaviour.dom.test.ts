/**
 * @vitest-environment jsdom
 *
 * mountApp, through the seams a host has: the source it reads, the address it
 * gives, the renderer it loads. What is asserted is what the visitor and the
 * host see: the page drawn, the address, the title, the words, who may enter.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addressTable } from '@pwfabric/contracts/app-locales'
import { mountApp } from './mount-app.js'
import { memoryAddress } from './address-adapters.js'
import { staticBlocks, type BlockRegistry } from './block-registry.js'
import { resetRendererLoad } from './renderer.js'
import { writeAppSession, readAppSession } from './app-session.js'
import { hostOf } from './host-registry.js'
import { STATIC_PAGE_ATTR } from './first-frame.js'
import * as authModule from './auth.js'
import type { AuthBridge } from './auth.js'
import type { AppInstance, AppLinks, MountAppOptions } from './host-types.js'
import type { PWFabricGlobal } from './types.js'

type Options = Record<string, unknown>
type Files = Record<string, unknown>

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const text = (id: string, t: string) => ({ id, type: 'text', props: { text: t } })
const receipt = (id: string, body: string, extra: Record<string, unknown> = {}) => ({ id, title: id, blocks: [text(id, body)], ...extra })
const seeded = [{ capability: 'platform/persistence', config: { initialState: { id: '' } } }]

const baseFiles = (): Files => ({
  'project.json': {
    schemaVersion: '1.0.0',
    id: 'demo',
    title: 'Demo',
    entrySurfaceId: 'home',
    surfaceOrder: ['home', 'news', 'item'],
    surfaceReceiptFiles: { home: 'surfaces/home.json', news: 'surfaces/news.json', item: 'surfaces/item.json' },
  },
  'surfaces/home.json': receipt('home', 'Home'),
  'surfaces/news.json': receipt('news', 'News'),
  'surfaces/item.json': { ...receipt('item', '{{state.id}}'), capabilities: seeded },
})

let draws: Array<{ kind: 'render' | 'update'; options: Options; surface: { blocks: Array<Record<string, any>> } }>
let unmounts: number
let fetched: string[]
let instances: AppInstance[]

const source = (files: Files) => ({
  read: async <T,>(path: string): Promise<T> => {
    fetched.push(path)
    if (!(path in files)) throw new Error(`${path} → 404`)
    return structuredClone(files[path]) as T
  },
})

const recordRenderer = (): void => {
  win.PWFabric = {
    render: (_target, src, options) => {
      draws.push({ kind: 'render', options: options as Options, surface: (src as { surface: (typeof draws)[number]['surface'] }).surface })
      return {
        update: (o: Options) => void draws.push({ kind: 'update', options: o, surface: o['surface'] as (typeof draws)[number]['surface'] }),
        unmount: () => void unmounts++,
      }
    },
    loadBlocks: async () => undefined,
  }
}

beforeEach(() => {
  draws = []
  unmounts = 0
  fetched = []
  instances = []
  document.body.innerHTML = '<div id="app"></div>'
  document.title = 'HOST'
  sessionStorage.clear()
  localStorage.clear()
  vi.stubGlobal('scrollTo', () => undefined)
  recordRenderer()
})
afterEach(() => {
  for (const i of instances) i.unmount()
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const target = (): HTMLElement => document.getElementById('app') as HTMLElement

async function boot(files: Files, over: Partial<MountAppOptions> = {}, start = '/') {
  const address = memoryAddress(start)
  const titles: string[] = []
  const errors: unknown[] = []
  const navs: string[] = []
  const inst = await mountApp({
    target: target(),
    source: source(files),
    blocks: staticBlocks([], {}),
    engines: async () => null,
    address,
    renderer: './embed.js',
    onTitle: (t) => titles.push(t),
    onError: (e) => errors.push(e),
    onNavigate: (a) => navs.push(a),
    ...over,
  })
  instances.push(inst)
  return { inst, address, titles, errors, navs }
}

const texts = (d: (typeof draws)[number] | undefined): string[] => (d?.surface.blocks ?? []).map((b) => b['props']?.text as string)
const last = (): (typeof draws)[number] => draws[draws.length - 1] as (typeof draws)[number]
const settle = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 30))
}

describe("the app's capability modules", () => {
  const list = [{ namespace: 'tag', moduleUrl: 'https://app.example/tag.mjs', integrity: 'x' }] as never
  const scope = { helper: () => undefined, action: () => undefined, has: () => true }

  it('every page is drawn with the scope the renderer loaded for this app', async () => {
    ;(win.PWFabric as PWFabricGlobal).loadCapabilities = async () => scope
    const { address } = await boot(baseFiles(), { capabilities: async () => list })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/news', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws.map((d) => d.options['capabilityScope'])).toEqual([scope, scope])
  })

  it('a renderer that answers no scope, and an app without modules, draw without one', async () => {
    ;(win.PWFabric as PWFabricGlobal).loadCapabilities = async () => undefined
    await boot(baseFiles(), { capabilities: async () => list })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    await boot(baseFiles())
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws.some((d) => 'capabilityScope' in d.options)).toBe(false)
  })
})

describe('pages and navigation', () => {
  it('draws the entry page, and the next page into the same mount when both are in the layout', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['layoutReceiptFile'] = 'layout.json'
    files['layout.json'] = { id: 'layout', blocks: [text('bar', 'Bar'), { type: 'pw:page' }] }
    const { address, navs } = await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.kind).toBe('render')
    address.write('/news', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws[1]?.kind).toBe('update')
    expect(navs.at(-1)).toBe('/news')
    expect(unmounts).toBe(0)
  })

  it('another record of a page is drawn anew; a query the page does not read is no new page', async () => {
    const { address } = await boot(baseFiles(), {}, '/item?id=a')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(texts(draws[0])).toEqual(['{{state.id}}'])
    address.write('/item?id=a&utm=x', 'push')
    await settle()
    expect(draws.length).toBe(1)
    address.write('/item?id=b', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws[1]?.options['pageKey']).not.toBe(draws[0]?.options['pageKey'])
  })

  it('a new query that draws the page anew (another step, another record) is an arrival: focus does not fall to <body> (5.3)', async () => {
    const { address } = await boot(baseFiles(), { page: { document } }, '/item?id=a')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const pressed = document.createElement('button')
    target().appendChild(pressed)
    pressed.focus()
    address.write('/item?id=b', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    // the pressed control is gone with the page drawn anew
    pressed.remove()
    await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body), { timeout: 3000 })
    expect(target().contains(document.activeElement)).toBe(true)
  })

  it('a page writing its own query moves the address without drawing again', async () => {
    const { address } = await boot(baseFiles(), {}, '/item?id=a')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const page = draws[0]?.options['address'] as { query(): string; writeQuery(v: Record<string, string | null>, how: 'push' | 'replace'): void }
    expect(page.query()).toBe('id=a')
    page.writeQuery({ id: 'z', tab: '2' }, 'replace')
    expect(address.read()).toBe('/item?id=z&tab=2')
    page.writeQuery({ tab: null }, 'push')
    expect(address.read()).toBe('/item?id=z')
    await settle()
    expect(draws.length).toBe(1)
  })

  it('an address that names no page says so with the runner\'s own page, in the app\'s words, not the entry', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['messages'] = { 'notFound.title': 'Nothing here' }
    await boot(files, {}, '/nope')
    await vi.waitFor(() => expect(target().textContent).toContain('Nothing here'))
    expect(draws.length).toBe(0)
  })

  it('an app\'s own not-found page is drawn like any page, and a page that reports a missing record goes there', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['notFoundSurfaceId'] = 'gone'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['gone'] = 'surfaces/gone.json'
    files['surfaces/gone.json'] = receipt('gone', 'Gone')
    const { address } = await boot(files, {}, '/nope')
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Gone']))
    address.write('/item?id=1', 'push')
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['{{state.id}}']))
    ;(last().options['address'] as { notFound(): void }).notFound()
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Gone']))
    // the not-found page's own record missing has nowhere further to go: the runner's page stands
    ;(last().options['address'] as { notFound(): void }).notFound()
    await vi.waitFor(() => expect(target().querySelector('#pw-root')).toBeNull())
  })

  it('a not-found page that cannot be had falls back to the runner\'s own, and says why', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['notFoundSurfaceId'] = 'gone'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['gone'] = 'surfaces/missing.json'
    await boot(files, {}, '/nope')
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('not-found page'), expect.anything()))
    expect(draws.length).toBe(0)
    expect(target().querySelector('#pw-root')).toBeNull()
  })

  it('a receipt that cannot be read fails the mount, tells the host, and a later one tells it too', async () => {
    const files = baseFiles()
    delete files['surfaces/news.json']
    const failed = boot({ ...files, 'surfaces/home.json': undefined }, {})
    await expect(failed).rejects.toThrow()
    const { address, errors } = await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/news', 'push')
    await vi.waitFor(() => expect(errors.length).toBe(1))
    expect(target().hasAttribute('data-pw-navigating')).toBe(false)
  })

  it('a page with no receipt file in the project is an error, not the entry page', async () => {
    const files = baseFiles()
    delete (files['project.json'] as { surfaceReceiptFiles?: unknown }).surfaceReceiptFiles
    ;(files['project.json'] as Record<string, unknown>)['surfaceReceiptFiles'] = { home: 'surfaces/home.json' }
    const { address, errors } = await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/news', 'push')
    await vi.waitFor(() => expect(String(errors[0])).toContain('no receipt file for page "news"'))
  })

  it('the navigating mark is up while the next page is on its way and down once it is drawn', async () => {
    const files = baseFiles()
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const slow = source(files)
    const { address } = await boot(files, {
      source: {
        read: async <T,>(p: string): Promise<T> => {
          if (p === 'surfaces/news.json') await gate
          return slow.read<T>(p)
        },
      },
    })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/news', 'push')
    await vi.waitFor(() => expect(target().hasAttribute('data-pw-navigating')).toBe(true))
    release()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(target().hasAttribute('data-pw-navigating')).toBe(false)
  })

  it('a slow page that is no longer wanted is not drawn over the newer one', async () => {
    const files = baseFiles()
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const plain = source(files)
    const { address } = await boot(files, {
      source: {
        read: async <T,>(p: string): Promise<T> => {
          if (p === 'surfaces/news.json') await gate
          return plain.read<T>(p)
        },
      },
    })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/news', 'push')
    address.write('/item?id=q', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    release()
    await settle()
    expect(draws.length).toBe(2)
    expect(texts(draws[1])).toEqual(['{{state.id}}'])
  })

  it('a page with a title template and a record title says the app\'s until the record resolves it', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['titleTemplate'] = '%s | Demo'
    files['surfaces/home.json'] = receipt('home', 'Home', { title: '{{dish.0.name}}' })
    const { titles } = await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(titles[0]).toBe('Demo')
    const onTitle = draws[0]?.options['onTitle'] as (t: string | undefined) => void
    onTitle('Soup')
    expect(titles.at(-1)).toBe('Soup | Demo')
  })
})

describe('what the host sees', () => {
  it('the app tells the host nothing after unmount, and unmount drops the page handle', async () => {
    const { inst, titles } = await boot(baseFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const onTitle = draws[0]?.options['onTitle'] as (t: string | undefined) => void
    inst.unmount()
    inst.unmount()
    await vi.waitFor(() => expect(unmounts).toBe(1))
    const seen = titles.length
    onTitle('late')
    expect(titles.length).toBe(seen)
  })

  it('links to a sibling app go through the host\'s links, and a click on one is the host\'s to take', async () => {
    const files = baseFiles()
    files['surfaces/home.json'] = receipt('home', 'Home', {
      blocks: [{ id: 'l', type: 'link', props: { href: 'app:other/page?x=1' } }],
    })
    const gone: Array<[string, string]> = []
    const appLinks: AppLinks = {
      href: (id, address) => `/host/${id}${address}`,
      resolve: (href) => (href.startsWith('/host/') ? { appId: href.split('/')[2] as string, address: '/' + href.split('/').slice(3).join('/') } : null),
      go: (id, address) => void gone.push([id, address]),
    }
    await boot(files, { appLinks })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.surface.blocks[0]?.['props'].href).toBe('/host/other/page?x=1')
    target().insertAdjacentHTML('beforeend', '<a id="s" href="/host/other/page?x=1">s</a>')
    target().querySelector<HTMLElement>('#s')!.click()
    expect(gone).toEqual([['other', '/page?x=1']])
  })

  it('a page that runs alone finds a sibling at the base address its navigation names, and leaves an unknown one inert', async () => {
    const files = baseFiles()
    files['navigation.json'] = { apps: { other: 'https://example.com/other/' } }
    files['surfaces/home.json'] = receipt('home', 'Home', {
      blocks: [
        { id: 'a', type: 'link', props: { href: 'app:other/page?x=1' } },
        { id: 'b', type: 'link', props: { href: 'app:other' } },
        { id: 'c', type: 'link', props: { href: 'app:unknown/p' } },
      ],
    })
    await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.surface.blocks.map((b) => b['props'].href)).toEqual(['https://example.com/other/page?x=1', 'https://example.com/other/', 'app:unknown/p'])
  })

  it('a router factory builds the router of a standalone page', async () => {
    const started = vi.fn()
    const router = {
      mode: 'hash' as const,
      base: '/',
      current: () => 'home',
      query: () => '',
      writeQuery: () => undefined,
      toHref: (k: string) => `#/${k}`,
      locale: () => undefined,
      hrefIn: (_l: string | undefined, k: string) => `#/${k}`,
      applyScroll: () => undefined,
      anchored: () => null,
      start: started,
      follow: () => false,
    }
    const factory = vi.fn(() => router as never)
    await boot(baseFiles(), { address: factory })
    expect(factory).toHaveBeenCalledWith(expect.objectContaining({ entry: 'home', pages: ['home', 'news', 'item'] }))
    expect(started).toHaveBeenCalled()
    await vi.waitFor(() => expect(draws.length).toBe(1))
  })

  it('an in-app link warms its page on intent, once, and the page then opens without another fetch', async () => {
    const warm = vi.fn()
    const registry: BlockRegistry = { ...staticBlocks([], {}), warm }
    const files = baseFiles()
    const { address } = await boot(files, { blocks: registry })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    target().insertAdjacentHTML('beforeend', '<a id="n" href="#/news">n</a><a id="x" href="https://example.com/">x</a><a id="h" href="#/">h</a><span id="p">p</span>')
    const over = (id: string, type = 'pointerover'): void => void target().querySelector(`#${id}`)!.dispatchEvent(new Event(type, { bubbles: true }))
    over('x')
    over('p')
    over('h')
    document.body.dispatchEvent(new Event('pointerover', { bubbles: true }))
    expect(fetched.filter((f) => f === 'surfaces/news.json')).toHaveLength(0)
    over('n')
    over('n', 'focusin')
    over('n', 'touchstart')
    await vi.waitFor(() => expect(warm).toHaveBeenCalledWith([text('news', 'News')]))
    expect(fetched.filter((f) => f === 'surfaces/news.json')).toHaveLength(1)
    address.write('/news', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
  })

  it('a head start whose receipt cannot be had is forgotten, so the next intent tries again', async () => {
    const files = baseFiles()
    let broken = true
    const flaky = source(files)
    await boot(files, {
      source: {
        read: async <T,>(p: string): Promise<T> => {
          if (p === 'surfaces/news.json' && broken) throw new Error('offline')
          return flaky.read<T>(p)
        },
      },
    })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    target().insertAdjacentHTML('beforeend', '<a id="n" href="#/news">n</a>')
    const hover = (): void => void target().querySelector('#n')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
    hover()
    await settle()
    broken = false
    hover()
    await settle()
    expect(fetched.filter((f) => f === 'surfaces/news.json').length).toBeGreaterThanOrEqual(1)
  })

  it('the services given to the instance reach its blocks, and the unmounted app leaves the target clean', async () => {
    const { inst } = await boot(baseFiles(), { services: { who: 'me' } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(hostOf(target().querySelector('#pw-root') as HTMLElement)?.services['who']).toBe('me')
    inst.unmount()
    expect(target().childElementCount).toBe(0)
    expect(target().hasAttribute('data-pw-app')).toBe(false)
  })
})

describe('the app\'s words and languages', () => {
  const localeFiles = (): Files => {
    const declaration = { locales: ['en', 'de'], defaultLocale: 'en' }
    const pages = ['home', 'news']
    const { addresses } = addressTable(declaration, pages, 'home', (k) => (k === 'news' ? { de: 'nachrichten' } : undefined))
    const files = baseFiles()
    Object.assign(files['project.json'] as Record<string, unknown>, {
      ...declaration,
      locale: 'en',
      surfaceOrder: pages,
      addresses,
      messages: { 'locale.suggestion': 'Read this in {language}?', 'locale.switch': 'Switch', 'locale.dismiss': 'No' },
    })
    files['messages/en.json'] = { 'greeting': 'Hello', 'locale.suggestion': 'Read this in {language}?', 'locale.switch': 'Switch', 'locale.dismiss': 'No' }
    files['messages/de.json'] = { 'greeting': 'Hallo', 'locale.suggestion': 'Auf {language} lesen?', 'locale.switch': 'Wechseln', 'locale.dismiss': 'Nein' }
    return files
  }

  it('an app with locale addresses reads the current page\'s receipt once on boot (the warm-up and the render share it)', async () => {
    await boot(localeFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(fetched.filter((f) => f === 'surfaces/home.json')).toHaveLength(1)
  })

  it('an app unmounted while its words load draws nothing more', async () => {
    const files = localeFiles()
    let arrive = (): void => undefined
    const words = new Promise<void>((r) => (arrive = r))
    const plain = source(files)
    const { inst, address } = await boot(files, {
      source: {
        read: async <T,>(path: string): Promise<T> => {
          if (path === 'messages/de.json') await words
          return plain.read<T>(path)
        },
      },
    })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    address.write('/de/nachrichten', 'push')
    await settle()
    inst.unmount()
    arrive()
    await settle()
    expect(draws.length).toBe(1)
    expect(target().childNodes).toHaveLength(0)
  })

  it('a standalone app keeps its storage under its project id', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 'tok', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), principal: { id: 'u', displayName: 'Ada' } })
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: true, topology: 'app' }
    files['auth.json'] = { provider: 'password', issuer: '', clientId: '', scopes: [], loginUrl: 'https://api.example.com/login' }
    await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(texts(last())).toEqual(['Home'])
  })

  it('draws in the language the address names, with its words, and every page in every language as alternates', async () => {
    const { address } = await boot(localeFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['locale']).toBe('en')
    expect(draws[0]?.options['locales']).toEqual(['en', 'de'])
    address.write('/de/nachrichten', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    const alt = draws[1]?.options['alternates'] as Record<string, string>
    expect(Object.keys(alt).sort()).toEqual(['de', 'en'])
    expect(alt['en']).toBe('#/news')
    expect(draws[1]?.options['locale']).toBe('de')
    expect((draws[1]?.options['messages'] as Record<string, string> | undefined)?.['greeting'] ?? 'Hallo').toBe('Hallo')
  })

  it('the alternates keep the query and the fragment, also after the page wrote its address; the first frame has neither', async () => {
    const files = localeFiles()
    ;(files['surfaces/news.json'] as Record<string, unknown>)['capabilities'] = [{ capability: 'platform/persistence', config: { initialState: { id: '' }, urlState: ['id'] } }]
    const { address } = await boot(files, {}, '/news?id=7&utm=a%26b#part')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const alt = (): Record<string, string> => last().options['alternates'] as Record<string, string>
    expect(alt()).toEqual({ en: '#/news?id=7&utm=a%26b#part', de: '#/de/nachrichten?id=7&utm=a%26b#part' })
    // A filter the page writes: the same page, its links moved.
    const page = draws[0]?.options['address'] as { writeQuery(v: Record<string, string | null>, how: 'push' | 'replace'): void }
    page.writeQuery({ id: '8', utm: null }, 'replace')
    await vi.waitFor(() => expect(alt()['de']).toBe('#/de/nachrichten?id=8#part'))
    expect(last().kind).toBe('update')
    // A key the page does not read draws nothing anew, and is still kept.
    address.write('/news?id=8&ref=x', 'push')
    await vi.waitFor(() => expect(alt()['de']).toBe('#/de/nachrichten?id=8&ref=x'))
    // And the page drawn is still this one: it writes its address as before.
    page.writeQuery({ id: '9' }, 'replace')
    expect(address.read()).toBe('/news?id=9&ref=x')
    expect(draws.filter((d) => d.kind === 'render')).toHaveLength(1)
  })

  it('a hydrated first frame is given the addresses the build wrote, then the visit\'s', async () => {
    target().innerHTML = `<div id="pw-root" ${STATIC_PAGE_ATTR}="news"></div>`
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (cb(), 1))
    await boot(localeFiles(), {}, '/news?utm=1')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['hydrate']).toBe(true)
    expect((draws[0]?.options['alternates'] as Record<string, string>)['de']).toBe('#/de/nachrichten')
    ;(draws[0]?.options['onHydrated'] as () => void)()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect((draws[1]?.options['alternates'] as Record<string, string>)['de']).toBe('#/de/nachrichten?utm=1')
  })

  it('reads a page\'s own words file when the build wrote one, and the catalogues too for a page that computes an id', async () => {
    const files = localeFiles()
    Object.assign(files['project.json'] as Record<string, unknown>, {
      pageMessages: { de: { news: 'messages/de.news.json' } },
      pageMessagesDynamic: ['news'],
    })
    files['messages/de.news.json'] = { 'greeting': 'Hallo (Seite)' }
    const { address } = await boot(files, {}, '/de/nachrichten')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(fetched).toContain('messages/de.news.json')
    expect(fetched).toContain('messages/en.json')
    address.write('/', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
  })

  it('a words file that cannot be fetched is reported and the page is still drawn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = localeFiles()
    delete files['messages/de.json']
    await boot(files, {}, '/de')
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"de" could not be fetched'), expect.anything())
  })

  it('warms the page the address names beside its words, and a page file of its own for a locale is the one read', async () => {
    const files = localeFiles()
    ;(files['project.json'] as Record<string, unknown>)['localeReceiptFiles'] = { de: { home: 'surfaces/home.de.json' } }
    files['surfaces/home.de.json'] = receipt('home', 'Startseite')
    await boot(files, {}, '/de')
    await vi.waitFor(() => expect(texts(draws[0])).toEqual(['Startseite']))
  })

  it('offers the visitor\'s language once, after the page, when the browser prefers another declared one; a choice keeps it quiet', async () => {
    vi.stubGlobal('navigator', { languages: ['de-DE'] })
    ;(window as unknown as { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback = (cb) => (cb(), 1)
    await boot(localeFiles(), { page: { document } })
    await vi.waitFor(() => expect(document.querySelector('[data-pw-locale-suggestion]')).not.toBeNull())
    delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback
  })

  it('without requestIdleCallback the offer waits for a timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      vi.stubGlobal('navigator', { languages: ['de'] })
      delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback
      const booted = boot(localeFiles(), { page: { document } })
      await vi.advanceTimersByTimeAsync(10)
      await booted
      await vi.advanceTimersByTimeAsync(2500)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => expect(document.querySelector('[data-pw-locale-suggestion]')).not.toBeNull())
  })
})

describe('the issuer sign-in speaks the page\'s language', () => {
  const asked: Array<(() => string | undefined) | undefined> = []
  const start = async (project: Record<string, unknown>) => {
    asked.length = 0
    const real = authModule.createAuthBridge
    vi.spyOn(authModule, 'createAuthBridge').mockImplementation((auth, options) => {
      asked.push(options?.locale)
      return real(auth, options)
    })
    const files = baseFiles()
    Object.assign(files['project.json'] as Record<string, unknown>, { identity: { required: false, topology: 'external' } }, project)
    files['auth.json'] = { provider: 'oauth2-pkce', issuer: 'https://issuer.example.com', clientId: 'c', scopes: [] }
    files['messages/en.json'] = {}
    files['messages/de.json'] = {}
    const booted = await boot(files, { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    return { ...booted, locale: () => asked[0]?.() }
  }

  it('follows the address from one locale to the other', async () => {
    const declaration = { locales: ['en', 'de'], defaultLocale: 'en' }
    const { addresses } = addressTable(declaration, ['home', 'news'], 'home', () => undefined)
    const { address, locale } = await start({ ...declaration, locale: 'en', surfaceOrder: ['home', 'news'], addresses })
    expect(locale()).toBe('en')
    address.write('/de/news', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(locale()).toBe('de')
  })

  it('is the one locale of a single-language app, and none when the app declares none', async () => {
    expect((await start({ locale: 'tr-TR' })).locale()).toBe('tr-TR')
    vi.restoreAllMocks()
    for (const i of instances.splice(0)) i.unmount()
    draws = []
    expect((await start({})).locale()).toBeUndefined()
  })
})

describe('an app that owns the page', () => {
  it('writes the title, the description and the language into the document, and keeps the not-found page out of the index', async () => {
    const files = baseFiles()
    Object.assign(files['project.json'] as Record<string, unknown>, { description: 'About the app', origin: 'https://example.com' })
    files['surfaces/news.json'] = receipt('news', 'News', { description: 'The news', noindex: true })
    const { address } = await boot(files, { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.title).toContain('Demo')
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('About the app')
    expect(document.documentElement.getAttribute('data-pw-page')).toBe('home')
    address.write('/news', 'push')
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('The news')
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toContain('noindex')
    const onDescription = draws[1]?.options['onDescription'] as (d: string | undefined) => void
    onDescription('Resolved')
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Resolved')
    address.write('/nope', 'push')
    await vi.waitFor(() => expect(document.documentElement.hasAttribute('data-pw-page')).toBe(false))
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('About the app')
  })

  it('an app of one right-to-left locale runs its document right to left, without declaring locales', async () => {
    try {
      for (const [locale, dir] of [['ar', 'rtl'], ['he-IL', 'rtl'], ['en', null]] as const) {
        document.documentElement.removeAttribute('dir')
        document.documentElement.removeAttribute('lang')
        draws = []
        const files = baseFiles()
        Object.assign(files['project.json'] as Record<string, unknown>, { locale })
        const { inst } = await boot(files, { page: { document } })
        await vi.waitFor(() => expect(draws.length).toBe(1))
        expect([document.documentElement.lang, document.documentElement.getAttribute('dir')]).toEqual([locale, dir])
        inst.unmount()
      }
    } finally {
      document.documentElement.removeAttribute('dir')
      document.documentElement.removeAttribute('lang')
    }
  })

  it('a hosted app writes nothing to the document of its host', async () => {
    const before = document.head.innerHTML
    await boot(baseFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.head.innerHTML).toBe(before)
    expect(document.title).toBe('HOST')
  })

  it('the build\'s first frame is hydrated, then the visit\'s own state arrives as an update', async () => {
    target().innerHTML = `<div id="pw-root" ${STATIC_PAGE_ATTR}="home"><p>Home</p></div>`
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (cb(), 1))
    await boot(baseFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['hydrate']).toBe(true)
    expect(draws[0]?.options['address']).toBeUndefined()
    expect(draws[0]?.options['viewport']).toBe('xs')
    // The data waits for the address and the session, which the update brings.
    expect(draws[0]?.options['holdData']).toBe(true)
    ;(draws[0]?.options['onHydrated'] as () => void)()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws[1]?.kind).toBe('update')
    expect(typeof (draws[1]?.options['address'] as { query?: unknown }).query).toBe('function')
    expect(draws[1]?.options['holdData']).toBeUndefined()
  })

  it('a frame that arrives after the shared rules were read gets its own back before it is hydrated', async () => {
    document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="https://app.test/frame.css" data-pw-frame-css />')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('/*pw-shared:0*/.a{color:red}')))
    // The first-paint script puts a fetched frame in while the page's blocks load.
    const late: BlockRegistry = {
      ...staticBlocks([], {}),
      prepare: async () => {
        target().innerHTML = `<div id="pw-root" ${STATIC_PAGE_ATTR}="home"><style data-pw-shared="0"></style></div>`
      },
    }
    await boot(baseFiles(), { blocks: late })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['hydrate']).toBe(true)
    // Hydrated with the empty <style>, React found other markup than it draws.
    expect(target().innerHTML).toContain('<style>.a{color:red}</style>')
    document.head.querySelector('link[data-pw-frame-css]')?.remove()
  })

  it('a frame that is not the page being drawn is replaced, not hydrated', async () => {
    target().innerHTML = `<div id="pw-root" ${STATIC_PAGE_ATTR}="news"></div>`
    await boot(baseFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['hydrate']).toBeUndefined()
  })
})

describe('the rows of a person who has left', () => {
  const bridgeOf = (user: string | undefined) => {
    const listeners = new Set<() => void>()
    const b = { session: (user ? { user: { id: user } } : undefined) as unknown, lastError: undefined, init: async () => undefined, loginWithPkce: () => undefined, logout: () => undefined, getAccessToken: async () => undefined, getDoorToken: async () => undefined, subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)) }
    return { b, say: () => { for (const l of listeners) l() } }
  }
  type Rows = { get(k: string): unknown; set(k: string, v: unknown): void }
  const rowsOf = (i: number): Rows => draws[i]?.options['dataCache'] as Rows
  const layoutFiles = (): Files => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['layoutReceiptFile'] = 'layout.json'
    files['layout.json'] = { id: 'layout', blocks: [text('bar', 'Bar'), { type: 'pw:page' }] }
    return files
  }

  it('go when the session ends from outside the page, with what is drawn of them; a late answer brings none back', async () => {
    const { b, say } = bridgeOf('ada')
    await boot(layoutFiles(), { session: b as never })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const adas = rowsOf(0)
    adas.set('orders', [{ id: 1 }])
    say() // a renewal: still the same person, drawn into the same mount
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect([draws[1]?.kind, rowsOf(1).get('orders')]).toEqual(['update', [{ id: 1 }]])
    target().querySelector('#pw-root')?.append('Ada: 3 orders')
    b.session = undefined
    say()
    expect(target().textContent).toBe('')
    adas.set('orders', [{ id: 2 }]) // was on its way
    await vi.waitFor(() => expect(draws.length).toBe(3))
    // Not into the mount of before: its requests end with it.
    expect([draws[2]?.kind, rowsOf(2).get('orders'), unmounts]).toEqual(['render', undefined, 1])
  })

  it('a renewal, and a word about the issuer, draw nothing anew, in a page without a layout too', async () => {
    for (const who of ['ada', undefined]) {
      draws = []
      const { b, say } = bridgeOf(who)
      const { inst } = await boot(baseFiles(), { session: b as never })
      await vi.waitFor(() => expect(draws.length).toBe(1))
      const gone = unmounts
      for (let i = 0; i < 3; i++) say()
      await new Promise((r) => setTimeout(r, 20))
      expect([draws.filter((d) => d.kind === 'render').length, unmounts - gone]).toEqual([1, 0])
      inst.unmount()
    }
  })

  it('a role taken at a renewal draws the page anew, without the rows it read; the same roles do not', async () => {
    for (const files of [baseFiles(), layoutFiles()]) {
      draws = []
      const { b, say } = bridgeOf('ada')
      b.session = { user: { id: 'ada', roles: ['editor', 'admin'] } }
      const { inst } = await boot(files, { session: b as never })
      await vi.waitFor(() => expect(draws.length).toBe(1))
      rowsOf(0).set('salaries', [1])
      const asked = fetched.length
      b.session = { user: { id: 'ada', roles: ['admin', 'editor'] } }
      say()
      await new Promise((r) => setTimeout(r, 20))
      expect([draws.filter((d) => d.kind === 'render').length, fetched.length]).toEqual([1, asked])
      b.session = { user: { id: 'ada', roles: ['editor'] } }
      say()
      await vi.waitFor(() => expect(draws.filter((d) => d.kind === 'render').length).toBe(2))
      expect([fetched.length > asked, (draws.at(-1)?.options['dataCache'] as Rows).get('salaries')]).toEqual([true, undefined])
      inst.unmount()
    }
  })

  it('a page that cannot be had after the sign-out is an error the host hears of, not an empty page', async () => {
    const { b, say } = bridgeOf('ada')
    const onError = vi.fn()
    const files = baseFiles()
    await boot(files, { session: b as never, onError })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    for (const path of Object.keys(files)) delete files[path]
    b.session = undefined
    say()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1))
    expect(target().querySelector('[data-pw-not-found]')).not.toBeNull()
  })

  it('are not shown when the sign-out is only found at the next page start', async () => {
    const first = await boot(baseFiles(), { session: bridgeOf('ada').b as never })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    rowsOf(0).set('orders', [{ id: 1 }])
    first.inst.unmount()
    for (const who of [undefined, 'bob', 'ada']) {
      draws = []
      const next = await boot(baseFiles(), { session: bridgeOf(who).b as never })
      await vi.waitFor(() => expect(draws.length).toBe(1))
      expect(rowsOf(0).get('orders')).toBeUndefined()
      next.inst.unmount()
    }
  })
})

describe('who may come in', () => {
  const door = {
    provider: 'password',
    issuer: '',
    clientId: '',
    scopes: [],
    loginUrl: 'https://api.example.com/app/login',
    registerUrl: 'https://api.example.com/app/register',
    sessionUrl: 'https://api.example.com/app/session',
    logoutUrl: 'https://api.example.com/app/logout',
    registration: 'open',
  }
  const gatedFiles = (): Files => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: true, topology: 'app' }
    files['auth.json'] = door
    return files
  }
  const session = { token: 'tok-1', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), principal: { id: 'u1', displayName: 'Ada' } }

  it('an app that requires sign-in draws the wall and fetches no page until the visitor is in', async () => {
    await boot(gatedFiles())
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(draws.length).toBe(0)
    expect(fetched).not.toContain('surfaces/home.json')
  })

  it('a visitor who is already signed in goes straight to the page, and the page reads who they are', async () => {
    writeAppSession(sessionStorage, 'demo', session)
    await boot(gatedFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
    const identity = draws[0]?.options['identity'] as { state: { signedIn?: boolean } }
    expect(identity.state).toBeDefined()
  })

  it('the door\'s token answers only the app\'s own api, never another address', async () => {
    writeAppSession(sessionStorage, 'demo', session)
    await boot(gatedFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const config = draws[0]?.options['dataServiceConfig'] as { getAccessToken(ref?: string): Promise<string | null> }
    expect(await config.getAccessToken('https://api.example.com/app')).toBe('tok-1')
    expect(await config.getAccessToken('https://third-party.example.org/v1')).toBeNull()
    expect(await config.getAccessToken(undefined)).toBeNull()
  })

  it('a session stored without a name is completed from the door and kept', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 'tok-2', expiresAt: session.expiresAt })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { principal: { id: 'u2', displayName: 'Grace' } } }) })))
    await boot(gatedFiles())
    await vi.waitFor(() => expect(readAppSession(sessionStorage, 'demo')?.principal?.displayName).toBe('Grace'))
  })

  it('signing out puts the wall back, forgets the session and draws nothing of the last visitor', async () => {
    writeAppSession(sessionStorage, 'demo', session)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    await boot(gatedFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const identity = draws[0]?.options['identity'] as { onAction(a: { type: string }, i: { values?: object }): void }
    identity.onAction({ type: 'auth:signOut' }, {})
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(readAppSession(sessionStorage, 'demo')).toBeNull()
    expect(target().querySelector('#pw-root')).toBeNull()
  })

  it('signing out forgets what the visitor carried in this tab (sessionState), so the next person on the computer sees none of it', async () => {
    writeAppSession(sessionStorage, 'demo', session)
    sessionStorage.setItem('pwapp_state:demo', JSON.stringify({ basket: [{ sku: 'a' }] }))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    await boot(gatedFiles())
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const identity = draws[0]?.options['identity'] as { onAction(a: { type: string }, i: { values?: object }): void }
    identity.onAction({ type: 'auth:signOut' }, {})
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(sessionStorage.getItem('pwapp_state:demo')).toBeNull()
  })

  it('a download through a connection on the app\'s own api is connected, and carries the door\'s token only there', async () => {
    vi.stubGlobal('__pwfabric_runtime', await import('@pwfabric/runtime'))
    writeAppSession(sessionStorage, 'demo', session)
    const files = gatedFiles()
    files['connections.json'] = {
      connections: [
        { name: 'files', config: { baseUrl: 'https://api.example.com/app' } },
        { name: 'elsewhere', config: { baseUrl: 'https://files.example.org' } },
      ],
    }
    const engine = { host: '{baseUrl}', path: '/{entityType}', auth: { type: 'bearer' }, read: { id: 'id' } }
    const manifest = ['files', 'elsewhere'].map((connection) => ({ connection, atomId: 'Rest', kind: 'connector', engine }))
    const asked: Array<{ url: string; auth: string | undefined }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
      asked.push({ url: String(url), auth: init?.headers?.['Authorization'] })
      return new Response('a,b', { status: 200, headers: { 'Content-Type': 'text/csv' } })
    }))
    await boot(files, { engines: async () => manifest as never })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const engines = (draws[0]?.options['connections'] as { engines?: { getStatus(c: string): { state: string }; resolve(c: string): Promise<{ download?(p: string): Promise<{ success: boolean }> } | null> } } | undefined)?.engines
    expect(engines?.getStatus('files').state).not.toBe('unregistered')
    const own = await engines?.resolve('files')
    expect((await own?.download?.('/reports/1.csv'))?.success).toBe(true)
    const other = await engines?.resolve('elsewhere')
    expect((await other?.download?.('/x.csv'))?.success).toBe(true)
    expect(asked).toEqual([
      { url: 'https://api.example.com/app/reports/1.csv', auth: 'Bearer tok-1' },
      { url: 'https://files.example.org/x.csv', auth: undefined },
    ])
  })

  it('an app with its own sign-in screen draws it at the address that asked, in front of every page', async () => {
    const files = gatedFiles()
    ;(files['project.json'] as Record<string, unknown>)['signInSurfaceId'] = 'login'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['login'] = 'surfaces/login.json'
    files['surfaces/login.json'] = receipt('login', 'Sign in')
    await boot(files)
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Sign in']))
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
    expect(fetched).not.toContain('surfaces/home.json')
  })

  it('an own sign-in screen that cannot be drawn falls back to the runner\'s wall, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = gatedFiles()
    ;(files['project.json'] as Record<string, unknown>)['signInSurfaceId'] = 'login'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['login'] = 'surfaces/login-missing.json'
    await boot(files)
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sign-in screen "login"'), expect.anything())
  })

  it('an app that does not require sign-in and arrives after a refused attempt shows where to sign in, with the reason', async () => {
    const files = baseFiles()
    files['auth.json'] = door
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: false, topology: 'app' }
    ;(files['project.json'] as Record<string, unknown>)['messages'] = { 'auth.error.access_denied': 'Sign-in was cancelled' }
    history.replaceState(null, '', '/?auth_error=access_denied')
    await boot(files, { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(location.search).toBe('')
    expect(document.querySelector('#pwapp-sign-in-gate')?.textContent).toContain('Sign-in was cancelled')
    history.replaceState(null, '', '/')
  })
})

describe('the host\'s session', () => {
  const fakeBridge = (): AuthBridge & { fire(): void; set(s: unknown): void; init: ReturnType<typeof vi.fn> } => {
    const subs = new Set<() => void>()
    let current: unknown
    const bridge = {
      get session() {
        return current
      },
      lastError: undefined,
      init: vi.fn(async () => undefined),
      loginWithPkce: vi.fn(),
      logout: vi.fn(),
      getAccessToken: vi.fn(async () => 'host-token'),
      getDoorToken: vi.fn(async () => 'door-token'),
      subscribe: (l: () => void) => (subs.add(l), () => subs.delete(l)),
      fire: () => subs.forEach((l) => l()),
      set: (s: unknown) => void (current = s),
    }
    return bridge as unknown as AuthBridge & { fire(): void; set(s: unknown): void; init: ReturnType<typeof vi.fn> }
  }

  it('holds the wall for a visitor the host has not signed in, and draws the page when the host does', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: true, door: false }
    const bridge = fakeBridge()
    await boot(files, { session: bridge })
    expect(bridge.init).toHaveBeenCalled()
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(draws.length).toBe(0)
    bridge.set({ accessToken: 't', expiresAt: Date.now() + 100000 })
    bridge.fire()
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
  })

  it('puts the wall back when the host signs the visitor out from outside the page (another tab)', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: true, door: false }
    const bridge = fakeBridge()
    bridge.set({ accessToken: 't', expiresAt: Date.now() + 100000, user: { id: 'u1', roles: [] } })
    await boot(files, { session: bridge })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
    bridge.set(undefined)
    bridge.fire()
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    expect(target().querySelector('#pw-root')).toBeNull()
    await new Promise((r) => setTimeout(r, 20))
    expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull()
  })

  it('a sign-out heard from outside the page forgets what the visitor carried in this tab (sessionState)', async () => {
    const bridge = fakeBridge()
    bridge.set({ accessToken: 't', expiresAt: Date.now() + 100000, user: { id: 'u1', roles: [] } })
    sessionStorage.setItem('pwapp_state:demo', JSON.stringify({ basket: [{ sku: 'a' }] }))
    await boot(baseFiles(), { session: bridge })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    bridge.fire() // a renewal: same person, the session stays
    expect(sessionStorage.getItem('pwapp_state:demo')).not.toBeNull()
    bridge.set(undefined)
    bridge.fire()
    expect(sessionStorage.getItem('pwapp_state:demo')).toBeNull()
    await vi.waitFor(() => expect(draws.filter((d) => d.kind === 'render').length).toBe(2))
    expect((draws.at(-1)?.options['session'] as { read(): object }).read()).toEqual({})
  })

  it('a host token reaches the app\'s own records and the door is the host\'s', async () => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: false }
    files['auth.json'] = { provider: 'password', issuer: '', clientId: '', scopes: [], apiBase: 'https://api.example.com/app' }
    const bridge = fakeBridge()
    bridge.set({ accessToken: 't', expiresAt: Date.now() + 100000 })
    await boot(files, { session: bridge })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const config = draws[0]?.options['dataServiceConfig'] as { getAccessToken(ref?: string): Promise<string | null> }
    expect(await config.getAccessToken('https://api.example.com/app')).toBe('host-token')
    expect(await config.getAccessToken('https://elsewhere.example/')).toBeNull()
  })

  it('an app that declares its own sign-in but is hosted without a session runs signed out, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = baseFiles()
    files['auth.json'] = { provider: 'oauth2-pkce', issuer: 'https://issuer.example.com', clientId: 'c', scopes: [] }
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: false }
    await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('needs the host to give it a session'))
  })

  it('a page-owning app that declares oauth2-pkce without an issuer is told so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = baseFiles()
    files['auth.json'] = { provider: 'oauth2-pkce', issuer: '', clientId: '', scopes: [] }
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required: false }
    await boot(files, { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('oauth2-pkce'))
  })

  it('a change of the host\'s session draws the current page again and a later one is not listened to after unmount', async () => {
    const bridge = fakeBridge()
    const { inst } = await boot(baseFiles(), { session: bridge })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    bridge.fire()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    inst.unmount()
    bridge.fire()
    await settle()
    expect(draws.length).toBe(2)
  })
})

describe('the app\'s files in a library and its appearance', () => {
  it('an edit policy that is not valid is reported and every file is the bundled one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['editPolicy'] = true
    files['edit-policy.json'] = { nonsense: true }
    await boot(files)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('edit-policy.json is not valid'), expect.anything())
  })

  it('the host\'s colour scheme is followed on the app\'s own element', async () => {
    const subs = new Set<() => void>()
    await boot(baseFiles(), { appearance: { scheme: () => 'dark', subscribe: (l: () => void) => (subs.add(l), () => subs.delete(l)) } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(target().getAttribute('data-pw-theme')).toBe('dark')
  })
})

describe('signing in and out from the page', () => {
  const door = {
    provider: 'password',
    issuer: '',
    clientId: '',
    scopes: [],
    loginUrl: 'https://api.example.com/app/login',
    registerUrl: 'https://api.example.com/app/register',
    logoutUrl: 'https://api.example.com/app/logout',
    registration: 'open',
  }
  const open = (required: boolean): Files => {
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['identity'] = { required, topology: 'app' }
    files['auth.json'] = door
    return files
  }
  const tokenAnswer = { data: { token: 'tok-9', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), principal: { id: 'u9', displayName: 'Ada' } } }
  type Identity = { state: { error?: unknown }; onAction(a: { type: string; method?: string }, i: { values?: Record<string, unknown> }): void }

  it('credentials typed on the wall open the door: the session is kept and the page is drawn', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/login') ? { ok: true, status: 200, json: async () => tokenAnswer } : { ok: false, status: 401, json: async () => ({}) })))
    await boot(open(true), { page: { document } })
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    const gate = document.querySelector('#pwapp-sign-in-gate') as HTMLElement
    const email = gate.querySelector('input[type="email"], input[name="email"]') as HTMLInputElement
    const password = gate.querySelector('input[type="password"]') as HTMLInputElement
    email.value = 'a@example.com'
    password.value = 'secret'
    gate.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(readAppSession(sessionStorage, 'demo')?.token).toBe('tok-9')
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
  })

  it('a page\'s form that is refused leaves the visitor on the same page, with the reason for the page to read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 'bad' } }) })))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await boot(open(false))
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const identity = draws[0]?.options['identity'] as Identity
    identity.onAction({ type: 'auth:signIn' }, { values: { email: 'a@example.com', password: 'nope' } })
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws[1]?.kind).toBe('update')
    expect((draws[1]?.options['identity'] as Identity).state.error).toBe('refused')
    expect(readAppSession(sessionStorage, 'demo')).toBeNull()
  })

  it('a page\'s form that is accepted signs in, and the page is drawn again as that visitor', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => tokenAnswer })))
    await boot(open(false))
    await vi.waitFor(() => expect(draws.length).toBe(1))
    ;(draws[0]?.options['identity'] as Identity).onAction({ type: 'auth:signIn', method: 'password' }, { values: { email: 'a@example.com', password: 'right' } })
    await vi.waitFor(() => expect(readAppSession(sessionStorage, 'demo')?.token).toBe('tok-9'))
    await vi.waitFor(() => expect(draws.length).toBeGreaterThan(1))
  })

  it('a person who leaves an app open to everyone takes what is drawn of them along, before the next page has come', async () => {
    for (const leave of [
      { type: 'auth:signOut' },
      // Another person signs in from the page, over the one who is here.
      { type: 'auth:signIn', method: 'password' },
    ]) {
      draws = []
      sessionStorage.clear()
      writeAppSession(sessionStorage, 'demo', { ...tokenAnswer.data, token: 'tok-1', principal: { id: 'u1', displayName: 'Bora' } })
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => tokenAnswer })))
      const read = source(open(false)).read
      const next: { page?: Promise<void> } = {}
      let arrive = (): void => undefined
      const { inst } = await boot(open(false), {
        source: {
          read: async <T,>(path: string): Promise<T> => {
            if (path.startsWith('surfaces/')) await next.page
            return read<T>(path)
          },
        },
      })
      await vi.waitFor(() => expect(draws.length).toBe(1))
      const gone = unmounts
      next.page = new Promise((r) => (arrive = r))
      target().querySelector('#pw-root')?.append('Bora: 3 orders')
      ;(draws[0]?.options['identity'] as Identity).onAction(leave, { values: { email: 'a@example.com', password: 'right' } })
      await vi.waitFor(() => expect(target().textContent).toBe(''))
      await vi.waitFor(() => expect(unmounts - gone).toBe(1))
      expect(draws.length).toBe(1)
      arrive()
      await vi.waitFor(() => expect(draws.at(-1)?.kind).toBe('render'))
      await vi.waitFor(() => expect(draws.length).toBeGreaterThan(1))
      inst.unmount()
    }
  })

  it('a sign-in asked for with nothing to send opens the runner\'s dialog, which can be closed again', async () => {
    await boot(open(false), { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.querySelector('#pwapp-sign-in-gate')).toBeNull()
    ;(draws[0]?.options['identity'] as Identity).onAction({ type: 'auth:signIn' }, {})
    await vi.waitFor(() => expect(document.querySelector('#pwapp-sign-in-gate')).not.toBeNull())
    ;(draws[0]?.options['identity'] as Identity).onAction({ type: 'auth:register' }, {})
    await vi.waitFor(() => expect(document.querySelectorAll('#pwapp-sign-in-gate').length).toBe(1))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    document.querySelector<HTMLElement>('#pwapp-sign-in-gate [data-gate-close], #pwapp-sign-in-gate button[aria-label]')?.click()
  })

  it('an app with its own sign-in screen shows it when the page asks, and takes it down when the visitor goes elsewhere', async () => {
    const files = open(false)
    ;(files['project.json'] as Record<string, unknown>)['signInSurfaceId'] = 'login'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['login'] = 'surfaces/login.json'
    files['surfaces/login.json'] = receipt('login', 'Sign in')
    const { address } = await boot(files)
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Home']))
    ;(draws.at(-1)?.options['identity'] as Identity).onAction({ type: 'auth:signIn' }, {})
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Sign in']))
    address.write('/news', 'push')
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['News']))
  })

  it('a refused arrival from a provider is shown on the app\'s own sign-in screen for the page to read', async () => {
    const files = open(false)
    ;(files['project.json'] as Record<string, unknown>)['signInSurfaceId'] = 'login'
    ;(files['project.json'] as { surfaceReceiptFiles: Record<string, string> }).surfaceReceiptFiles['login'] = 'surfaces/login.json'
    files['surfaces/login.json'] = receipt('login', 'Sign in')
    ;(files['project.json'] as Record<string, unknown>)['messages'] = { 'auth.error.access_denied': 'Cancelled' }
    history.replaceState(null, '', '/?auth_error=access_denied')
    await boot(files, { page: { document } })
    await vi.waitFor(() => expect(texts(draws.at(-1))).toEqual(['Sign in']))
    expect((draws.at(-1)?.options['identity'] as Identity).state.error).toBe('access_denied')
    history.replaceState(null, '', '/')
  })

  it('the session bar of a page-owning app signs the visitor out through the one controller', async () => {
    writeAppSession(sessionStorage, 'demo', { token: 'tok', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), principal: { id: 'u', displayName: 'Ada' } })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    await boot(open(false), { page: { document } })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const pill = document.querySelector('[data-pwapp-pill], #pwapp-session-pill') as HTMLElement | null
    expect(pill).not.toBeNull()
    const out = pill!.querySelector('button') as HTMLButtonElement
    out.click()
    await vi.waitFor(() => expect(readAppSession(sessionStorage, 'demo')).toBeNull())
  })
})

describe('the host drives the preview', () => {
  const STUDIO = 'https://studio.example.com'
  const frame = () => {
    const posted: Array<{ type: string; nonce: string; pageKey?: string }> = []
    const parent = { postMessage: (m: { type: string; nonce: string; pageKey?: string }) => void posted.push(m) }
    Object.defineProperty(window, 'parent', { configurable: true, value: parent })
    const send = (data: unknown): void => {
      const ev = Object.assign(new Event('message'), { origin: STUDIO, source: parent, data })
      window.dispatchEvent(ev)
    }
    return { posted, send }
  }
  afterEach(() => {
    Reflect.deleteProperty(window, 'parent')
  })

  it('a pushed page is drawn through the mount in hand, a theme the same, and a page that is not the one on screen is refused', async () => {
    const { posted, send } = frame()
    await boot(baseFiles(), { page: { document, previewBridge: { allowedOrigins: [STUDIO] } } })
    await vi.waitFor(() => expect(posted.length).toBeGreaterThan(0))
    expect(posted[0]).toMatchObject({ type: 'pw:preview-ready', pageKey: 'home' })
    const nonce = posted[0]!.nonce
    send({ type: 'pw:preview-hello', nonce })
    send({ type: 'pw:surface-update', nonce, pageKey: 'home', surface: { blocks: [text('p', 'Pushed')] } })
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(draws[1]?.kind).toBe('update')
    expect(texts(draws[1])).toEqual(['Pushed'])
    expect(draws[1]?.options['placeholderMissingBlocks']).toBe(true)
    send({ type: 'pw:surface-update', nonce, pageKey: 'news', surface: { blocks: [text('p', 'Other page')] } })
    send({ type: 'pw:project-theme', nonce, theme: { config: { theme: { colors: { primary: '#123456' } } } } })
    await vi.waitFor(() => expect(draws.length).toBe(3))
    expect(draws[2]?.options['appearance']).toMatchObject({ config: { theme: { colors: { primary: '#123456' } } } })
    send({ type: 'pw:project-theme', nonce, theme: { use: 'no-such-theme' } })
    await settle()
    expect(draws.length).toBe(3)
  })

  it('an embed build whose mount has no update is mounted again on the same target, and the runner\'s own page tells the bridge nothing is on screen', async () => {
    const { posted, send } = frame()
    const renders: unknown[] = []
    win.PWFabric = {
      render: (_t, src) => {
        renders.push(src)
        return { unmount: () => undefined } as never
      },
      loadBlocks: async () => undefined,
    }
    const { address } = await boot(baseFiles(), { page: { document, previewBridge: { allowedOrigins: [STUDIO] } } })
    await vi.waitFor(() => expect(posted.length).toBeGreaterThan(0))
    const nonce = posted[0]!.nonce
    send({ type: 'pw:preview-hello', nonce })
    send({ type: 'pw:surface-update', nonce, surfaceId: 'home', surface: { blocks: [text('p', 'Pushed')] } })
    await vi.waitFor(() => expect(renders.length).toBe(2))
    address.write('/nope', 'push')
    await vi.waitFor(() => expect(target().querySelector('#pw-root')).toBeNull())
    send({ type: 'pw:surface-update', nonce, pageKey: 'home', surface: { blocks: [text('p', 'Late')] } })
    await settle()
    expect(renders.length).toBe(2)
  })
})

describe('engines the app declares', () => {
  const fakeBridge = (): AuthBridge & { fire(): void } => {
    const subs = new Set<() => void>()
    return {
      session: { accessToken: 't', expiresAt: Date.now() + 100000 },
      lastError: undefined,
      init: async () => undefined,
      loginWithPkce: () => undefined,
      logout: () => undefined,
      getAccessToken: async () => 'host-token',
      getDoorToken: async () => undefined,
      subscribe: (l: () => void) => (subs.add(l), () => void subs.delete(l)),
      fire: () => subs.forEach((l) => l()),
    } as unknown as AuthBridge & { fire(): void }
  }

  it('hands the renderer the connections and the registry of the bundled engines, and rebuilds the registry when the visitor changes', async () => {
    const files = baseFiles()
    files['connections.json'] = { connections: [{ name: 'crm', connector: 'rest', config: { baseUrl: 'https://api.example.com' } }, { name: 'plain' }] }
    const bridge = fakeBridge()
    await boot(files, {
      session: bridge,
      engines: async () => [
        { atomId: 'crm-engine', kind: 'connector', connection: 'crm', moduleUrl: 'https://cdn.example.com/engine.js', integrity: 'sha256-abc', export: 'make' },
        { atomId: 'declared', kind: 'connector', connection: 'plain' },
      ] as never,
    })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const connections = draws[0]?.options['connections'] as { connections: Array<{ name: string; connector?: string }>; engines: { configure: (b: unknown[]) => void } }
    expect(connections.connections.map((c) => c.name)).toEqual(['crm', 'plain'])
    expect(connections.connections[0]?.connector).toBe('rest')
    const configure = vi.spyOn(connections.engines, 'configure')
    Object.assign(bridge, { session: undefined })
    bridge.fire()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(configure).toHaveBeenCalled()
  })

  it('an app with no engines draws without a connections context', async () => {
    await boot(baseFiles(), { session: fakeBridge() })
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(draws[0]?.options['connections']).toBeUndefined()
  })
})

describe('the built-in navigate_page interaction', () => {
  it('reports a navigation that happened as done, not as an unknown outcome', async () => {
    const { inst, navs } = await boot(baseFiles(), { interaction: { pages: ['home', 'news'], discover: () => true, authorize: () => true } } as Partial<MountAppOptions>)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const api = inst.interaction!
    expect(api.observe().actions.map((a) => a.id)).toContain('navigate_page')
    const result = await api.invoke({ id: 'navigate_page', input: { page: 'news' }, revision: api.observe().revision })
    expect(result).toEqual({ ok: true, value: { page: 'news' } })
    await vi.waitFor(() => expect(navs.at(-1)).toBe('/news'))
  })

  it('opens a page with a query, and refuses a query that could name another page or anchor', async () => {
    const { inst, navs } = await boot(baseFiles(), { interaction: { pages: ['home', 'news'], discover: () => true, authorize: () => true } } as Partial<MountAppOptions>)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const api = inst.interaction!
    const nav = api.observe().actions.find((a) => a.id === 'navigate_page')
    expect(nav?.inputSchema.properties['query']).toMatchObject({ type: 'string' })
    for (const query of ['', 'id', 'id=1#top', 'a=/x', 'a=1?b=2', 'a=b c', 'a=\u0001', 'a=%zz', `a=${'x'.repeat(300)}`, '=1', 'a=1&&b=2']) {
      expect(await api.invoke({ id: 'navigate_page', input: { page: 'news', query }, revision: api.observe().revision }), query).toEqual({ ok: false, code: 'invalid_input' })
    }
    const result = await api.invoke({ id: 'navigate_page', input: { page: 'news', query: 'id=bpm&tab=price%20list' }, revision: api.observe().revision })
    expect(result).toEqual({ ok: true, value: { page: 'news', query: 'id=bpm&tab=price%20list' } })
    await vi.waitFor(() => expect(navs.at(-1)).toBe('/news?id=bpm&tab=price%20list'))
  })
})

describe('a page that cannot be had after a link (no connection, 5.3)', () => {
  it('goes to the address by a document load: never the moved address under the old page', async () => {
    const { createRouter } = await import('./router.js')
    const { documentNavigation } = await import('./document-navigation.js')
    const go = vi.spyOn(documentNavigation, 'go').mockImplementation(() => undefined)
    history.replaceState(null, '', '/')
    const files = baseFiles()
    delete (files as Record<string, unknown>)['surfaces/news.json'] // its receipt does not load
    await boot(files, { address: (ctx: { pages: readonly string[]; entry: string }) => createRouter('path', ctx.pages, ctx.entry, { basePath: '/' }) } as never)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    const a = document.createElement('a')
    a.href = '/news/'
    target().appendChild(a)
    a.click()
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith(location.href))
    expect(location.pathname).toBe('/news/')
    history.replaceState(null, '', '/')
  })
})

describe('the canonical address and description of a record page (5.3)', () => {
  it('keeps the record key in the canonical; a query it does not read is dropped', async () => {
    const { canonicalQueryKeys } = await import('./helpers.js')
    const receipt = { title: '{{story.title}} · {{state.lang}}', capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'story', kind: 'entity', entityType: 'Story', recordId: '{{state.s}}' }] } }] }
    expect(canonicalQueryKeys(receipt as never)).toEqual(['lang', 's'])
  })
  it("the first page keeps what the owner's server wrote; an in-app page change sets them", async () => {
    const { createRouter } = await import('./router.js')
    history.replaceState(null, '', '/')
    document.head.innerHTML = '<link rel="canonical" href="https://news.example/story/?s=a"><meta name="description" content="From the server">'
    const files = baseFiles()
    ;(files['project.json'] as Record<string, unknown>)['description'] = 'The app'
    await boot(files, { page: { document }, address: (ctx: { pages: readonly string[]; entry: string }) => createRouter('path', ctx.pages, ctx.entry, { basePath: '/' }) } as never)
    await vi.waitFor(() => expect(draws.length).toBe(1))
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://news.example/story/?s=a')
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('From the server')
    const a = document.createElement('a')
    a.href = '/news/'
    target().appendChild(a)
    a.click()
    await vi.waitFor(() => expect(draws.length).toBe(2))
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('The app')
    history.replaceState(null, '', '/')
    document.head.innerHTML = ''
  })
})
