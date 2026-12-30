/**
 * The app library: the apps a host can open, and opening one.
 *
 * Lists the app folders (`<source>/<appId>/app.json`), asks `checkApp` (the one check) for each card's status, and
 * opens an app through `mountApp` with a broker session that holds only what the app declared. Nothing is read of
 * an app that does not open here.
 *
 * @module @pwfabric/runner/app-library
 */
import { prefixedAddress, type AddressAdapter } from './address-adapters.js'
import { checkApp, parseAppManifest, type AppStatus, scopedSession, type AppCheck, type AppManifest, type HostCapabilities } from './app-manifest.js'
import type { AuthBridge } from './auth.js'
import type { HostAppearance } from './color-scheme.js'
import type { BlockRegistry } from './block-registry.js'
import type { AppInstance, AppLinks } from './host-types.js'
import { mountApp } from './mount-app.js'
import { fetchJson } from './helpers.js'
import type { PwappEngineManifest } from './types.js'
import { isTokenSafeUrl, isUnderBasePath } from '@pwfabric/contracts/secure-url'

/** Where the app folders live: a folder served over HTTP (any source with the same shape can stand in). */
export interface LibrarySource {
  /** The app folder names the signed-in user can see. */
  list(): Promise<string[]>
  /** The JSON file at `path` inside the folder `appId` (`app.json`, `pwpack/project.json`, …). */
  read<T = unknown>(appId: string, path: string, headers?: Record<string, string>): Promise<T>
  /** The app's one-file bundle (`<appId>/app.bundle.json`); `null` when the folder has none. Absent: this source has no bundles. */
  readBundle?(appId: string): Promise<AppBundle | null>
  /** Makes a file taken from a bundle what `read` would have given: links to the app's own media resolved. Absent: the file is used as it is. */
  resolveFile?<T = unknown>(appId: string, path: string, doc: T): Promise<T>
  /**
   * Names this library (its address) for the browser-side bundle cache, and for the browser storage of the apps opened
   * from it. Absent: bundles are kept in memory only, and an app's storage is named by its folder and its `project.id`.
   */
  readonly scope?: string
}

/**
 * Everything a host reads for one app, in one file (written at build time next to `app.json`):
 * `files` maps a path inside the app folder (`app.json`, `pwpack/project.json`, the first page's receipt …) to its parsed JSON.
 * `hash` is the content hash the folder's `app.json` carries as `contentHash`; a bundle that disagrees with it is not used.
 */
export interface AppBundle {
  readonly v: 1
  readonly hash: string
  readonly files: Readonly<Record<string, unknown>>
}

export interface LibraryEntry extends AppCheck {
  readonly manifest: AppManifest
}

export interface OpenOptions {
  readonly target: HTMLElement
  readonly onTitle?: (title: string) => void
  readonly onNavigate?: (address: string) => void
  readonly onError?: (error: unknown) => void
}

export interface AppLibrary {
  /** Starts fetching an app's bundle and the block modules of its first page, in the background; never rejects, does nothing twice. */
  prefetch(appId: string): void
  /** The cards the person may see: an app whose audience does not include them is left out. */
  entries(): Promise<LibraryEntry[]>
  /** The status of one app by id (`no-access` for an audience the person is not in), or `missing` when there is no readable app.json. */
  check(appId: string): Promise<AppStatus | 'missing'>
  open(appId: string, options: OpenOptions): Promise<AppInstance>
}

export interface AppLibraryOptions {
  readonly source: LibrarySource
  /** The host's own blocks: every app runs on these. */
  readonly blocks: BlockRegistry
  /** The host's session, when signed in. */
  readonly session: AuthBridge | undefined
  readonly host: HostCapabilities
  readonly renderer: string
  /** The host's own address: an app lives under `/<appId>` of it. */
  readonly address: AddressAdapter
  readonly services?: Readonly<Record<string, unknown>>
  /** The host's colour scheme, followed by the apps that ask to (`host.followTheme`). */
  readonly appearance?: HostAppearance
  /**
   * The addresses {@link session}'s tokens may be sent to (`https://api.example.com/v1`: that address and what is
   * under it), for every app of the library. With the list, no other address gets one, whatever the app's folder
   * says. Without it, a token goes only to the web address of the resource it is for: list the addresses when a
   * resource is no web address (`api://…`), when its API answers at another one, or when the session does not tell
   * resources apart.
   */
  readonly tokenAddresses?: readonly string[]
  /**
   * Whether an engine module an app's folder names may be loaded and run in the page. Its `integrity` is written by
   * the same folder and vouches for nothing. Absent: none is loaded.
   */
  readonly authorizeEngine?: (entry: PwappEngineManifest[number], appId: string) => boolean
}

/** The addresses of a host's list, checked: one that could take no token is the host's mistake, said at once. */
function tokenAddressesOf(list: readonly string[]): URL[] {
  return list.map((address) => {
    if (!isTokenSafeUrl(address)) throw new Error(`[pwapp] createAppLibrary: tokenAddresses takes absolute https addresses, not "${address}"`)
    return new URL(address)
  })
}

/** The web address a resource is, when it is one: its whole origin. */
function originOf(resource: string | undefined): URL[] {
  return resource !== undefined && isTokenSafeUrl(resource) ? [new URL('/', resource)] : []
}

function isUnder(address: string, base: URL): boolean {
  if (!isTokenSafeUrl(address)) return false
  const at = new URL(address)
  return at.origin === base.origin && isUnderBasePath(at.pathname, base.pathname)
}

/** An app id is the folder name under the library: lower-case letters, digits and dashes. */
export const APP_ID = /^[a-z0-9][a-z0-9-]*$/

const LIST_TTL_MS = 30_000
const CACHE_NAME = 'pwapps-bundles-v1'

/** The browser-side copy of bundles, keyed by library, app and content hash: a changed app is a new key. Definitions only: no token and no data is ever put here. */
const bundleCache = {
  url: (scope: string, appId: string, hash?: string): string => `https://pwapps-cache.invalid/${encodeURIComponent(scope)}/${appId}/${hash ?? ''}`,
  async get(scope: string | undefined, appId: string, hash: string): Promise<AppBundle | null> {
    if (!scope || typeof caches === 'undefined') return null
    try {
      const hit = await (await caches.open(CACHE_NAME)).match(this.url(scope, appId, hash))
      const b = hit ? ((await hit.json()) as AppBundle) : null
      return b && b.v === 1 && b.hash === hash ? b : null
    } catch {
      return null
    }
  },
  async put(scope: string | undefined, appId: string, b: AppBundle): Promise<void> {
    if (!scope || typeof caches === 'undefined') return
    try {
      const cache = await caches.open(CACHE_NAME)
      const prefix = this.url(scope, appId)
      for (const k of await cache.keys()) if (k.url.startsWith(prefix)) await cache.delete(k)
      await cache.put(this.url(scope, appId, b.hash), new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } }))
    } catch {
      /* no browser cache here: the memory copy stays */
    }
  },
}

export function createAppLibrary(o: AppLibraryOptions): AppLibrary {
  const src = o.source
  const allowed = o.tokenAddresses ? tokenAddressesOf(o.tokenAddresses) : undefined
  /** Said once per app and thing refused: a page asks at every request. */
  const refused = new Set<string>()
  const refuse = (key: string, message: string): false => {
    if (!refused.has(key)) console.error(`[pwapp] ${message}`)
    refused.add(key)
    return false
  }
  /** Whether a token for `resource` (none named: the first the app declares, as `scopedSession` answers) may go to `address`. */
  const tokenRule = (appId: string, manifest: AppManifest) => (address: string, resource?: string): boolean => {
    const wanted = resource ?? manifest.requires.resources?.[0]
    if ((allowed ?? originOf(wanted)).some((base) => isUnder(address, base))) return true
    return refuse(
      `${appId} ${address}`,
      `"${appId}": no token is sent to ${address}: ${allowed ? 'it is not in tokenAddresses' : `it is not the address of the resource the token is for (${wanted ?? 'none declared'})`}. If the app may use it, add it to tokenAddresses of createAppLibrary.`
    )
  }
  const engineRule = (appId: string) => (entry: PwappEngineManifest[number]): boolean => {
    if (o.authorizeEngine) return o.authorizeEngine(entry, appId) === true
    return refuse(`${appId} module ${entry.connection}`, `"${appId}": the engine module of connection "${entry.connection}" is not loaded. If the app may run it, allow it with authorizeEngine of createAppLibrary.`)
  }
  const fresh = (at: number): boolean => Date.now() - at < LIST_TTL_MS

  // THE LIST AND EVERY app.json ARE READ ONCE: the card list, the status check and the open all ask for the same files.
  let listed: { at: number; p: Promise<string[]> } | undefined
  const idsOf = (): Promise<string[]> => {
    if (listed && fresh(listed.at)) return listed.p
    const p = src.list()
    listed = { at: Date.now(), p }
    p.catch(() => {
      if (listed?.p === p) listed = undefined
    })
    return p
  }
  const manifests = new Map<string, { at: number; p: Promise<AppManifest> }>()
  const manifestOf = (id: string): Promise<AppManifest> => {
    const hit = manifests.get(id)
    if (hit && fresh(hit.at)) return hit.p
    const p = src.read(id, 'app.json').then(parseAppManifest)
    manifests.set(id, { at: Date.now(), p })
    p.catch(() => {
      if (manifests.get(id)?.p === p) manifests.delete(id)
    })
    return p
  }

  // THE BUNDLE: the browser's copy (keyed by the hash app.json carries), else one request; used only when it is the version app.json names.
  const bundles = new Map<string, Promise<AppBundle | null>>()
  const bundleOf = (id: string, manifest: AppManifest): Promise<AppBundle | null> => {
    const hash = (manifest as { contentHash?: unknown }).contentHash
    if (!src.readBundle || typeof hash !== 'string' || !hash) return Promise.resolve(null)
    const key = `${id}@${hash}`
    let p = bundles.get(key)
    if (!p) {
      p = (async (): Promise<AppBundle | null> => {
        const kept = await bundleCache.get(src.scope, id, hash)
        if (kept) return kept
        const got = await src.readBundle!(id)
        if (!got || got.v !== 1 || got.hash !== hash || typeof got.files !== 'object' || got.files === null) return null
        void bundleCache.put(src.scope, id, got)
        return got
      })().catch((err: unknown) => {
        console.warn(`[pwapp] the bundle of "${id}" could not be read; its files are read one by one`, err)
        return null
      })
      bundles.set(key, p)
      void p.then((b) => {
        if (!b && bundles.get(key) === p) bundles.delete(key)
      })
    }
    return p
  }

  /** The block modules of the first page start loading now (the layout's and the entry page's blocks), beside everything else. */
  const warmFirstPage = (b: AppBundle): void => {
    try {
      const project = b.files['pwpack/project.json'] as { entrySurfaceId?: string; surfaceReceiptFiles?: Record<string, string>; layoutReceiptFile?: string } | undefined
      const entry = project?.entrySurfaceId
      const files = [entry ? project?.surfaceReceiptFiles?.[entry] : undefined, project?.layoutReceiptFile]
      for (const f of files) {
        const receipt = f ? (b.files[`pwpack/${f}`] as { blocks?: unknown } | undefined) : undefined
        if (receipt?.blocks) o.blocks.warm(receipt.blocks)
      }
    } catch {
      /* warming is only a head start */
    }
  }

  // An app's files: from its bundle when it holds the file, else one request each (a file asked twice is read once).
  function appFiles(id: string, bundle: Promise<AppBundle | null>): <T>(path: string, headers?: Record<string, string>) => Promise<T> {
    const singles = new Map<string, Promise<unknown>>()
    return async <T,>(path: string, headers?: Record<string, string>): Promise<T> => {
      const b = await bundle
      if (b && Object.prototype.hasOwnProperty.call(b.files, path)) {
        const doc = structuredClone(b.files[path]) as T
        return path.startsWith('pwpack/') && src.resolveFile ? src.resolveFile<T>(id, path, doc) : doc
      }
      if (headers && Object.keys(headers).length > 0) return src.read<T>(id, path, headers)
      let p = singles.get(path)
      if (!p) {
        p = src.read<T>(id, path)
        singles.set(path, p)
        p.catch(() => singles.delete(path))
      }
      return structuredClone(await p) as T
    }
  }

  async function entries(): Promise<LibraryEntry[]> {
    const ids = await idsOf()
    const read = await Promise.all(
      ids.map(async (id): Promise<LibraryEntry | null> => {
        try {
          const manifest = await manifestOf(id)
          if (manifest.visible === false) return null
          const check = checkApp(manifest, o.host)
          return check.status === 'no-access' ? null : { manifest, ...check }
        } catch (err) {
          console.warn(`[pwapp] the app folder "${id}" has no readable app.json; no card`, err)
          return null
        }
      })
    )
    return read.filter((e): e is LibraryEntry => e !== null).sort((a, b) => (a.manifest.order ?? 1000) - (b.manifest.order ?? 1000))
  }

  async function check(appId: string): Promise<AppStatus | 'missing'> {
    if (!APP_ID.test(appId)) return 'missing'
    try {
      return checkApp(await manifestOf(appId), o.host).status
    } catch {
      return 'missing'
    }
  }

  const prefetched = new Set<string>()
  function prefetch(appId: string): void {
    if (!APP_ID.test(appId) || prefetched.has(appId)) return
    prefetched.add(appId)
    void (async () => {
      try {
        const manifest = await manifestOf(appId)
        if (checkApp(manifest, o.host).status !== 'opens') return
        const b = await bundleOf(appId, manifest)
        if (b) warmFirstPage(b)
      } catch {
        prefetched.delete(appId)
      }
    })()
  }

  async function open(appId: string, options: OpenOptions): Promise<AppInstance> {
    if (!APP_ID.test(appId)) throw new Error(`[pwapp] "${appId}" is not an app id (a folder name: a-z, 0-9, -)`)
    const manifest = await manifestOf(appId)
    const check = checkApp(manifest, o.host)
    if (check.status !== 'opens') throw new Error(`[pwapp] "${appId}" does not open here: ${check.status}`)
    // the bundle and the folder list are asked for together; the first page's block modules start as soon as the bundle is in
    const bundle = bundleOf(appId, manifest)
    void bundle.then((b) => b && warmFirstPage(b))
    const read = appFiles(appId, bundle)
    const known = new Set(await idsOf())
    // Two libraries without a name may hold a folder of the same name: the app's own id tells them apart.
    const own = src.scope ? undefined : await read<{ id?: string; title?: string }>('pwpack/project.json').catch(() => undefined)
    const ownId = own ? `:${own.id ?? own.title ?? ''}` : ''
    const join = (id: string, address: string): string => `/${id}${address === '/' ? '' : address.replace(/^\/(?=[?#])/, '')}`
    // Links to sibling apps (`app:<id>/<page>`): `/<id>/<page>` of the host's own address. Another app's id is never an own page.
    const appLinks: AppLinks = {
      href: (id, address) => (known.has(id) && id !== appId ? o.address.href(join(id, address)) : `app:${id}${address === '/' ? '' : address}`),
      resolve(href) {
        const outer = o.address.parse(href)
        if (outer === null) return null
        const m = /^\/([a-z0-9][a-z0-9-]*)(?:(\/[^?#]*)?([?#].*)?)$/.exec(outer)
        if (!m || m[1] === appId || !known.has(m[1] as string)) return null
        return { appId: m[1] as string, address: `${m[2] ?? ''}${m[3] ?? ''}` || '/' }
      },
      go: (id, address) => o.address.write(join(id, address), 'push'),
    }
    return mountApp({
      appLinks,
      target: options.target,
      source: { read: <T,>(file: string, headers?: Record<string, string>) => read<T>(`pwpack/${file}`, headers) },
      blocks: o.blocks,
      engines: () => read<PwappEngineManifest>('pwpack/engines.json').catch(() => null),
      authorizeEngine: engineRule(appId),
      authorizeTokenAddress: tokenRule(appId, manifest),
      address: prefixedAddress(o.address, `/${appId}`),
      ...(o.session ? { session: scopedSession(o.session, manifest.requires) } : {}),
      renderer: o.renderer,
      // Not the id the app's own files say: two folders may say the same one, and would read each other's rows, state and choices.
      storageScope: `library:${src.scope ?? ''}#${appId}${ownId}`,
      // The host's bell and account menu always replace the app's; theme and language only when the app asks to follow.
      // `hub.address` lets a block of the child app go back to the hub's card list (the bottom nav's "all apps" row); the library and the rest stay with the hub itself.
      services: { hub: { address: o.address }, ...o.services, embedded: { followTheme: manifest.host?.followTheme === true, followLanguage: manifest.host?.followLanguage === true } },
      ...(o.appearance && manifest.host?.followTheme === true ? { appearance: o.appearance } : {}),
      ...(options.onTitle ? { onTitle: options.onTitle } : {}),
      ...(options.onNavigate ? { onNavigate: options.onNavigate } : {}),
      ...(options.onError ? { onError: options.onError } : {}),
    })
  }

  return { entries, check, open, prefetch }
}

const mediaPrefix = 'pwpack/media/'
function pointMedia<T>(value: T, base: string): T {
  if (typeof value === 'string') return (value.startsWith(mediaPrefix) ? `${base}/${value}` : value) as T
  if (Array.isArray(value)) return value.map((v) => pointMedia(v, base)) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, pointMedia(v, base)])) as T
  return value
}

/**
 * A library over HTTP: `<base>/?list` answers the folder names, `<base>/<appId>/<path>` the files. Links to the
 * app's own media (`pwpack/media/…`) are made absolute, so they resolve under the app's folder and not the host's.
 */
export function httpLibrarySource(base: string): LibrarySource {
  const root = base.replace(/\/+$/, '')
  const point = <T,>(appId: string, path: string, json: T): T => (path.startsWith('pwpack/') ? pointMedia(json, `${root}/${appId}`) : json)
  return {
    scope: root,
    list: () => fetchJson<string[]>(`${root}/?list`),
    read: async <T,>(appId: string, path: string, headers?: Record<string, string>) => point(appId, path, await fetchJson<T>(`${root}/${appId}/${path}`, headers)),
    readBundle: async (appId) => {
      const res = await fetch(`${root}/${appId}/app.bundle.json`)
      return res.ok ? ((await res.json()) as AppBundle) : null
    },
    resolveFile: async <T,>(appId: string, path: string, doc: T) => point(appId, path, doc),
  }
}
