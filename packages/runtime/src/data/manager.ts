/**
 * Data Service (formerly Data Capability Manager)
 *
 * Default implementation of the data service
 *
 * Provides data source registration, resolution, fetch with caching,
 * and live data bindings for surfaces.
 *
 * @module @pwfabric/runtime/data/manager
 */

import { insecureTokenUrlReason } from '@pwfabric/contracts'
import { ownProperty } from '../binding/own-property.js'
import { applyEntityQuery, paginationOf } from '../entity/apply-query.js'
import type { EntityQuery } from '../entity/types.js'
import type {
  DataPageInfo,
  DataServiceInterface,
  DataServiceConfig,
  DataSourceDefinition,
  DataFetchOptions,
  DataFetchResult,
  DataFetchError,
  DataFetchMetadata,
  DataBinding,
  LiveDataBinding,
  DataBindingState,
  DataBindingListener,
  DataResolveContext,
} from './types.js'

// ============================================================
// CACHE ENTRY
// ============================================================

interface CacheEntry<T> {
  data: T
  timestamp: number
  ttl: number
}

// ============================================================
// DATA SERVICE
// ============================================================

/**
 * The list, out of whatever the endpoint wrapped it in.
 *
 * `returns` names the property holding the array — `data` for ours,
 * `products` for DummyJSON, absent when the body already IS the array. Three
 * shapes were in circulation and the binding context received whichever one
 * came back, so a block bound to a list could not take all three.
 *
 * A named path that is not there THROWS rather than yielding undefined: a
 * silently empty panel is the failure this field exists to end, and "the
 * endpoint answered, but not with what the plan said" is a sentence the user
 * can act on.
 */
/** A ref that is a plain name (not an address): letters, digits, `_` and `-`, starting with a letter. Nothing else is. */
const REF_NAME = /^[a-z][a-z0-9_-]*$/i

/**
 * Whether `url` is under `base` (same origin, same path prefix), both read against the page the
 * way the browser reads them. Unresolvable: no. One parser decides, so what is checked is what is fetched.
 */
function urlUnder(base: string, url: string): boolean {
  const page = (globalThis as { location?: { href?: string } }).location?.href
  try {
    const b = new URL(base, page)
    const t = new URL(url, page)
    if (b.protocol !== 'https:' && b.protocol !== 'http:') return false
    const dir = b.pathname.replace(/\/+$/, '')
    return t.origin === b.origin && (dir === '' || t.pathname === dir || t.pathname.startsWith(dir + '/'))
  } catch {
    return false
  }
}

/**
 * Whether the credential `ref` may carry the visitor's token to `url`. The host's `refBase` names
 * the base a ref belongs to (unknown: no token); without it, a plain name is the host's own and
 * anything else is an address that `url` must be under. Fails closed.
 */
function refCoversUrl(ref: string, url: string, refBase: ((ref: string) => string | undefined) | undefined): boolean {
  if (refBase) {
    const base = refBase(ref)
    return base !== undefined && urlUnder(base, url)
  }
  return REF_NAME.test(ref) || urlUnder(ref, url)
}

function isPlatformOrigin(url: string, platformApiOrigin: string | undefined): boolean {
  if (!platformApiOrigin) return false
  try {
    // A relative endpoint is same-document, which is our own by definition.
    if (isHostless(url)) return true
    return new URL(url).origin === new URL(platformApiOrigin).origin
  } catch {
    return false
  }
}

/**
 * Does `url` name no host: a path (`/api/x`, `x`, `?q=1`) the document's own
 * origin answers? A scheme (`https:`) or `//host` names one.
 */
function isHostless(url: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[/\\]{2}/.test(url)
}

/**
 * The fetch credentials mode of one request. The platform's own origin
 * authenticates by cookie (`include`). An address with no host is the page's
 * own origin, and a cookie the host set for it (an HttpOnly session, say)
 * must ride along: `same-origin`. Every other origin never receives one.
 */
function credentialsFor(url: string, platformApiOrigin: string | undefined): RequestCredentials {
  if (isPlatformOrigin(url, platformApiOrigin)) return 'include'
  return isHostless(url) ? 'same-origin' : 'omit'
}

/**
 * What a non-OK response says about itself: `{ error: { code, message } }`
 * when it is our API (or anyone keeping the same envelope), `{ error: "text" }`
 * when the server keeps it short, nothing when the body is absent, not JSON,
 * or not that shape. Never throws — a refusal without a readable body is
 * still a refusal with a status.
 */
async function readRefusal(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const body = (await response.json()) as { error?: unknown } | null
    const error = body?.error
    if (typeof error === 'string') return error.trim() ? { message: error.trim() } : {}
    if (!error || typeof error !== 'object') return {}
    const fields = error as { code?: unknown; message?: unknown }
    return {
      ...(typeof fields.code === 'string' ? { code: fields.code } : {}),
      ...(typeof fields.message === 'string' && fields.message ? { message: fields.message } : {}),
    }
  } catch {
    return {}
  }
}

/**
 * A request with a file in its body (a `FormData`, or the file itself) sent over `XMLHttpRequest`, the one way a
 * browser reports how much of an upload has gone, and its answer as a
 * `Response` so the caller reads it like any other. Cookies follow the
 * request's `credentials` mode; an abort of `signal` cancels the request.
 */
export function uploadWithProgress(url: string, init: RequestInit, onProgress: (fraction: number) => void): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const signal = init.signal ?? undefined
    const aborted = (): Error => Object.assign(new Error('Request was aborted'), { name: 'AbortError' })
    if (signal?.aborted) return reject(aborted())
    xhr.open(init.method ?? 'POST', url)
    xhr.withCredentials = init.credentials === 'include'
    for (const [name, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) xhr.setRequestHeader(name, value)
    xhr.responseType = 'text'
    if (xhr.upload) {
      xhr.upload.onprogress = (e: ProgressEvent) => {
        if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total))
      }
    }
    const onAbort = (): void => xhr.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = (): void => signal?.removeEventListener('abort', onAbort)
    xhr.onload = () => {
      done()
      onProgress(1)
      const headers = new Headers()
      for (const line of xhr.getAllResponseHeaders().trim().split(/\r?\n/)) {
        const at = line.indexOf(':')
        if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim())
      }
      const bodiless = xhr.status === 204 || xhr.status === 205 || xhr.status === 304
      resolve(new Response(bodiless ? null : xhr.responseText, { status: xhr.status, statusText: xhr.statusText, headers }))
    }
    xhr.onerror = () => {
      done()
      reject(new TypeError('Network request failed'))
    }
    xhr.ontimeout = xhr.onerror
    xhr.onabort = () => {
      done()
      reject(aborted())
    }
    xhr.send(init.body as XMLHttpRequestBodyInit)
  })
}

/**
 * `path` under `base` (a write that names its own address). It stays under the
 * source's address: `..` or `.` as a segment is refused, as is a path that
 * names a host. A query string in `path` is kept, and one already on `base` is
 * moved behind it.
 */
/**
 * A record id as it is used, or null when it is no id — the ONE condition the
 * page (recordId, a write's id) and the request share: text or a number,
 * trimmed, not empty, not `.` or `..`, no control character, no unresolved
 * `{{…}}`. The request encodes what this returns once.
 */
export function recordIdText(id: unknown): string | null {
  if (typeof id !== 'string' && typeof id !== 'number') return null
  const text = String(id).trim()
  // eslint-disable-next-line no-control-regex
  if (text === '' || text === '.' || text === '..' || text.includes('{{') || /[\u0000-\u001f\u007f]/.test(text)) return null
  return text
}

/**
 * Why a write's own `path` cannot be used, or undefined when it can — the ONE
 * check the write action and the request share. Read as the request reads it:
 * trimmed, cut at `?` or `#`, leading slashes stripped. Refused: no segment
 * left (`""`, `"/"`, `"?x"`, `"//"`), an empty segment inside or at the end
 * (`a//b`, `items/`: an expression that resolved to nothing), `.` or `..` (also
 * encoded), and a path that names a scheme.
 */
export function writePathProblem(path: unknown): string | undefined {
  if (typeof path !== 'string' && typeof path !== 'number') return 'it resolved to nothing'
  // Normalise nothing away: a control character or a backslash anywhere is
  // read differently by browsers and servers, so the path is refused first.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(String(path))) return 'it holds a control character'
  if (String(path).includes('\\')) return 'it holds a backslash'
  const tail = String(path).trim().replace(/^\/+/, '')
  const [segments = ''] = tail.split(/[?#]/, 1)
  if (segments === '') return 'it names no segment under the source'
  if (/^[a-z][a-z0-9+.-]*:/i.test(segments)) return "it names another address, not one under the source's"
  const parts = segments.split('/')
  if (parts.some((s) => s.trim() === '')) return 'one of its segments is empty (an expression that resolved to nothing)'
  // An allowlist of what a segment may hold (RFC 3986 pchar, letters of any
  // language, and percent-encodings that are whole): anything else is refused.
  if (!parts.every((seg) => /^(?:[\p{L}\p{N}\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})+$/u.test(seg))) return 'one of its segments holds a character a path may not'
  // Each segment as the server will read it: decoded once. A segment that does
  // not decode, or decodes to a separator, a backslash, a control character,
  // a `%` (double encoding), or `.` / `..`, is refused.
  for (const seg of parts) {
    let d: string
    try {
      d = decodeURIComponent(seg)
    } catch {
      return 'one of its segments is not a whole percent-encoding'
    }
    // eslint-disable-next-line no-control-regex
    if (/[/\\%;\u0000-\u001f\u007f]/.test(d)) return 'one of its segments decodes to a separator, a path parameter, a control character or another encoding'
    // Padding some servers strip (`..%20`) is refused, so the name compared is the name used.
    if (d !== d.trim()) return 'one of its segments is padded with spaces'
    if (d === '' || d === '.' || d === '..') return "it climbs out of the source's address"
  }
  return undefined
}

export function underAddress(base: string, path: string): string {
  const problem = writePathProblem(path)
  if (problem) throw new Error(`The write's path "${path}" must stay under the source's address: ${problem}`)
  const tail = path.trim().replace(/^\/+/, '')
  const [segments = ''] = tail.split(/[?#]/, 1)
  const at = base.search(/[?#]/)
  const head = (at >= 0 ? base.slice(0, at) : base).replace(/\/+$/, '')
  const rest = at >= 0 ? base.slice(at) : ''
  const suffix = tail.slice(segments.length)
  const out = `${head}/${segments}${suffix}${suffix === '' ? rest : suffix.startsWith('?') && rest.startsWith('?') ? `&${rest.slice(1)}` : ''}`
  // Defence in depth: resolved as a browser resolves it, the address is still
  // on the base's origin and under its path.
  const probe = 'https://pw.invalid'
  try {
    const b = new URL(head + '/', probe)
    const o = new URL(out, probe)
    if (o.origin !== b.origin || !o.pathname.startsWith(b.pathname)) throw new Error('outside')
  } catch {
    throw new Error(`The write's path "${path}" must stay under the source's address`)
  }
  return out
}

function pluck(body: unknown, path: string | undefined): unknown {
  if (!path) return body
  let node: unknown = body
  for (const key of path.split('.')) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      throw new Error(`Response has no '${path}' — nothing at '${key}'`)
    }
    node = ownProperty(node, key)
  }
  if (node === undefined) throw new Error(`Response has no '${path}'`)
  return node
}

/** `pluck`, with `undefined` where the answer holds nothing at the path. */
function pluckOrNothing(body: unknown, path: string | undefined): unknown {
  try {
    return pluck(body, path)
  } catch {
    return undefined
  }
}

/**
 * What `returns` left behind: the body's top-level fields other than the one
 * the rows were plucked from. `{ products, total, skip, limit }` with
 * `returns: "products"` → `{ total, skip, limit }`; with `returns: "data.items"`
 * every top-level field except `data`.
 */
function envelopeOf(body: unknown, path: string | undefined): Record<string, unknown> | undefined {
  if (!path || !body || typeof body !== 'object' || Array.isArray(body)) return undefined
  const head = path.split('.')[0] ?? path
  const rest: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (k !== head) rest[k] = v
  }
  return rest
}

/** A REST answer on its way out of `executeFetch`: rows plus what came with them. */
class RestAnswer {
  constructor(
    readonly data: unknown,
    readonly status: number,
    readonly envelope: Record<string, unknown> | undefined,
    readonly page?: DataPageInfo
  ) {}
}

/**
 * The list parameters of data-protocol §5.1 for a query a server applies:
 * `filter` (JSON), `sort` (`field:dir,…`), `offset` and `limit` (`page`
 * sent as its offset). Appended to `url`, after any it already carries.
 */
function withListParams(url: string, query: EntityQuery | undefined): string {
  if (!query) return url
  const params = new URLSearchParams()
  if (query.filter && typeof query.filter === 'object') params.set('filter', JSON.stringify(query.filter))
  const sort = Array.isArray(query.sort)
    ? query.sort
        .filter((s) => s && typeof s.field === 'string' && s.field)
        .map((s) => `${s.field}:${s.direction === 'desc' ? 'desc' : 'asc'}`)
    : []
  if (sort.length > 0) params.set('sort', sort.join(','))
  if (typeof query.search === 'string' && query.search.trim()) params.set('search', query.search.trim())
  const cut = paginationOf(query.pagination)
  if (cut) {
    if (cut.offset > 0) params.set('offset', String(cut.offset))
    if (cut.limit !== undefined) params.set('limit', String(cut.limit))
  }
  const qs = params.toString()
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url
}

/** `meta` of a record list answer (data-protocol §5): `{ meta: { total, offset } }`. */
function listMetaOf(body: unknown): { total?: number; offset?: number } {
  const meta = body && typeof body === 'object' && !Array.isArray(body) ? (body as { meta?: unknown }).meta : undefined
  if (!meta || typeof meta !== 'object') return {}
  const m = meta as Record<string, unknown>
  return {
    ...(typeof m.total === 'number' && Number.isFinite(m.total) ? { total: m.total } : {}),
    ...(typeof m.offset === 'number' && Number.isFinite(m.offset) ? { offset: m.offset } : {}),
  }
}

/**
 * Default implementation of the DataServiceInterface.
 *
 * Accepts optional DataServiceConfig for default cache TTL, retry, and timeout.
 */
export class DataService implements DataServiceInterface {
  private readonly sources = new Map<string, DataSourceDefinition>()
  private readonly cache = new Map<string, CacheEntry<unknown>>()
  private readonly bindings = new Map<string, DefaultLiveDataBinding<unknown>>()
  readonly config: DataServiceConfig

  constructor(config?: DataServiceConfig) {
    this.config = config ?? {}
  }

  registerSource<T>(definition: DataSourceDefinition<T>): void {
    if (this.sources.has(definition.id)) {
      throw new Error(`Data source '${definition.id}' is already registered`)
    }
    this.sources.set(definition.id, definition as DataSourceDefinition)
  }

  resolveDataSource(sourceId: string): DataSourceDefinition | undefined {
    return this.sources.get(sourceId)
  }

  hasSource(sourceId: string): boolean {
    return this.sources.has(sourceId)
  }

  async fetchData<T>(sourceId: string, options?: DataFetchOptions): Promise<DataFetchResult<T>> {
    const source = this.sources.get(sourceId)
    if (!source) {
      return {
        success: false,
        error: {
          type: 'not_found',
          message: `Data source '${sourceId}' not found`,
        },
      }
    }

    // A write is never answered from the read cache, and never fills it: the
    // record a POST returns is not the list a reader asked for.
    const isWrite = (options?.method ?? source.method ?? 'GET') !== 'GET'

    // Check cache
    if (!isWrite && !options?.skipCache && source.cache?.enabled) {
      const cacheKey = source.cache.key ?? `data:${sourceId}`
      const cached = this.getFromCache<T>(cacheKey)
      if (cached !== undefined) {
        return {
          success: true,
          data: cached,
          metadata: {
            duration: 0,
            fromCache: true,
            timestamp: Date.now(),
          },
        }
      }
    }

    const startTime = Date.now()

    try {
      const fetched = await this.executeFetch(source, options)
      // A REST answer carries its status and envelope beside the rows.
      const rawData = fetched instanceof RestAnswer ? fetched.data : fetched
      const data = source.transform ? source.transform(rawData) : rawData

      const duration = Date.now() - startTime
      const metadata: DataFetchMetadata = {
        duration,
        fromCache: false,
        timestamp: Date.now(),
        ...(fetched instanceof RestAnswer
          ? {
              status: fetched.status,
              ...(fetched.envelope ? { envelope: fetched.envelope } : {}),
              ...(fetched.page ? { page: fetched.page } : {}),
            }
          : {}),
      }

      // Store in cache — use source-level TTL, fall back to service config, then default
      if (!isWrite && source.cache?.enabled) {
        const cacheKey = source.cache.key ?? `data:${sourceId}`
        const ttl =
          source.cache.ttl ??
          (this.config.defaultCacheTtl ? this.config.defaultCacheTtl * 1000 : 60_000)
        this.setCache(cacheKey, data, ttl)
      }

      return { success: true, data: data as T, metadata }
    } catch (err) {
      const duration = Date.now() - startTime
      const error = this.toFetchError(err, duration)
      return { success: false, error }
    }
  }

  bindData<T>(binding: DataBinding<T>): LiveDataBinding<T> {
    const liveBinding = new DefaultLiveDataBinding<T>(binding, this)
    this.bindings.set(binding.id, liveBinding as DefaultLiveDataBinding<unknown>)
    return liveBinding
  }

  unregisterSource(sourceId: string): boolean {
    if (!this.sources.has(sourceId)) {
      return false
    }
    this.sources.delete(sourceId)
    // Invalidate cache
    const cacheKey = `data:${sourceId}`
    this.cache.delete(cacheKey)
    return true
  }

  getSourceIds(): readonly string[] {
    return Array.from(this.sources.keys())
  }

  clear(): void {
    this.sources.clear()
    this.cache.clear()
    for (const binding of this.bindings.values()) {
      binding.dispose()
    }
    this.bindings.clear()
  }

  // ============================================================
  // PRIVATE METHODS
  // ============================================================

  private async executeFetch(
    source: DataSourceDefinition,
    options?: DataFetchOptions
  ): Promise<unknown> {
    switch (source.kind) {
      case 'static':
        // The query is applied to static rows like to fetched ones: a static
        // list declared `sort: name asc` or `filter: featured eq true` is
        // bound sorted and filtered (data-protocol §3).
        return source.query && Array.isArray(source.staticData)
          ? applyEntityQuery(source.staticData as Record<string, unknown>[], source.query).items
          : source.staticData

      case 'state': {
        const context: DataResolveContext = {
          params: options?.params ?? {},
          ...(options?.signal ? { signal: options.signal } : {}),
        }
        if (source.compute) {
          return source.compute(context)
        }
        return source.staticData
      }

      case 'computed': {
        if (!source.compute) {
          throw new Error(`Computed data source '${source.id}' has no compute function`)
        }
        const context: DataResolveContext = {
          params: options?.params ?? {},
          ...(options?.signal ? { signal: options.signal } : {}),
        }
        return source.compute(context)
      }

      case 'rest': {
        if (!source.endpoint) {
          throw new Error(`REST data source '${source.id}' has no endpoint`)
        }
        return this.fetchRest(source, options)
      }

      case 'graphql': {
        if (!source.endpoint) {
          throw new Error(`GraphQL data source '${source.id}' has no endpoint`)
        }
        return this.fetchRest(source, options)
      }

      default:
        throw new Error(`Unknown data source kind: ${source.kind}`)
    }
  }

  private async fetchRest(
    source: DataSourceDefinition,
    options?: DataFetchOptions
  ): Promise<unknown> {
    const collection = source.endpoint as string
    // A write uses the same address with a different verb — the source says
    // how it is read, the call says what it is doing.
    const method = options?.method ?? source.method ?? 'GET'
    // A list read from a server that applies the query (data-protocol §3.1)
    // sends it; nothing else does.
    const listRead = options?.recordId === undefined && method === 'GET'
    const serverQuery = source.serverQuery === true && listRead
    // One record of the collection, when the call names it. The source's
    // address is the collection; `<collection>/<id>` is how the platform (and
    // every REST API worth the name) addresses a row of it.
    // `.` and `..` are not ids: as a path segment they climb out of the collection.
    // The same condition the page used (recordIdText).
    if (options?.recordId !== undefined && recordIdText(options.recordId) === null) {
      throw new Error(`[pwapp] request refused: "${String(options.recordId)}" is not a record id`)
    }
    const recordUrl =
      options?.recordId !== undefined
        ? `${collection.replace(/\/+$/, '')}/${encodeURIComponent(recordIdText(options.recordId) as string)}`
        : serverQuery
          ? withListParams(collection, source.query)
          : collection
    const url = options?.path !== undefined ? underAddress(recordUrl, options.path) : recordUrl
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...source.headers,
      ...options?.headers,
    }
    // A multipart body names its own boundary: the browser writes the header.
    const multipart = typeof FormData !== 'undefined' && options?.body instanceof FormData
    if (multipart) for (const name of Object.keys(headers)) if (name.toLowerCase() === 'content-type') delete headers[name]

    // call it AS THE SIGNED-IN USER.
    //
    // Resolved per request and never cached: a delegated token expires within
    // the hour, and a value held here would be the beginning of a credential
    // living somewhere it can be serialised. A resolver that answers null
    // sends the request WITHOUT the header — the server's own 401 is a truer
    // error than a client-side guess, and it is what a panel's `errorWhen`
    // already renders.
    const authRef = source.authProviderRef ?? this.config.refForUrl?.(url)
    if (authRef && this.config.getAccessToken && refCoversUrl(authRef, url, this.config.refBase)) {
      const token = await this.config.getAccessToken(authRef)
      if (token) {
        // NO TOKEN OVER PLAIN HTTP: the visitor's token goes to https, or to a loopback address in development.
        const refusal = insecureTokenUrlReason(url, 'the address of a source that carries the visitor\'s token', (globalThis as { location?: { href?: string } }).location?.href)
        if (refusal) throw new Error(`[pwapp] request refused: ${refusal}`)
        headers['Authorization'] = `Bearer ${token}`
      }
    }

    const timeout = options?.timeout ?? this.config.timeout

    const requestInit: RequestInit = {
      method,
      headers,
      // Explicit on every side. Our own API authenticates by cookie and is
      // cross-origin from a published app, so it needs `include`; an address
      // with no host is the page's own origin and gets `same-origin`; anyone
      // else's endpoint must never receive a cookie.
      credentials: credentialsFor(url, this.config.platformApiOrigin),
      ...(options?.signal ? { signal: options.signal } : {}),
    }

    if (options?.body && method !== 'GET') {
      requestInit.body = multipart ? (options.body as FormData) : JSON.stringify(options.body)
    }

    // Apply timeout if configured and no external signal provided
    if (timeout && !options?.signal) {
      requestInit.signal = AbortSignal.timeout(timeout)
    }

    const response =
      multipart && options?.onProgress && typeof XMLHttpRequest !== 'undefined'
        ? await uploadWithProgress(url, requestInit, options.onProgress)
        : await fetch(url, requestInit)

    if (!response.ok) {
      // The server's own words travel with the refusal. Our API answers
      // `{ error: { code, message } }`; anyone else's body is read the same
      // way and ignored when it is not that shape. Before this the body was
      // dropped, and a form could only report "it failed" and guess why.
      const refusal = await readRefusal(response)
      const error = new Error(refusal.message ?? `HTTP ${response.status}: ${response.statusText}`)
      ;(error as Error & { status: number }).status = response.status
      if (refusal.code) (error as Error & { code: string }).code = refusal.code
      throw error
    }

    // A write answered `204 No Content` has no body to read: it succeeded
    // with nothing to bind.
    if (response.status === 204) return new RestAnswer(null, response.status, undefined)
    const body: unknown = await response.json()
    // A WRITE THAT WAS ANSWERED 2xx WAS SAVED. Its answer may carry no
    // `returns` member (`{ ok: true }` to a source with `returns: "data"`):
    // that is a success with nothing to bind, not a failure. A read that finds
    // none is still an error: the list it asked for is not there.
    const rows = method !== 'GET' ? pluckOrNothing(body, source.returns) : pluck(body, source.returns)
    if (serverQuery && Array.isArray(rows)) {
      // The server filtered, sorted and cut the page: bind it as answered.
      // Its `meta.total` counts every row that matched (§5.2); without one
      // the page is all there is.
      const meta = listMetaOf(body)
      const offset = meta.offset ?? paginationOf(source.query?.pagination)?.offset ?? 0
      const total = meta.total ?? null
      const page: DataPageInfo = { total: total ?? offset + rows.length, hasMore: total !== null && total > offset + rows.length }
      return new RestAnswer(rows, response.status, envelopeOf(body, source.returns), page)
    }
    // Filter / sort / pagination are not sent (the endpoint does not speak
    // them), so they are applied here: otherwise a REST source that declared
    // `filter: status eq open` would show every row.
    if (source.query && Array.isArray(rows)) {
      const result = applyEntityQuery(rows as Record<string, unknown>[], source.query)
      return new RestAnswer(result.items, response.status, envelopeOf(body, source.returns), {
        total: result.total,
        hasMore: result.hasMore,
      })
    }
    return new RestAnswer(
      rows,
      response.status,
      envelopeOf(body, source.returns),
      Array.isArray(rows) && listRead ? { total: rows.length, hasMore: false } : undefined
    )
  }

  private getFromCache<T>(key: string): T | undefined {
    const entry = this.cache.get(key)
    if (!entry) return undefined

    const elapsed = Date.now() - entry.timestamp
    if (elapsed > entry.ttl) {
      this.cache.delete(key)
      return undefined
    }

    return entry.data as T
  }

  private setCache(key: string, data: unknown, ttl: number): void {
    this.cache.set(key, { data, timestamp: Date.now(), ttl })
  }

  private toFetchError(err: unknown, _duration?: number): DataFetchError {
    if (err instanceof Error) {
      if (err.name === 'AbortError') {
        return { type: 'timeout', message: 'Request was aborted', cause: err }
      }
      if (err.message.includes('timeout')) {
        return { type: 'timeout', message: err.message, cause: err }
      }
      const status = (err as Error & { status?: number }).status
      if (status) {
        const code = (err as Error & { code?: string }).code
        return {
          type: 'network',
          message: err.message,
          status,
          ...(code ? { code } : {}),
          cause: err,
        }
      }
      return { type: 'unknown', message: err.message, cause: err }
    }
    return { type: 'unknown', message: String(err), cause: err }
  }
}

// ============================================================
// DEFAULT LIVE DATA BINDING
// ============================================================

/**
 * Default live data binding implementation
 */
class DefaultLiveDataBinding<T> implements LiveDataBinding<T> {
  readonly binding: DataBinding<T>

  private _state: DataBindingState = 'idle'
  private _data: T | undefined = undefined
  private _error: DataFetchError | undefined = undefined
  private readonly listeners = new Set<DataBindingListener<T>>()
  private readonly service: DataService

  constructor(binding: DataBinding<T>, service: DataService) {
    this.binding = binding
    this.service = service
  }

  get state(): DataBindingState {
    return this._state
  }

  get data(): T | undefined {
    return this._data
  }

  get error(): DataFetchError | undefined {
    return this._error
  }

  async refresh(): Promise<DataFetchResult<T>> {
    this.updateState('loading', this._data, undefined)

    const result = await this.service.fetchData<T>(this.binding.sourceId)

    if (result.success) {
      const transformed = this.binding.transform
        ? (this.binding.transform(result.data) as T)
        : result.data
      this.updateState('loaded', transformed, undefined)
    } else {
      this.updateState('error', this._data, result.error)
    }

    return result
  }

  subscribe(listener: DataBindingListener<T>): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  dispose(): void {
    this.listeners.clear()
    this._data = undefined
    this._error = undefined
    this._state = 'idle'
  }

  private updateState(
    state: DataBindingState,
    data: T | undefined,
    error: DataFetchError | undefined
  ): void {
    this._state = state
    this._data = data
    this._error = error
    this.notifyListeners()
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener(this._data, this._state)
      } catch {
        // Swallow listener errors to prevent cascading failures
      }
    }
  }
}

// ============================================================
// FACTORY FUNCTIONS
// ============================================================

/**
 * Create a DataService instance with optional config
 */
export function createDataService(config?: DataServiceConfig): DataServiceInterface {
  return new DataService(config)
}

