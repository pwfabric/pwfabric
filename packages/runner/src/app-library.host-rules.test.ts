/**
 * What an app folder of a library may ask of the person who opens it: whoever
 * can write the folder writes every file here, so where the host's token goes,
 * which modules run and what an icon draws are not the folder's to decide.
 *
 * @vitest-environment jsdom
 */
import * as runtime from '@pwfabric/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppLibrary, type AppLibraryOptions, type LibrarySource } from './app-library.js'
import { memoryAddress } from './address-adapters.js'
import { staticBlocks } from './block-registry.js'
import type { HostCapabilities } from './app-manifest.js'
import type { AuthBridge } from './auth.js'
import type { AppInstance } from './host-types.js'
import { resetRendererLoad } from './renderer.js'
import type { PWFabricGlobal } from './types.js'

const win = window as unknown as { PWFabric?: PWFabricGlobal }
const API = 'https://api.example.com'
const host: HostCapabilities = { identity: 'oidc', scopes: [], consentable: [], server: false, engine: '5.4.0', blocks: [] }

type Files = Record<string, unknown>
const appFiles = (over: Files = {}, resources: string[] = [API]): Files => ({
  'app.json': { id: 'a', title: { en: 'a' }, version: '1', engine: '5.4.0', entry: 'home', requires: { identity: 'oidc', scopes: [], resources }, blocks: [], signature: null, license: null },
  'pwpack/project.json': { schemaVersion: '1.0.0', id: 'a', title: 'a', entrySurfaceId: 'home', surfaceOrder: ['home'], surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' } },
  'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [] },
  ...over,
})
const sourceOf = (files: Files): LibrarySource => ({
  list: async () => ['a'],
  read: async <T,>(_id: string, path: string) => {
    if (!(path in files)) throw new Error(`${path} → 404`)
    return structuredClone(files[path]) as T
  },
})
const session = (): AuthBridge =>
  ({ session: { user: { id: 'u1' } }, lastError: undefined, init: async () => undefined, loginWithPkce: () => undefined, logout: () => undefined, getAccessToken: async () => 'host-token', getDoorToken: async () => undefined, subscribe: () => () => undefined }) as unknown as AuthBridge

let draws: Record<string, unknown>[]
let open: AppInstance[]
/** Every request, with the token it carried. */
let asked: { url: string; auth: string | undefined }[]

beforeEach(() => {
  draws = []
  open = []
  asked = []
  document.body.innerHTML = '<div id="t"></div>'
  sessionStorage.clear()
  win.PWFabric = { render: (_t, _s, options) => (draws.push(options as unknown as Record<string, unknown>), { update: () => undefined, unmount: () => undefined }), loadBlocks: async () => undefined }
  vi.stubGlobal('__pwfabric_runtime', runtime)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    asked.push({ url: String(url), auth: init?.headers?.['Authorization'] })
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  for (const i of open) i.unmount()
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function openApp(files: Files, over: Partial<AppLibraryOptions> = {}): Promise<Record<string, unknown>> {
  const library = createAppLibrary({ source: sourceOf(files), blocks: staticBlocks([], {}), session: session(), host, renderer: './e.js', address: memoryAddress('/'), ...over })
  open.push(await library.open('a', { target: document.getElementById('t') as HTMLElement }))
  await vi.waitFor(() => expect(draws.length).toBeGreaterThan(0))
  return draws[0] as Record<string, unknown>
}
const tokensTo = (): string[] => asked.filter((a) => a.auth !== undefined).map((a) => new URL(a.url).origin)
const said = (): string => [...vi.mocked(console.error).mock.calls, ...vi.mocked(console.warn).mock.calls].flat().map(String).join('\n')

const engine = (address: string) => ({ connection: 'files', atomId: 'Rest', kind: 'connector', engine: { host: address, path: '/{entityType}', auth: { type: 'bearer' }, read: { id: 'id' } } })
const connection = (over: object = {}) => ({ connections: [{ name: 'files', ...over }] })
async function download(options: Record<string, unknown>): Promise<{ success: boolean; error?: string } | undefined> {
  const engines = (options['connections'] as { engines: { resolve(c: string): Promise<{ download(p: string): Promise<{ success: boolean; error?: string }> } | null> } }).engines
  return (await engines.resolve('files'))?.download('/x.json').catch((e: unknown) => ({ success: false, error: String(e) }))
}
const dataToken = (options: Record<string, unknown>, ref: string): Promise<string | null> =>
  (options['dataServiceConfig'] as { getAccessToken(ref?: string): Promise<string | null> }).getAccessToken(ref)

const policy = (url: string): Files => {
  const files = appFiles({ 'pwpack/appearance.json': { theme: {} }, 'pwpack/edit-policy.json': { version: 1, source: { url }, files: { 'appearance.json': { paths: { 'theme.colors.primary': { format: 'color' } } } } } })
  return { ...files, 'pwpack/project.json': { ...(files['pwpack/project.json'] as object), editPolicy: true } }
}

const withBase = (apiBase: string): Files => {
  const files = appFiles({ 'pwpack/auth.json': { provider: 'oauth2-pkce', issuer: 'https://login.example.com', clientId: 'c', apiBase } })
  return { ...files, 'pwpack/project.json': { ...(files['pwpack/project.json'] as object), identity: { required: false } } }
}

describe('tokenAddresses: the host’s token goes only to an address the host lists', () => {
  const rules = { tokenAddresses: [API] }
  it('a declared connection', async () => {
    const own = await openApp(appFiles({ 'pwpack/engines.json': [engine('api.example.com/v1')], 'pwpack/connections.json': connection() }), rules)
    expect(await download(own)).toMatchObject({ success: true })
    expect(tokensTo()).toEqual([API])
  })

  it.each([
    ['another host', 'other.example.org', {}],
    ['a host filled from the connection', '{base}', { config: { base: 'https://other.example.org' } }],
    ['a name before the host', 'api.example.com@other.example.org', {}],
    ['a longer host', 'api.example.com.other.example.org', {}],
    ['another host for a resource it names', 'other.example.org', { resource: API }],
  ])('not a declared connection on %s', async (_name, address, over) => {
    const options = await openApp(appFiles({ 'pwpack/engines.json': [engine(address)], 'pwpack/connections.json': connection(over) }), rules)
    const answer = await download(options)
    expect(tokensTo()).toEqual([])
    expect(answer?.success).toBe(false)
    expect(said()).toMatch(/tokenAddresses/)
  })

  it('the app files in a library', async () => {
    await openApp(policy(`${API}/files/{file}`), rules)
    await vi.waitFor(() => expect(tokensTo()).toEqual([API]))
  })
  it('not the app files at another address', async () => {
    await openApp(policy('https://other.example.org/{file}'), rules)
    await vi.waitFor(() => expect(said()).toMatch(/tokenAddresses/))
    expect(asked).toEqual([])
  })

  it('a source on the API address of auth.json, and no other', async () => {
    expect(await dataToken(await openApp(withBase(`${API}/v1`), rules), `${API}/v1`)).toBe('host-token')
    draws = []
    expect(await dataToken(await openApp(withBase('https://other.example.org'), rules), 'https://other.example.org')).toBeNull()
    expect(said()).toMatch(/tokenAddresses/)
  })

  it('with the host’s list, only the listed addresses, whatever resource the folder names', async () => {
    const listed = { tokenAddresses: ['https://api.example.com/v1/'] }
    const at = (address: string, resources?: string[]): Files => appFiles({ 'pwpack/engines.json': [engine(address)], 'pwpack/connections.json': connection() }, resources)
    for (const [address, resources] of [['api.example.com/v10', undefined], ['api.example.com/other', undefined], ['other.example.org', ['https://other.example.org']]] as const) {
      draws = []
      expect((await download(await openApp(at(address, resources ? [...resources] : undefined), listed)))?.success, address).toBe(false)
    }
    expect(tokensTo()).toEqual([])
    draws = []
    expect((await download(await openApp(at('api.example.com/v1'), listed)))?.success).toBe(true)
    expect(() => createAppLibrary({ source: sourceOf({}), blocks: staticBlocks([], {}), session: undefined, host, renderer: '', address: memoryAddress('/'), tokenAddresses: ['api.example.com'] })).toThrow(/tokenAddresses/)
  })
})

describe('an engine module of the folder', () => {
  const module = { connection: 'files', atomId: 'Own', kind: 'connector', moduleUrl: 'https://other.example.org/own.mjs', integrity: 'a'.repeat(64) }
  const files = appFiles({ 'pwpack/engines.json': [module], 'pwpack/connections.json': connection() })
  const state = (options: Record<string, unknown>): string | undefined =>
    (options['connections'] as { engines?: { getStatus(c: string): { state: string } } } | undefined)?.engines?.getStatus('files').state

  it('is not loaded when the host’s authorizeEngine does not say true', async () => {
    expect(state(await openApp(files, { authorizeEngine: () => 'yes' as never })) ?? 'unregistered').toBe('unregistered')
  })
  it('is loaded when the host allows it, asked with the entry and the app', async () => {
    const authorizeEngine = vi.fn(() => true)
    expect(state(await openApp(files, { authorizeEngine }))).not.toBe('unregistered')
    expect(authorizeEngine).toHaveBeenCalledWith(expect.objectContaining({ atomId: 'Own' }), 'a')
  })
})

describe('the icons of the folder', () => {
  it('are drawing elements only when a block gets them, as the build writes them', async () => {
    const good = ['<path d="M3 10a2 2 0 0 1 .7-1.5l7-6"/>', '<g fill="currentColor"><circle cx="7.5" cy="15.5" r="5.5"/></g>']
    const files = appFiles()
    const project = { ...(files['pwpack/project.json'] as object), icons: { good, mixed: ['<path d="M0 0h1" onclick="x()"/>'], bad: ['</svg><img src="x" onerror="x()">'], odd: 'no list', none: [7] } }
    const options = await openApp({ ...files, 'pwpack/project.json': project })
    expect(options['icons']).toEqual({ good, mixed: ['<path d="M0 0h1"/>'] })
  })
})

describe('without any setting', () => {
  it.each([
    ['another host', 'other.example.org', {}],
    ['another host for a resource it names', 'other.example.org', { resource: API }],
  ])('a declared connection on %s gets no token', async (_name, address, over) => {
    const answer = await download(await openApp(appFiles({ 'pwpack/engines.json': [engine(address)], 'pwpack/connections.json': connection(over) })))
    expect(tokensTo()).toEqual([])
    expect(answer?.success).toBe(false)
    expect(said()).toMatch(/add it to tokenAddresses of createAppLibrary/)
  })
  it('the address of the resource itself does, in a connection, the app files and a source', async () => {
    expect(await download(await openApp(appFiles({ 'pwpack/engines.json': [engine('api.example.com/v1')], 'pwpack/connections.json': connection() })))).toMatchObject({ success: true })
    expect(tokensTo()).toEqual([API])
    draws = []
    expect(await dataToken(await openApp(withBase(`${API}/v1`)), `${API}/v1`)).toBe('host-token')
    asked = []
    await openApp(policy(`${API}/files/{file}`))
    await vi.waitFor(() => expect(tokensTo()).toEqual([API]))
    expect(said()).not.toMatch(/tokenAddresses/)
  })
  it('app files and a source at another address do not', async () => {
    await openApp(policy('https://other.example.org/{file}'))
    await vi.waitFor(() => expect(said()).toMatch(/tokenAddresses/))
    draws = []
    expect(await dataToken(await openApp(withBase('https://other.example.org')), 'https://other.example.org')).toBeNull()
    expect(asked).toEqual([])
  })
  it('a resource that is no web address needs the host’s list', async () => {
    const files = appFiles({ 'pwpack/engines.json': [engine('api.example.com/v1')], 'pwpack/connections.json': connection() }, ['api://orders'])
    expect((await download(await openApp(files)))?.success).toBe(false)
    expect(tokensTo()).toEqual([])
    draws = []
    expect((await download(await openApp(files, { tokenAddresses: [`${API}/v1`] })))?.success).toBe(true)
    expect(tokensTo()).toEqual([API])
  })
  it('no engine module of the folder is loaded, and the console names the setting', async () => {
    const module = { connection: 'files', atomId: 'Own', kind: 'connector', moduleUrl: 'https://other.example.org/own.mjs', integrity: 'a'.repeat(64) }
    const options = await openApp(appFiles({ 'pwpack/engines.json': [module], 'pwpack/connections.json': connection() }))
    expect((options['connections'] as { engines?: { getStatus(c: string): { state: string } } } | undefined)?.engines?.getStatus('files').state ?? 'unregistered').toBe('unregistered')
    expect(said()).toMatch(/authorizeEngine of createAppLibrary/)
  })
})
