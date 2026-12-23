/**
 * HTTP Entity Connector
 *
 * REST API connector for entity data persistence and retrieval.
 * Implements the EntityConnector interface using fetch for HTTP communication.
 *
 * @module @pwfabric/runtime/entity/http-connector
 */

import { insecureTokenUrlReason } from '@pwfabric/contracts'
import { paginationOf } from './apply-query.js'
import type {
  EntityTypeId,
  EntityInstanceId,
  EntityQuery,
  EntityAggregate,
  EntityAggregateResult,
  EntityAggregateGroup,
} from './types.js'
import type {
  EntityConnector,
  EntityConnectorType,
  ConnectorResult,
  ConnectorQueryResult,
  ConnectorAggregateResult,
} from './connector.js'

// ============================================================
// CONFIGURATION
// ============================================================

/**
 * HTTP connector authentication configuration
 */
export interface HttpAuthConfig {
  readonly type: 'bearer' | 'api-key' | 'basic'
  /**
   * A fixed value, or a RESOLVER re-invoked on every request.
   *
   * A string or a resolver. A delegated PKCE token expires within about an
   * hour, so a fixed string cannot serve a session; an engine that needs a
   * live token passes a resolver instead of reimplementing the transport
   * (and losing retry, timeout and the result envelope on the way).
   *
   * A string is used as is; a resolver is awaited per request and its answer
   * is never cached here, which is the whole point.
   */
  readonly token?: string | (() => Promise<string | null>)
  readonly apiKey?: string
  readonly headerName?: string
  readonly username?: string
  readonly password?: string
}

/**
 * HTTP connector retry configuration
 */
export interface HttpRetryConfig {
  readonly maxRetries: number
  readonly baseDelay: number
  readonly maxDelay: number
  readonly retryableStatuses: readonly number[]
  /**
   * Retry a POST or a PATCH too. Off by default: a write that is not
   * idempotent is sent once, whatever answers it, because a create sent again
   * after a 5xx or a timeout stores a second record (an order, a payment, a
   * booking). Set it only when the server honours `Idempotency-Key`: every
   * attempt of one write then carries the same key.
   */
  readonly retryNonIdempotent?: boolean
}

/** The methods a request may be sent again for without changing what it does (RFC 9110 §9.2.2). */
const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS'])

/** One key for every attempt of one write. */
function idempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`
}

/**
 * HTTP connector configuration
 */
export interface HttpConnectorConfig {
  readonly baseUrl: string
  readonly headers?: Record<string, string>
  readonly timeout?: number
  readonly auth?: HttpAuthConfig
  /**
   * Fetch credentials mode. Set 'include' so cookie-authoritative APIs
   * receive the session cookie on cross-origin entity requests
   * the visitor facade has no bearer token to send.
   */
  readonly credentials?: RequestCredentials
  readonly retry?: HttpRetryConfig
  /**
   * Query parameters this API requires on every read.
   *
   * GENERIC, and the distinction matters because three vendor-shaped widenings
   * were proposed and reverted the same day. one API wants `api-version`, plenty
   * of APIs want `format=json`, another wants `expand=fields`: "this endpoint
   * takes constant parameters" is a REST fact, not one provider's dance, and no
   * provider name appears here.
   *
   * It exists because the alternative is worse. A caller that put its constants
   * in `entityPathMapper` would produce `...?expand=fields?limit=50` the moment
   * a query carried pagination, and `...?expand=fields/1` on a delete — the URL
   * is assembled as `params ? url + '?' + params : url`.
   */
  readonly defaultQueryParams?: Readonly<Record<string, string>>
  readonly entityPathMapper?: (entityType: EntityTypeId) => string
  /**
   * Maps a vendor response body to the connector's query result shape
   * `entityPathMapper`'s response-side twin.
   *
   * `entityPathMapper` has always let a caller say how an entity type becomes a
   * URL path; nothing let it say how the answer comes back. So a vendor whose
   * body is its own shape — one replies `{ value: [{ id, fields }] }`, not
   * `{ items }` — could not use this class at all, and that was the other half
   * of why every such engine forked. Absent, the built-in shapes below apply
   * unchanged.
   */
  readonly responseMapper?: (raw: unknown) => { items: unknown[]; total?: number }
}

// ============================================================
// DEFAULTS
// ============================================================

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A body a response mapper may read: an object, or a bare JSON array. */
const isRecordOrList = (v: unknown): v is Record<string, unknown> | unknown[] =>
  isRecord(v) || Array.isArray(v)

/**
 * A query answer: an object whose `items` (when present) is an array and
 * whose `total`/`offset`/`limit` (when present) are numbers. Other members
 * pass through (the platform's `{ data, meta }` envelope is read below).
 */
function queryResponseOf(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null
  if (body['items'] !== undefined && !Array.isArray(body['items'])) return null
  for (const k of ['total', 'offset', 'limit']) {
    if (body[k] !== undefined && typeof body[k] !== 'number') return null
  }
  return body
}

/**
 * `{ data: { fn, field?, value, count, numericCount? }, meta }` is how the
 * platform answers (`routes/app-records.ts`); a bare `{ value, count }` body
 * is accepted too. `value` is null when a numeric fn had nothing to reduce.
 */
interface AggregateBody {
  readonly fn?: 'count' | 'sum' | 'avg'
  readonly field?: string
  readonly value?: number | null
  readonly count?: number
  readonly groupBy?: string
  readonly groups?: readonly EntityAggregateGroup[]
}

function groupsOf(v: unknown): EntityAggregateGroup[] | null {
  if (!Array.isArray(v)) return null
  const out: EntityAggregateGroup[] = []
  for (const g of v) {
    if (!isRecord(g) || typeof g.key !== 'string' || typeof g.count !== 'number') return null
    if (g.value !== null && typeof g.value !== 'number') return null
    out.push({ key: g.key, value: g.value as number | null, count: g.count })
  }
  return out
}

function aggregateBodyOf(body: unknown): AggregateBody | null {
  if (!isRecord(body)) return null
  const { fn, field, value, count } = body
  if (fn !== undefined && fn !== 'count' && fn !== 'sum' && fn !== 'avg') return null
  if (field !== undefined && typeof field !== 'string') return null
  if (value !== undefined && value !== null && typeof value !== 'number') return null
  if (count !== undefined && typeof count !== 'number') return null
  if (body.groups !== undefined && groupsOf(body.groups) === null) return null
  return body as AggregateBody
}

const DEFAULT_TIMEOUT = 30_000

const DEFAULT_RETRY: HttpRetryConfig = {
  maxRetries: 3,
  baseDelay: 1000,
  maxDelay: 10_000,
  retryableStatuses: [408, 429, 500, 502, 503, 504],
}

/** The longest wait a server's Retry-After is honoured for (a longer one is shorter-waited: the visitor is looking at the page). */
const RETRY_AFTER_CAP_MS = 30_000

/** Per origin: when a throttled (429/503 with Retry-After) host may be called again. Concurrent reads wait on it together instead of each retrying in step. */
const throttledUntil = new Map<string, number>()

/** The wait a Retry-After header asks for (seconds or an HTTP date), in ms; 0 when absent or unreadable. */
export function retryAfterMs(header: string | null | undefined, now: number = Date.now()): number {
  if (!header) return 0
  const text = header.trim()
  if (/^\d+(\.\d+)?$/.test(text)) return Math.min(Math.round(Number(text) * 1000), RETRY_AFTER_CAP_MS)
  const at = Date.parse(text)
  return Number.isNaN(at) ? 0 : Math.min(Math.max(at - now, 0), RETRY_AFTER_CAP_MS)
}

/**
 * A record id as ONE path segment: encoded once, and refused (null) when it
 * is empty, `.` or `..`. Written as it came, an id from a row (`../admin`, `a/b`)
 * changed the path a read, an update or a delete went to.
 */
export function idSegment(id: unknown): string | null {
  const text = typeof id === 'string' || typeof id === 'number' ? String(id) : ''
  if (text.trim() === '' || text === '.' || text === '..') return null
  return encodeURIComponent(text)
}

// ============================================================
// HTTP ENTITY CONNECTOR
// ============================================================

/**
 * HTTP/REST connector for entity data operations.
 * Maps entity CRUD operations to standard REST API endpoints.
 */
export class HttpEntityConnector implements EntityConnector {
  readonly name: string
  readonly type: EntityConnectorType = 'http'

  private readonly config: Required<Pick<HttpConnectorConfig, 'baseUrl' | 'timeout'>> &
    HttpConnectorConfig

  constructor(name: string, config: HttpConnectorConfig) {
    this.name = name
    this.config = {
      ...config,
      timeout: config.timeout ?? DEFAULT_TIMEOUT,
    }
  }

  async create(entityType: EntityTypeId, data: Record<string, unknown>): Promise<ConnectorResult> {
    const url = this.buildUrl(entityType)
    return this.request('POST', url, data)
  }

  async read(entityType: EntityTypeId, instanceId: EntityInstanceId): Promise<ConnectorResult> {
    const seg = idSegment(instanceId)
    if (seg === null) return { success: false, error: `"${String(instanceId)}" is not a record id` }
    return this.request('GET', `${this.buildUrl(entityType)}/${seg}`)
  }

  async update(
    entityType: EntityTypeId,
    instanceId: EntityInstanceId,
    data: Record<string, unknown>
  ): Promise<ConnectorResult> {
    const seg = idSegment(instanceId)
    if (seg === null) return { success: false, error: `"${String(instanceId)}" is not a record id` }
    return this.request('PATCH', `${this.buildUrl(entityType)}/${seg}`, data)
  }

  async delete(entityType: EntityTypeId, instanceId: EntityInstanceId): Promise<ConnectorResult> {
    const seg = idSegment(instanceId)
    if (seg === null) return { success: false, error: `"${String(instanceId)}" is not a record id` }
    return this.request('DELETE', `${this.buildUrl(entityType)}/${seg}`)
  }

  async query(entityType: EntityTypeId, query: EntityQuery): Promise<ConnectorQueryResult> {
    const url = this.buildUrl(entityType)
    const params = this.buildQueryParams(query)
    const fullUrl = params ? `${url}?${params}` : url

    // A vendor shape is mapped BEFORE the built-in schema runs — the mapper
    // exists precisely for bodies this schema would reject, so validating first
    // would refuse the very responses it was added to accept. That includes a
    // bare JSON array (`GET /posts → [ {...} ]`): only a mapper can read one,
    // so only a query with a mapper lets one through.
    if (this.config.responseMapper) {
      const answer = await this.requestJson('GET', fullUrl, undefined, isRecordOrList, 'a JSON object or list')
      if (!answer.success) return answer
      let mapped: ReturnType<NonNullable<typeof this.config.responseMapper>>
      try {
        mapped = this.config.responseMapper(answer.data)
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      }
      const items = mapped.items as Record<string, unknown>[]
      const total = mapped.total ?? items.length
      const cut = paginationOf(query.pagination)
      const offset = cut?.offset ?? 0
      return {
        success: true,
        result: {
          items,
          total,
          offset,
          limit: cut?.limit ?? items.length,
          hasMore: total > offset + items.length,
        },
      }
    }

    const result = await this.request('GET', fullUrl)
    if (!result.success) return result

    const data = queryResponseOf(result.data)
    if (!data) {
      return { success: false, error: 'Invalid query response shape' }
    }

    // Accept both the connector contract ({items,total}) and the platform
    // entity-records envelope ({data:[...], meta:{total}}).
    const rawItems = ((data.items as unknown[]) ??
      (data.data as unknown[]) ??
      []) as Record<string, unknown>[]
    // Entity records store user fields under `.data` — flatten them to the top
    // level so expression/column bindings ({{id}}, column key 'name') resolve
    // against the fields, while keeping id/metadata available.
    const items = rawItems.map((r) =>
      r && typeof r === 'object' && r.data && typeof r.data === 'object'
        ? { ...r, ...(r.data as Record<string, unknown>) }
        : r
    )
    const meta = data.meta as Record<string, unknown> | undefined
    const total = (data.total as number) ?? (meta?.total as number) ?? items.length

    return {
      success: true,
      result: {
        items,
        total,
        offset: (data.offset as number) ?? paginationOf(query.pagination)?.offset ?? 0,
        limit: (data.limit as number) ?? paginationOf(query.pagination)?.limit ?? 50,
        hasMore: total > ((data.offset as number) ?? 0) + items.length,
      },
    }
  }

  /**
   * One number over the collection, computed by the server.
   *
   * `GET <base>/<type>/count[?filter=]` for a plain count and
   * `GET <base>/<type>/aggregate?fn=&field=&filter=` for the rest — the two
   * routes a host registers ahead of the read-one route.
   * Constants (`defaultQueryParams`) and `entityPathMapper` apply as on
   * every other read.
   */
  async aggregate(entityType: EntityTypeId, aggregate: EntityAggregate): Promise<ConnectorAggregateResult> {
    const plainCount = aggregate.fn === 'count' && !aggregate.field && !aggregate.groupBy
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(this.config.defaultQueryParams ?? {})) params.set(k, v)
    if (!plainCount) {
      params.set('fn', aggregate.fn)
      if (aggregate.field) params.set('field', aggregate.field)
      if (aggregate.groupBy) params.set('groupBy', aggregate.groupBy)
    }
    if (aggregate.filter) params.set('filter', JSON.stringify(aggregate.filter))
    const url = `${this.buildUrl(entityType)}/${plainCount ? 'count' : 'aggregate'}`
    const qs = params.toString()

    const result = await this.request('GET', qs ? `${url}?${qs}` : url)
    if (!result.success) return result

    const envelope = result.data
    const body = envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope
    const d = aggregateBodyOf(body)
    if (!d) return { success: false, error: 'Invalid aggregate response shape' }
    const field = d.field ?? aggregate.field
    const out: EntityAggregateResult = {
      fn: d.fn ?? aggregate.fn,
      ...(field ? { field } : {}),
      value: d.value ?? null,
      count: d.count ?? 0,
      ...(aggregate.groupBy ? { groupBy: aggregate.groupBy, groups: groupsOf(d.groups) ?? [] } : {}),
    }
    return { success: true, result: out }
  }

  /**
   * One exchange at an ABSOLUTE url through this connector's transport: its
   * headers, auth, timeout and retry. A layer that composes its own address
   * — a declared engine's mapped query, its next-page link, its update path —
   * still travels the one road every other request takes. The caller states
   * the url; it must be one the caller's token may be sent to.
   */
  async exchange(
    method: string,
    url: string,
    body?: Record<string, unknown>,
    headers?: Readonly<Record<string, string>>
  ): Promise<{ readonly success: true; readonly data: Record<string, unknown> | unknown[] } | Extract<ConnectorResult, { success: false }>> {
    return this.requestJson(method, url, body, isRecordOrList, 'a JSON object or list', headers)
  }

  // ============================================================
  // PRIVATE HELPERS
  // ============================================================

  private buildUrl(entityType: EntityTypeId): string {
    const path = this.config.entityPathMapper
      ? this.config.entityPathMapper(entityType)
      : `/${entityType}`
    return `${this.config.baseUrl}${path}`
  }

  private buildQueryParams(query: EntityQuery): string {
    const params = new URLSearchParams()

    // Constants first so a caller's own query can still override one.
    for (const [k, v] of Object.entries(this.config.defaultQueryParams ?? {})) {
      params.set(k, v)
    }

    const cut = paginationOf(query.pagination)
    if (cut) {
      params.set('offset', String(cut.offset))
      if (cut.limit !== undefined) params.set('limit', String(cut.limit))
    }

    if (query.sort && query.sort.length > 0) {
      params.set('sort', query.sort.map((s) => `${s.field}:${s.direction}`).join(','))
    }

    if (query.filter) {
      params.set('filter', JSON.stringify(query.filter))
    }

    if (typeof query.search === 'string' && query.search.trim()) {
      params.set('search', query.search.trim())
    }

    if (query.include && query.include.length > 0) {
      params.set('include', query.include.join(','))
    }

    return params.toString()
  }

  private async buildHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...this.config.headers,
    }

    if (this.config.auth) {
      const authHeader = await this.resolveAuthHeader(this.config.auth)
      if (authHeader) {
        Object.assign(headers, authHeader)
      }
    }

    return headers
  }

  private async resolveAuthHeader(auth: HttpAuthConfig): Promise<Record<string, string> | null> {
    switch (auth.type) {
      case 'bearer': {
        // Resolved per request, never cached — a session-length token is the
        // reason this accepts a function at all. A resolver that answers null
        // yields NO header: the server's own 401 is a truer error than a
        // client-side guess, and the panel's errorWhen already renders it.
        const token = typeof auth.token === 'function' ? await auth.token() : auth.token
        if (!token) return null
        // NO TOKEN OVER PLAIN HTTP (https, or a loopback address in development).
        const refusal = insecureTokenUrlReason(this.config.baseUrl, 'the base address of a connector that carries a bearer token', (globalThis as { location?: { href?: string } }).location?.href)
        if (refusal) throw new Error(`[pwapp] request refused: ${refusal}`)
        return { Authorization: `Bearer ${token}` }
      }
      case 'api-key':
        return auth.apiKey ? { [auth.headerName ?? 'X-API-Key']: auth.apiKey } : null
      case 'basic':
        if (auth.username && auth.password) {
          const encoded = btoa(`${auth.username}:${auth.password}`)
          return { Authorization: `Basic ${encoded}` }
        }
        return null
      default:
        return null
    }
  }

  private async request(
    method: string,
    url: string,
    body?: Record<string, unknown>
  ): Promise<ConnectorResult> {
    return this.requestJson(method, url, body, isRecord, 'a JSON object')
  }

  /**
   * One HTTP exchange with retries; `accepts` says which JSON bodies count as
   * an answer (`expected` names them). A body of the wrong shape is the
   * server's answer, not a passing failure: it is returned at once, never retried.
   */
  private async requestJson<T>(
    method: string,
    url: string,
    body: Record<string, unknown> | undefined,
    accepts: (json: unknown) => json is T,
    expected: string,
    extraHeaders?: Readonly<Record<string, string>>
  ): Promise<{ readonly success: true; readonly data: T } | Extract<ConnectorResult, { success: false }>> {
    const configured = this.config.retry ?? DEFAULT_RETRY
    // A POST or a PATCH is sent once unless the connection says its server
    // honours an idempotency key; then all its attempts carry one key.
    const idempotent = IDEMPOTENT_METHODS.has(method.toUpperCase())
    const keyed = !idempotent && configured.retryNonIdempotent === true
    const retryConfig = idempotent || keyed ? configured : { ...configured, maxRetries: 0 }
    const writeKey = keyed ? { 'Idempotency-Key': idempotencyKey() } : undefined
    const sentHeaders = writeKey || extraHeaders ? { ...writeKey, ...extraHeaders } : undefined
    let lastError = ''

    for (let attempt = 0; attempt <= retryConfig.maxRetries; attempt++) {
      try {
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), this.config.timeout)

        const gate = (throttledUntil.get(originOf(url)) ?? 0) - Date.now()
        if (gate > 0) await this.sleep(gate)
        const response = await fetch(url, {
          method,
          headers: sentHeaders ? { ...(await this.buildHeaders()), ...sentHeaders } : await this.buildHeaders(),
          body: body ? JSON.stringify(body) : null,
          signal: controller.signal,
          ...(this.config.credentials ? { credentials: this.config.credentials } : {}),
        })

        clearTimeout(timeoutId)

        if (!response.ok) {
          if (
            attempt < retryConfig.maxRetries &&
            retryConfig.retryableStatuses.includes(response.status)
          ) {
            const asked = retryAfterMs(response.headers?.get?.('Retry-After'))
            const backoff = Math.min(retryConfig.baseDelay * Math.pow(2, attempt), retryConfig.maxDelay)
            const delay = Math.max(backoff, asked) + (retryConfig.baseDelay > 0 ? Math.floor(Math.random() * 250) : 0)
            if (asked > 0) throttledUntil.set(originOf(url), Date.now() + delay)
            await this.sleep(delay)
            continue
          }

          const errorBody = await response.text().catch(() => '')
          lastError = `HTTP ${response.status}: ${errorBody || response.statusText}`
          return { success: false, error: lastError, code: response.status }
        }

        if (response.status === 204 && (method === 'DELETE' || method === 'PATCH' || method === 'PUT')) {
          return { success: true, data: {} as T }
        }

        const jsonData: unknown = await response.json()
        if (!accepts(jsonData)) {
          const found = jsonData === null ? 'null' : Array.isArray(jsonData) ? 'a list' : `a ${typeof jsonData}`
          return { success: false, error: `the answer is ${found}, not ${expected}` }
        }
        return { success: true, data: jsonData }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)

        if (attempt < retryConfig.maxRetries) {
          const delay = Math.min(retryConfig.baseDelay * Math.pow(2, attempt), retryConfig.maxDelay)
          await this.sleep(delay)
          continue
        }
      }
    }

    // Every attempt threw before an answer arrived: a network failure (or a
    // timeout, which is one to the visitor).
    return { success: false, error: lastError, code: 'network' }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

// ============================================================
// FACTORY
// ============================================================

/**
 * Create an HTTP entity connector
 */
export function createHttpConnector(
  name: string,
  config: HttpConnectorConfig
): HttpEntityConnector {
  return new HttpEntityConnector(name, config)
}
