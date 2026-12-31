/**
 * build an engine from its DECLARATION.
 *
 * A REST engine is not a class. A class has a call signature, and a
 * hand-written engine that takes one options object where the runtime passes
 * two positional arguments ends up asking the API for `lists/undefined`.
 * A declaration has no signature to get wrong.
 *
 * WHAT THIS MODULE IS ALLOWED TO KNOW: how to turn seven declared facts into
 * an `HttpEntityConnector`. It must not know a vendor's name, and the
 * placement test measures exactly that — no provider name anywhere in
 * `packages/runtime`. Everything specific to one API lives in the declaration,
 * which lives in the pack that ships the connector.
 *
 * WHAT THE BASE DOES NOT LEARN. `entityPathMapper` and `responseMapper` stay
 * plain functions on `HttpConnectorConfig`; this builds them. The pre-flight —
 * an API that cannot address a collection before an id is resolved — is handled by
 * constructing ONE base per resolved binding, so the mapper stays synchronous.
 * Making it asynchronous would teach a shared contract one vendor's
 * addressing dance.
 *
 * @module @pwfabric/runtime/connectors/declared-connector
 */

import { ADDRESS_KEY, insecureTokenUrlReason, isSafeBoundSegment, isUnderBasePath, wholeAddressProblem, type EngineDeclaration } from '@pwfabric/contracts'
import { ownProperty } from '../binding/own-property.js'

import { HttpEntityConnector } from '../entity/http-connector.js'
import type {
  ConnectorQueryResult,
  ConnectorFailureCode,
  ConnectorResult,
  EntityConnector,
} from '../entity/connector.js'
import type { EntityInstanceId, EntityQuery, EntityTypeId } from '../entity/types.js'
import { applyEntityQuery, paginationOf } from '../entity/apply-query.js'
import { expandRows } from '../entity/expand.js'
import { registerLazyMedia } from './lazy-media.js'
import { WRITE_CANCELLED, type UploadOptions } from './upload-options.js'
import { uploadWithProgress } from '../data/manager.js'
import { fileNameFromDisposition, fileNameFromPath, type DownloadedFile, type FileDownloader } from './file-download.js'
import { planDeclaredQuery, type DeclaredQueryPlan } from './declared-query.js'

// ============================================================
// VALUE TRANSFORMS — a CLOSED registry
// ============================================================

/**
 * The only value transforms a declaration may name.
 *
 * CLOSED ON PURPOSE. A declaration carries a NAME, never a function — the
 * moment it could carry a function it would be a class again with extra steps,
 * and an AI-written declaration would regain the power to get something wrong.
 * An unknown name throws at construction (see `resolveTransform`) rather than
 * passing values through unchanged, because a silently skipped transform looks
 * exactly like a field the source never sent.
 *
 * These two are named for what they DO, not for who needs them: the runtime
 * must not learn a vendor's name.
 */
export const VALUE_TRANSFORMS: Readonly<Record<string, (value: unknown, spec?: { readonly parts?: readonly string[] }) => unknown>> = {
  /**
   * A field whose value is a JSON STRING holding an address in two members
   * (an origin and a path: the declaration names them in `parts`) becomes the
   * absolute URL. A column that serialises a picture this way needs this for a
   * consumer binding it into an `image` block.
   */
  'json-url': (value, spec) => {
    const parts = spec?.parts
    if (!parts || parts.length !== 2) return value
    if (typeof value !== 'string' || !value.startsWith('{')) return value
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>
      const origin = parsed[parts[0] as string]
      const path = parsed[parts[1] as string]
      return typeof origin === 'string' && origin && typeof path === 'string' && path ? `${origin}${path}` : value
    } catch {
      return value
    }
  },
  /**
   * A numeric string becomes a number. Form data yields strings only, while
   * lookup-style columns are typed numeric by the API.
   */
  'numeric-string': (value) =>
    typeof value === 'string' && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : value,
}

function resolveTransform(use: string): (value: unknown, spec?: { readonly parts?: readonly string[] }) => unknown {
  const fn = VALUE_TRANSFORMS[use]
  if (!fn) {
    throw new Error(
      `engine declaration names an unknown transform "${use}" — known: ${Object.keys(VALUE_TRANSFORMS).join(', ')}`
    )
  }
  return fn
}

// ============================================================
// TEMPLATE
// ============================================================

/** `{name}` substitution. An unbound placeholder is left visible, not blanked. */
function fill(template: string, bindings: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => bindings[key] ?? whole)
}

/** A search argument that may take the place of a whole `{key}` value: text, number, boolean or a list of texts. */
function wholeArg(v: unknown): v is string | number | boolean | string[] {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || (Array.isArray(v) && v.every((e) => typeof e === 'string'))
}

/** An argument put INSIDE a longer string: quotes and backslashes removed so it can not break out of a quoted template or a JSON string. */
function embeddedArg(v: unknown): string {
  const text = typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) && v.every((e) => typeof e === 'string') ? v.join(',') : ''
  // eslint-disable-next-line no-control-regex
  return text.replace(/["\\\x00-\x1f]/g, ' ')
}

/** A value that may not be bound where it was asked to be (an unsafe path segment, a whole address). The request is not sent. */
class BoundValueError extends Error {}

/**
 * ONE value as ONE path segment: refused when it is empty, `.` or `..`, or holds a slash, a
 * backslash or a control character (`encodeURIComponent` leaves `.` alone, so `..` would climb
 * out of the path with the visitor's token); otherwise URL-encoded. Throws `BoundValueError`:
 * the request is not sent.
 */
function pathSegment(value: unknown, what: string): string {
  const text = String(value)
  // eslint-disable-next-line no-control-regex
  if (text === '' || text === '.' || text === '..' || /[\\/\x00-\x1f\x7f]/.test(text)) throw new BoundValueError(`unsafe name: ${what} cannot be put in a request path`)
  return encodeURIComponent(text)
}

/**
 * A value a QUERY supplies in place of connection config, checked before it can reach any
 * path template. It may span segments (`/sites/team`): each is checked and encoded like
 * `pathSegment` does. Refused (`undefined`): an empty middle segment, `.`, `..`, a backslash,
 * `?`, `#`, a control character, or a `%` sequence that decodes (at any depth) to one of these.
 * Author-set config values are trusted and never pass through here.
 */
function overrideAsPath(value: string): string | undefined {
  const parts = value.split('/')
  const lead = parts[0] === '' && parts.length > 1 ? (parts.shift(), '/') : ''
  const out: string[] = []
  for (const part of parts) {
    let seen = part
    for (let i = 0; i < 4; i++) {
      // eslint-disable-next-line no-control-regex
      if (seen === '' || seen === '.' || seen === '..' || /[\\/?#\x00-\x1f\x7f]/.test(seen)) return undefined
      if (!seen.includes('%')) break
      let next: string
      try {
        next = decodeURIComponent(seen)
      } catch {
        break
      }
      if (next === seen) break
      seen = next
    }
    out.push(encodeURIComponent(part))
  }
  return lead + out.join('/')
}

/** A string of a JSON body that IS an address: under an address key (`url`, `path`…), or starting like one (`/…`, `https://…`). */
function isAddressTemplate(value: string, key: string): boolean {
  return ADDRESS_KEY.test(key) || value.startsWith('/') || /^https?:\/\//i.test(value)
}

/**
 * An address template filled from bound values. A value in the PATH must be one
 * safe segment (`isSafeBoundSegment`: no slash, backslash, `..`, `.`, `?`, `#`,
 * `%`, whitespace or control character; nothing is decoded first, so `a\/b`
 * is refused) and is then `encodeURIComponent`-encoded; a value after the first
 * `?` or `#` is encoded as a query value. An unbound placeholder is left visible.
 */
function fillAddress(template: string, values: Readonly<Record<string, string>>): string {
  const whole = wholeAddressProblem(template, 'a request address')
  if (whole) throw new BoundValueError(whole)
  const cut = template.search(/[?#]/)
  const head = cut === -1 ? template : template.slice(0, cut)
  const tail = cut === -1 ? '' : template.slice(cut)
  const path = head.replace(/\{(\w+)\}/g, (all, k: string) => {
    const v = values[k]
    if (v === undefined) return all
    if (!isSafeBoundSegment(v)) throw new BoundValueError(`"${k}" cannot be put in a request path: a value there is one segment with no slash, backslash, "..", "?", "#", "%" or whitespace`)
    return encodeURIComponent(v)
  })
  return path + tail.replace(/\{(\w+)\}/g, (all, k: string) => (values[k] === undefined ? all : encodeURIComponent(values[k] as string)))
}

/** The text of a bound search argument, as it is (no quoting removed: an address encodes it instead). */
function rawArg(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) && v.every((e) => typeof e === 'string') ? v.join(',') : ''
}

/** A JSON template filled: strings take `{name}`; a string that is only `{from}`/`{size}` becomes the number. Bindings and from/size always win over `args`. */
function fillJson(value: unknown, bindings: Readonly<Record<string, string>>, numbers: Readonly<Record<string, number>>, args: Readonly<Record<string, unknown>> = {}, prop = ''): unknown {
  if (typeof value === 'string') {
    if (isAddressTemplate(value, prop)) {
      const raw: Record<string, string> = {}
      for (const [k, v] of Object.entries(args)) raw[k] = rawArg(v)
      return fillAddress(value, { ...raw, ...bindings })
    }
    const only = /^\{(\w+)\}$/.exec(value)
    const key = only?.[1]
    if (key !== undefined && Object.hasOwn(numbers, key)) return numbers[key]
    if (key !== undefined && !Object.hasOwn(bindings, key) && Object.hasOwn(args, key) && wholeArg(args[key])) return args[key]
    const argText: Record<string, string> = {}
    for (const [k, v] of Object.entries(args)) argText[k] = embeddedArg(v)
    return fill(value, { ...argText, ...bindings })
  }
  if (Array.isArray(value)) return value.map((v) => fillJson(v, bindings, numbers, args, prop))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fillJson(v, bindings, numbers, args, k)]))
  }
  return value
}

/**
 * A search text that is a JSON object: its keys (see `engine.search`); anything else is plain text.
 * Only `allowed` keys are kept when the declaration lists them; otherwise every key that does not
 * collide with a bound/config key, `q`, `from` or `size` (the engine's own) is kept.
 */
function searchArgs(text: string, allowed: readonly string[] | undefined, reserved: ReadonlySet<string>): Record<string, unknown> | undefined {
  if (!text.startsWith('{')) return undefined
  try {
    const v = JSON.parse(text) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (allowed ? !allowed.includes(k) : reserved.has(k)) continue
      if (k === 'q' || k === 'size' || reserved.has(k) || !/^\w+$/.test(k)) continue
      out[k] = val
    }
    return out
  } catch {
    return undefined
  }
}

/** A row value fit to be ONE path segment: not `.`/`..`, no slash or backslash (also after decoding), no control characters. */
function isSafeSegment(value: string): boolean {
  let text = value
  for (let i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(text)
    } catch {
      return false
    }
    if (next === text) break
    text = next
  }
  const t = text.trim()
  // eslint-disable-next-line no-control-regex
  return t !== '' && t !== '.' && t !== '..' && !/[\\/\x00-\x1f]/.test(t) && !/^\.+$/.test(t)
}

/** A dotted path into an answer, own data only (`ownProperty`): `constructor` or `map` is no member of it. */
function readPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => ownProperty(acc, key), source)
}

/** A failed read, carrying the status (or `network`) the transport reported. */
class ReadFailure extends Error {
  constructor(
    message: string,
    readonly code?: ConnectorFailureCode
  ) {
    super(message)
  }
}

/** base64url of a text's UTF-8 bytes, no padding (a share id's encoding). */
/**
 * A value read along path SEGMENTS: for a key that itself holds dots or an `@`, which a dotted path cannot name.
 * A segment indexes an object by key and a list by position (`'0'`).
 */
function readSegments(source: unknown, segments: readonly string[]): unknown {
  return segments.reduce<unknown>((acc, seg) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[seg] : undefined), source)
}

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// ============================================================
// THE ORIGIN — https, except an explicit http:// on loopback
// ============================================================

/** Hosts a declaration may reach over plain `http://`: the machine itself. */
function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost')
}

/**
 * The origin a filled declared host resolves to.
 *
 * - no scheme or `https://` → `https://<host>` (unchanged since the first release);
 * - `http://` on a loopback host (`localhost`, `127.0.0.1`, `[::1]`,
 *   `*.localhost`) → kept as `http://<host>`, so a development server is reachable;
 * - `http://` anywhere else → `https://<host>`, as every release before
 *   this one did. It is never downgraded (the visitor's token must not cross
 *   the network in clear text), and published apps whose connection holds an
 *   `http://` address keep working the way they always have.
 */
function declaredOrigin(filledHost: string): { readonly origin: string } {
  const plain = /^http:\/\//i.exec(filledHost)
  if (!plain) return { origin: `https://${filledHost.replace(/^https?:\/\//i, '')}` }
  const rest = filledHost.slice(plain[0].length)
  let hostname = ''
  try {
    hostname = new URL(`http://${rest}`).hostname
  } catch {
    hostname = ''
  }
  if (hostname && isLoopbackHost(hostname)) return { origin: `http://${rest}` }
  return { origin: `https://${rest}` }
}

// ============================================================
// THE ENGINE
// ============================================================

export interface DeclaredConnectorOptions {
  /** Connection name — the engine reports it, and the registry keys on it. */
  readonly name: string
  readonly declaration: EngineDeclaration
  /** Per-connection config the declaration's templates draw on. */
  readonly config: Readonly<Record<string, unknown>>
  readonly getAccessToken: () => Promise<string | null>
}

export function createDeclaredConnector(options: DeclaredConnectorOptions): EntityConnector & FileDownloader {
  const { name, declaration: d, config, getAccessToken } = options

  // Fail at construction, not at the first read: a declaration naming a
  // transform nobody implements is broken whether or not anyone calls it.
  const transforms = (d.transforms ?? []).map((t) => ({ field: t.field, fn: resolveTransform(t.use), spec: t.parts ? { parts: t.parts } : undefined }))

  const stringConfig: Record<string, string> = {}
  for (const [k, v] of Object.entries(config)) {
    if (typeof v === 'string') stringConfig[k] = v
  }

  /**
   * THE HOST IS A TEMPLATE — the one substitution a user-owned API cannot do
   * without, and the one this function used to compute before the config it
   * would have drawn on even existed.
   *
   * `api.example.com/v1.0` is a constant when the API is one address for
   * everyone. A connection to the user's OWN API has no constant to state: the
   * address IS the thing the user supplies. `host: "{baseUrl}"` is how they
   * supply it, and the scheme is stripped after filling so a pasted
   * `https://api.example.com` and a bare `api.example.com` mean the same thing.
   *
   * An explicit `http://` survives ONLY for a loopback host — a development
   * server on `http://127.0.0.1:8787` is otherwise unreachable. Anywhere else
   * `http://` is upgraded to https, as before: see {@link declaredOrigin}.
   */
  const declared = declaredOrigin(fill(d.host, stringConfig))
  const origin = declared.origin

  // A path template may not take its whole address from a bound value.
  for (const [label, tpl] of [['the path', d.path], ['the resolve path', d.resolve?.path]] as const) {
    const whole = tpl === undefined ? undefined : wholeAddressProblem(tpl, label)
    if (whole) throw new Error(`engine "${name}": ${whole}`)
  }

  /**
   * THE ONE CHECK BEFORE A TOKEN-BEARING REQUEST: the final address parses, stays on the
   * declared origin (scheme, host, port) and under the declared base path. Whatever was
   * bound into it, no request leaves for another host or outside the base. Throws
   * `BoundValueError`: nothing is sent.
   * It is read as a server that decodes it would (`isUnderBasePath`): a `..%2f` leaves the
   * base too, whether a row, a link or the answer of the resolve pre-flight brought it.
   */
  const home = new URL(origin)
  function guarded(address: string): string {
    let url: URL
    try {
      url = new URL(address)
    } catch {
      throw new BoundValueError('SOURCE_FAILED: the request address is not valid')
    }
    if (url.origin !== home.origin || url.username || url.password || !isUnderBasePath(url.pathname, home.pathname)) {
      throw new BoundValueError('SOURCE_FAILED: the request address leaves the declared host')
    }
    return address
  }

  /**
   * THE READ PATHS ARE TEMPLATES TOO — and that is what makes a generic REST
   * connection declarable rather than compiled.
   *
   * If `fill` reached only `resolve.path` and `path`, the RESPONSE SHAPE would
   * have to be hardcoded into the declaration: an API answering `{data:[…]}`
   * and one answering `{results:[…]}` would need two different atoms. Two
   * atoms that differ only in a string is code wearing a manifest, and the
   * declared-engine design's whole claim is that "a new API is a connection
   * record rather than code".
   *
   * `fill` on a string carrying no `{name}` returns that string, so a
   * declaration without templates behaves as a literal one; a test says so.
   */
  const itemsPath = d.read.items === undefined ? undefined : fill(d.read.items, stringConfig)
  // ONE OBJECT, NOT A LIST: `read.item` is where the response holds the record.
  const readItem = d.read.item === undefined ? undefined : fill(d.read.item, stringConfig)
  const readId = fill(d.read.id, stringConfig)
  const readFlatten = d.read.flatten === undefined ? undefined : fill(d.read.flatten, stringConfig)

  const authHeaders = async (): Promise<Record<string, string>> => {
    if (d.auth.type !== 'bearer') return {}
    const token = await getAccessToken()
    if (!token) return {}
    // NO TOKEN OVER PLAIN HTTP: the host resolves to https, or to a loopback address in development.
    const refusal = insecureTokenUrlReason(origin, 'the host of a connector that carries a bearer token')
    if (refusal) throw new Error(`[pwapp] request refused: ${refusal}`)
    return { Authorization: `Bearer ${token}` }
  }

  /** Pre-flight, memoised per template result — the site id and its kin. */
  const bindings = new Map<string, Promise<Record<string, string>>>()
  function resolveBindings(extra: Readonly<Record<string, string>>): Promise<Record<string, string>> {
    const base = { ...stringConfig, ...extra }
    if (!d.resolve) return Promise.resolve(base)
    let url: string
    try {
      url = guarded(origin + fill(d.resolve.path, base))
    } catch (err) {
      return Promise.reject(err)
    }
    let pending = bindings.get(url)
    if (!pending) {
      pending = authHeaders()
        .then((headers) => fetch(url, { headers }))
        .then((res) => res.json())
        .then((body: unknown) => {
          const value = readPath(body, d.resolve!.field)
          if (typeof value !== 'string') {
            throw new Error(`engine pre-flight ${url} carried no "${d.resolve!.field}"`)
          }
          return { ...base, [d.resolve!.as]: value }
        })
        .catch((err: unknown) => {
          bindings.delete(url)
          throw err
        })
      bindings.set(url, pending)
    }
    return pending
  }

  function applyTransforms(row: Record<string, unknown>): Record<string, unknown> {
    if (transforms.length === 0) return row
    const out = { ...row }
    for (const { field, fn, spec } of transforms) {
      if (field in out) out[field] = fn(out[field], spec)
    }
    return out
  }

  function mapRow(raw: unknown): Record<string, unknown> {
    const item = (raw ?? {}) as Record<string, unknown>
    // A single object that carries no id is still a record, with a fixed one.
    const row: Record<string, unknown> = { id: readPath(item, readId) ?? (readItem !== undefined ? 'item' : undefined) }
    for (const key of d.read.lift ?? []) {
      const v = readPath(item, key)
      if (v !== undefined) row[key] = v
    }
    /**
     * `flatten: "*"` means THE ITEM ITSELF IS THE BAG.
     *
     * `mapRow` starts from `{ id }` and only grows when `flatten` names a
     * nested bag. A list API's bag may be `fields`; flat REST has no bag because the
     * item is already the row — so without this a plain REST read produced
     * rows carrying nothing but `id`, and the panels rendered empty for a
     * reason no warning named.
     *
     * `"*"` is spelled out rather than inferred from an absent `flatten`:
     * inferring it would silently change what every existing declaration
     * means, and a fallback nobody declared is how this family of bugs got
     * here. It is also not a valid `readPath`, so it can never collide with a
     * real path. The schema is untouched — it already accepts any non-empty
     * string, so contracts stay frozen.
     */
    const bag = readFlatten === '*' ? item : readFlatten ? readPath(item, readFlatten) : undefined
    if (bag && typeof bag === 'object') Object.assign(row, bag as Record<string, unknown>)
    // `read.rename`: a row key read from a path given as SEGMENTS, for a key that itself holds dots or an `@`
    // (`{ link: ['item', '@api.link'] }`), which no dotted path can name and a page binding cannot read.
    for (const [key, segments] of Object.entries(d.read.rename ?? {})) {
      const v = readSegments(item, segments)
      if (v !== undefined) row[key] = v
    }
    return applyTransforms(row)
  }

  /**
   * The list of rows in a response, found at `read.items`.
   *
   * `read.items: "$"` means THE RESPONSE ITSELF IS THE LIST (the JSONPath
   * root): an API answering a bare array, e.g. `GET /posts → [ {...} ]`, has
   * no key to name. Like `flatten: "*"`, it is spelled out, never inferred —
   * a bare array under any other `read.items` is an error with a hint, not a
   * guess. `$` is not a key any API wraps its rows in, so it cannot collide
   * with a real path.
   *
   * Nothing at the path (undefined/null) is an empty list. Something there
   * that is not a list — or a bare-array response read through a dotted
   * path, which can never reach a row — is an error naming the path and what
   * was found: a silent `[]` reads as "no data" while the real cause is a
   * wrong records location. It surfaces as the query's `{ success: false, error }`.
   */
  function readList(raw: unknown): unknown[] {
    // ONE OBJECT (`read.item`): the object at the path is the only row. A path
    // that holds nothing is no row; a list there is the wrong declaration, said
    // with its fix (a silent first row would hide the mistake).
    if (readItem !== undefined) {
      const at = readItem.startsWith('$.') ? readItem.slice(2) : readItem
      const one = at === '$' ? raw : readPath(raw, at)
      if (one === undefined || one === null) return []
      if (Array.isArray(one)) {
        throw new Error(`engine "${name}": record location "${readItem}" holds a list, not one object; declare it as read.items`)
      }
      if (typeof one !== 'object') throw new Error(`engine "${name}": record location "${readItem}" holds a ${typeof one}, not an object`)
      return [one]
    }
    const readItems = itemsPath as string
    // "$" is the response itself; "$.data" the same as "data" (JSONPath's root).
    const path = readItems.startsWith('$.') ? readItems.slice(2) : readItems
    const items = path === '$' ? raw : readPath(raw, path)
    if (Array.isArray(items)) return items
    const rootIsList = Array.isArray(raw)
    if ((items === undefined || items === null) && !rootIsList) return []
    const found =
      items === undefined || items === null
        ? 'nothing'
        : typeof items === 'object'
          ? 'an object'
          : `a ${typeof items}`
    const hint = rootIsList
      ? '; the response itself is a list, so set the records location (read.items, --items) to "$"'
      : ''
    throw new Error(`engine "${name}": records location "${readItems}" holds ${found}, not a list${hint}`)
  }

  /** One base per resolved binding set — the site is already inside baseUrl. */
  const bases = new Map<string, Promise<HttpEntityConnector>>()
  function baseFor(extra: Readonly<Record<string, string>>): Promise<HttpEntityConnector> {
    const key = JSON.stringify(extra)
    let pending = bases.get(key)
    if (!pending) {
      pending = resolveBindings(extra)
        .then(
          (bound) =>
            new HttpEntityConnector(name, {
              baseUrl: origin,
              // Synchronous: every binding is already resolved into the string.
              entityPathMapper: (entityType) => {
                const path = fill(d.path, { ...bound, entityType: pathSegment(entityType, 'the entity type') })
                guarded(origin + path)
                return path
              },
              ...(d.params ? { defaultQueryParams: d.params } : {}),
              // `none` means no credential at all: the visitor's token must never reach
              // a host that did not ask for it, so no auth config is passed.
              ...(d.auth.type === 'none' ? {} : { auth: { type: d.auth.type, token: getAccessToken } }),
              responseMapper: (raw) => ({ items: readList(raw).map(mapRow) }),
            })
        )
        .catch((err: unknown) => {
          bases.delete(key)
          throw err
        })
      bases.set(key, pending)
    }
    return pending
  }

  /** The fields a write never sends: the id and the platform's bookkeeping. */
  function stripKeys(data: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(data)) {
      if (k === 'id' || k === 'entityType' || k === 'createdAt' || k === 'updatedAt') continue
      out[k] = v
    }
    return out
  }

  /** One development warning per key (never in a production build). */
  function devWarn(key: string, message: string): void {
    const nodeEnv = typeof process !== 'undefined' ? process.env?.['NODE_ENV'] : undefined
    if (nodeEnv === 'production' || warned.has(key)) return
    if (warned.size > 300) warned.clear()
    warned.add(key)
    console.warn(`[engine] ${message}`)
  }

  /**
   * The headers of one read: the declaration's fixed `headers` (a mapped read
   * only), plus `nonIndexed.headers` ONLY when the read filters or sorts on a
   * column the declaration lists as unindexed (`nonIndexed.fields`, per entity
   * type, `*` for every one). Never by default: an indexed query needs no
   * switch, and the switch makes the host answer a threshold breach unreliably.
   */
  function readHeaders(entityType: EntityTypeId, plan: DeclaredQueryPlan): Record<string, string> | undefined {
    const out: Record<string, string> = plan.mapped && d.query?.headers ? { ...d.query.headers } : {}
    const ni = d.query?.nonIndexed
    if (ni && plan.mapped) {
      const listed = new Set([...(ni.fields['*'] ?? []), ...(ni.fields[String(entityType)] ?? [])])
      const hit = plan.fieldsUsed.filter((f) => listed.has(f))
      if (hit.length > 0) {
        Object.assign(out, ni.headers)
        devWarn(
          `ni:${String(entityType)}:${hit.join(',')}`,
          `"${name}" ${String(entityType)}: filters or sorts on non-indexed column(s) ${hit.join(', ')}; the read carries ${Object.keys(ni.headers).join(', ')} and may fail past the list-view threshold. Index the column(s) on the host.`
        )
      }
    }
    return Object.keys(out).length > 0 ? out : undefined
  }

  /**
   * The rows of one read: the first page at the collection address with the
   * declaration's params and the mapped query, then — when `query.next` is
   * declared — each next-page link the answer names, ON THE DECLARED HOST
   * ONLY (the token must not follow a link elsewhere), until there is none,
   * `maxPages` pages were read, or the server-paged read has the rows it was
   * asked for. `more` says rows were left unread.
   */
  const warned = new Set<string>()

  /**
   * ONE RECORD BY ITS ADDRESS (`query.recordKey`): `GET <collection>/<id>`. The
   * host answers the record itself, not a list; a record that is not there
   * (404) is no row.
   */
  async function readRecord(
    base: HttpEntityConnector,
    entityType: EntityTypeId,
    overrides: Readonly<Record<string, string>>,
    id: string,
    query: EntityQuery
  ): Promise<Record<string, unknown>[]> {
    const bound = await resolveBindings(overrides)
    const sel = planDeclaredQuery(d.query, query.select ? { select: query.select } : {})
    const params = new URLSearchParams({ ...(d.params ?? {}), ...sel.params })
    const qs = params.toString()
    const url = guarded(origin + fill(d.path, { ...bound, entityType: pathSegment(entityType, 'the entity type') }) + '/' + pathSegment(id, 'the id') + (qs ? `?${qs}` : ''))
    const answer = await base.exchange('GET', url, undefined, d.query?.headers)
    if (!answer.success) {
      if (answer.code === 404 || /not ?found/i.test(answer.error ?? '')) return []
      throw new ReadFailure(answer.error, answer.code)
    }
    return answer.data && typeof answer.data === 'object' && !Array.isArray(answer.data) ? [mapRow(answer.data)] : []
  }

  /**
   * The reader `expand` joins through. With a `recordKey` and few ids it fetches
   * each target record by its address (a handful of tiny reads); with many ids
   * it reads the target collection once (and says so in development).
   */
  function expandReader(base: HttpEntityConnector, overrides: Readonly<Record<string, string>>) {
    return async (target: string, ids: readonly string[], key: string): Promise<Record<string, unknown>[]> => {
      if (d.query?.recordKey && key === d.query.recordKey && ids.length <= 25) {
        const rows = await Promise.all(ids.map((id) => readRecord(base, target as EntityTypeId, overrides, id, {})))
        return rows.flat()
      }
      if (d.query?.recordKey && key === d.query.recordKey) {
        devWarn(`exp:${target}`, `"${name}" ${target}: ${ids.length} ids to join; the whole target list is read once (more than 25 distinct ids).`)
      }
      const r = await readPages(base, target as EntityTypeId, overrides, planDeclaredQuery(undefined, {}), {})
      return r.rows
    }
  }

  async function readPages(
    base: HttpEntityConnector,
    entityType: EntityTypeId,
    overrides: Readonly<Record<string, string>>,
    plan: DeclaredQueryPlan,
    query: EntityQuery
  ): Promise<{ rows: Record<string, unknown>[]; more: boolean }> {
    const bound = await resolveBindings(overrides)
    const params = new URLSearchParams({ ...(d.params ?? {}), ...plan.params })
    const qs = params.toString()
    const first = guarded(origin + fill(d.path, { ...bound, entityType: pathSegment(entityType, 'the entity type') }) + (qs ? `?${qs}` : ''))
    const headers = readHeaders(entityType, plan)
    const nextLink = d.query?.next?.link
    const maxPages = d.query?.next?.maxPages ?? 10
    const cut = paginationOf(query.pagination)
    const enough = plan.pagedByServer && cut?.limit !== undefined ? cut.limit : plan.wanted
    const rows: Record<string, unknown>[] = []
    let url: string | undefined = first
    let pages = 0
    while (url) {
      const answer = await base.exchange('GET', url, undefined, headers)
      if (!answer.success) throw new ReadFailure(answer.error, answer.code)
      rows.push(...readList(answer.data).map(mapRow))
      pages++
      // `@odata.nextLink` is ONE key with a dot in it: the key as written is
      // tried before the dotted path.
      const body = answer.data as Record<string, unknown>
      const next = nextLink ? (!Array.isArray(body) && nextLink in body ? body[nextLink] : readPath(body, nextLink)) : undefined
      url = undefined
      if (typeof next === 'string' && next) {
        // The token follows only a link on the declared host AND under its base path (`guarded`).
        let sameHost = false
        try {
          guarded(new URL(next, origin).toString())
          sameHost = true
        } catch {
          sameHost = false
        }
        if (!sameHost) return { rows, more: true }
        if (pages >= maxPages || (enough !== undefined && rows.length >= enough)) {
          if (pages >= maxPages && (enough === undefined || rows.length < enough)) {
            devWarn(`cap:${String(entityType)}`, `"${name}" ${String(entityType)}: stopped at the ${maxPages}-page cap with rows left unread; narrow the query (filter, top) instead of raising the cap.`)
          }
          return { rows, more: true }
        }
        url = new URL(next, origin).toString()
      }
    }
    return { rows, more: false }
  }

  /**
   * AUTHENTICATED MEDIA (`media`). A picture the API keeps behind the
   * connection's token cannot be drawn by an `<img>`: the browser sends no
   * token. Each declared field's URL is fetched here, with the token, and
   * replaced by a `blob:` URL (a `data:` URL where the platform makes no
   * blob URLs). The token goes under the declared host and its base path only:
   * a URL elsewhere is reached through `via` on the declared host, or left as it is.
   * Memoised per URL for the engine's life. A failed fetch leaves the value —
   * except where `via` routes the picture through the connection: the stored
   * address is then one the page cannot draw (no token, often a stale host),
   * and an `<img>` pointing at it only earns a CSP error, so it becomes ''.
   */
  const mediaCache = new Map<string, Promise<string>>()
  /** A stored value as the absolute address of its file (`rebase` applied), or undefined when it is no address. */
  function fileAddressOf(value: string): URL | undefined {
    // Only an address: a text column that happens to sit in a media field
    // ("hr-icon", "850") is not one, and would otherwise resolve against the
    // API's host and spend a request (and a 403) on nothing.
    if (!/^(https?:\/\/|\/(?!\/))/i.test(value.trim())) return undefined
    let url: URL
    try {
      url = new URL(value, origin)
    } catch {
      return undefined
    }
    if (d.media?.rebase) {
      try {
        const home = new URL(fill(d.media.rebase, stringConfig))
        if (url.origin !== home.origin) url = new URL(url.pathname + url.search, home.origin)
      } catch {
        return undefined
      }
    }
    return url
  }
  function mediaAddress(value: string, anyFile = false, viaTemplate: string | undefined = d.media?.via): string | undefined {
    const url = fileAddressOf(value)
    if (!url) return undefined
    const extensions = d.media?.extensions
    if (!anyFile && extensions && extensions.length > 0) {
      const ext = /\.([a-z0-9]+)$/i.exec(url.pathname)?.[1]?.toLowerCase()
      if (!ext || !extensions.some((e) => e.toLowerCase() === ext)) return undefined
    }
    if (url.protocol === 'blob:' || url.protocol === 'data:') return undefined
    try {
      return guarded(viaTemplate ? origin + fill(viaTemplate, { url: encodeURIComponent(url.toString()), urlBase64Url: base64Url(url.toString()) }) : url.toString())
    } catch {
      return undefined // the address is a row's to say: no token follows it out of the declared base
    }
  }
  /**
   * The file at an address a `downloadUrl` lookup answered, or undefined when it cannot be read. An address under the
   * declared host and base path is the API's own: it is read with the token, as every other. Any other is a signed one
   * and gets none. An API that stops signing its addresses answers such a request with a refusal.
   */
  async function readAnswered(address: unknown): Promise<Response | undefined> {
    if (typeof address !== 'string' || !address.toLowerCase().startsWith('https://')) return undefined
    let own = true
    try {
      guarded(address)
    } catch {
      own = false
    }
    try {
      const res = own ? await fetch(address, { headers: await authHeaders() }) : await fetch(address)
      return res.ok ? res : undefined
    } catch {
      return undefined
    }
  }
  /** The rendition itself, read with the token at `thumbnail.content`, or undefined. */
  async function readRendition(value: string, anyFile: boolean): Promise<Response | undefined> {
    const rendition = d.media?.downloadUrl?.thumbnail
    const address = rendition?.content ? mediaAddress(value, anyFile, rendition.content.split('{size}').join(rendition.size)) : undefined
    return address ? readAnswered(address) : undefined
  }
  /**
   * Set once an answered address was refused and the same picture was then read with the token: this API signs its
   * addresses no more, so the next pictures are asked for with the token first.
   */
  const unsigned = { rendition: false, file: false }
  /**
   * The smaller rendition of a file, and nothing else: '' when the API has none. A video's picture is asked for this
   * way, so a file whose rendition is not ready yet is never fetched whole for it.
   */
  const thumbnailCache = new Map<string, Promise<string>>()
  function fetchThumbnail(value: string): Promise<string> {
    const dl = d.media?.downloadUrl
    const rendition = dl?.thumbnail
    const lookup = rendition ? mediaAddress(value, true, rendition.via.split('{size}').join(rendition.size)) : undefined
    if (!rendition || !lookup) return Promise.resolve('')
    let pending = thumbnailCache.get(lookup)
    if (!pending) {
      pending = (async () => {
        try {
          let res = unsigned.rendition ? await readRendition(value, true) : undefined
          if (!res) {
            const info = await fetch(lookup, { headers: await authHeaders() })
            if (!info.ok) return ''
            const address = readSegments((await info.json()) as Record<string, unknown>, rendition.path.map((s) => s.split('{size}').join(rendition.size)))
            if (typeof address !== 'string' || address === '') return ''
            res = await readAnswered(address)
            if (!res) {
              res = await readRendition(value, true)
              if (res) unsigned.rendition = true
            }
          }
          return res ? await mediaValueOf(await res.blob(), '') : ''
        } catch {
          return ''
        }
      })()
      // None yet is not remembered: the next read asks again (a rendition is made some time after the upload).
      pending.then((v) => {
        if (v === '') thumbnailCache.delete(lookup)
      })
      thumbnailCache.set(lookup, pending)
    }
    return pending
  }
  /** A fetched file as the value a page binds: a `blob:` (or `data:`) address, or `failed` when it is over `media.maxBytes`. */
  async function mediaValueOf(blob: Blob, failed: string): Promise<string> {
    if (d.media?.maxBytes !== undefined && blob.size > d.media.maxBytes) return failed
    if (typeof URL.createObjectURL === 'function') return URL.createObjectURL(blob)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`
  }
  function fetchMedia(value: string, anyFile = false, derived = false): Promise<string> {
    // A derived picture is addressed by the declaration itself (declared host): no address check, and no stored value to fall back to.
    const address = derived ? value : mediaAddress(value, anyFile)
    if (!address) return Promise.resolve(value)
    const failed = derived || d.media?.via ? '' : value
    let pending = mediaCache.get(address)
    if (!pending) {
      pending = (async () => {
        try {
          let res: Response | undefined
          const dl = d.media?.downloadUrl
          const rendition = dl?.thumbnail
          let refused = false
          if (dl && !derived && unsigned.rendition) res = await readRendition(value, anyFile)
          if (dl && !derived && !res && !(unsigned.file && (!rendition || unsigned.rendition))) {
            // The signed address is CORS-enabled where the redirect to it is not: look it up (token), then fetch it plain.
            const lookup = mediaAddress(value, anyFile, rendition ? rendition.via.split('{size}').join(rendition.size) : dl.via)
            try {
              const info = lookup ? await fetch(lookup, { headers: await authHeaders() }) : undefined
              const body = info && info.ok ? ((await info.json()) as Record<string, unknown>) : undefined
              // the smaller rendition when the answer names one (a few KB), else the file itself
              const thumb = rendition && body ? readSegments(body, rendition.path.map((s) => s.split('{size}').join(rendition.size))) : undefined
              if (typeof thumb === 'string' && thumb !== '') {
                res = await readAnswered(thumb)
                if (!res) {
                  res = await readRendition(value, anyFile)
                  if (res) unsigned.rendition = true
                }
              }
              const signed = body ? readSegments(body, dl.path) : undefined
              if (!res && typeof signed === 'string' && signed !== '') {
                res = await readAnswered(signed)
                refused = !res
              }
            } catch {
              /* falls back to the declared path */
            }
          }
          if (!res) {
            res = await fetch(address, { headers: await authHeaders() })
            if (res.ok && refused) unsigned.file = true
          }
          if (!res.ok) return failed
          return await mediaValueOf(await res.blob(), failed)
        } catch {
          return failed
        }
      })()
      // A failure is not remembered: the next read tries again.
      pending.then((v) => {
        if (v === failed && !derived) mediaCache.delete(address)
      })
      mediaCache.set(address, pending)
    }
    return pending
  }
  /**
   * ENRICHMENT (`enrich`): fields only a read per row returns (an API that
   * returns `birthday`). Answers are kept per row id; a failed read leaves '' and is
   * not retried within the page.
   */
  const enriched = new Map<string, Promise<Record<string, unknown>>>()
  async function withEnrichment<T extends Record<string, unknown>>(rows: readonly T[]): Promise<T[]> {
    const e = d.enrich
    if (!e || d.auth.type === 'none') return [...rows]
    const wanted = rows.filter((r) => typeof r['id'] === 'string' && (!e.when || r[e.when.field] === e.when.equals)).slice(0, e.max ?? 200)
    const urlOf = (r: Record<string, unknown>): string => {
      const own: Record<string, string> = {}
      for (const [k, v] of Object.entries(r)) if (typeof v === 'string' || typeof v === 'number') own[k] = encodeURIComponent(String(v))
      return fill(e.path, own)
    }
    const pick = (body: unknown): Record<string, unknown> => {
      const out: Record<string, unknown> = {}
      for (const f of e.fields) {
        const v = body && typeof body === 'object' ? (body as Record<string, unknown>)[f] : undefined
        out[f] = typeof v === 'string' || typeof v === 'number' ? v : ''
      }
      return out
    }
    const blank = pick(undefined)
    // A row value bound into the read's path is one safe segment, or the row is left blank and nothing is sent for it.
    const pathKeys = [...e.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string)
    const bindable = (r: Record<string, unknown>): boolean =>
      pathKeys.every((k) => {
        const v = r[k]
        return typeof v !== 'string' && typeof v !== 'number' ? true : isSafeBoundSegment(String(v))
      })
    const todo = wanted.filter((r) => !enriched.has(String(r['id'])))
    const settle = (r: Record<string, unknown>, p: Promise<Record<string, unknown>>): void => {
      enriched.set(String(r['id']), p)
    }
    for (const r of wanted) if (!bindable(r) && !enriched.has(String(r['id']))) settle(r, Promise.resolve(blank))
    const todoSafe = todo.filter((r) => !enriched.has(String(r['id'])))
    if (e.batch) {
      const size = e.batch.size ?? 20
      for (let i = 0; i < todoSafe.length; i += size) {
        const chunk = todoSafe.slice(i, i + size)
        const answer: Promise<Map<string, Record<string, unknown>>> = (async () => {
          const got = new Map<string, Record<string, unknown>>()
          try {
            const res = await fetch(guarded(origin + e.batch!.path), {
              method: 'POST',
              headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
              body: JSON.stringify({ requests: chunk.map((r, n) => ({ id: String(n), method: 'GET', url: urlOf(r) })) }),
            })
            if (!res.ok) return got
            const body = (await res.json()) as { responses?: { id?: string; status?: number; body?: unknown }[] }
            for (const x of body.responses ?? []) if (x.status === 200 && x.id !== undefined) got.set(x.id, pick(x.body))
          } catch {
            // left blank
          }
          return got
        })()
        chunk.forEach((r, n) => settle(r, answer.then((m) => m.get(String(n)) ?? blank)))
      }
    } else {
      for (const r of todoSafe) {
        settle(r, (async () => {
          try {
            const res = await fetch(guarded(origin + urlOf(r)), { headers: await authHeaders() })
            return res.ok ? pick(await res.json()) : blank
          } catch {
            return blank
          }
        })())
      }
    }
    return Promise.all(
      rows.map(async (r) => {
        const got = enriched.get(String(r['id']))
        return got && wanted.includes(r) ? ({ ...r, ...(await got) } as T) : r
      })
    )
  }
  /** A filled derived-media address stays on the connector's origin and under the template's fixed prefix (the part before its first placeholder). */
  function staysUnder(address: string, template: string): boolean {
    try {
      const home = new URL(origin)
      const url = new URL(address)
      if (url.origin !== home.origin) return false
      const fixed = new URL(origin + template.slice(0, Math.max(0, template.indexOf('{') === -1 ? template.length : template.indexOf('{')))).pathname
      return url.pathname.startsWith(fixed)
    } catch {
      return false
    }
  }
  /** `media.fileAddress`: where the file of a `jsonFields` entry is, and a token for its picture when it is not one itself. */
  function fileLinksOf(url: string, type: unknown): { address: string; thumbnail?: string } {
    const address = fileAddressOf(url)?.toString() ?? ''
    if (!d.media?.downloadUrl?.thumbnail || type === 'image') return { address }
    return { address, thumbnail: address ? registerLazyMedia(() => fetchThumbnail(url)) : '' }
  }
  async function withMedia<T extends Record<string, unknown>>(rows: readonly T[]): Promise<T[]> {
    const fields = d.media?.fields ?? []
    const derived = d.media?.derived ?? []
    if ((fields.length === 0 && derived.length === 0) || d.auth.type === 'none') return [...rows]
    return Promise.all(
      rows.map(async (row) => {
        const out: Record<string, unknown> = { ...row }
        const lazyFields = new Set(d.media?.lazy ?? [])
        for (const f of fields) {
          const v = out[f]
          if (typeof v !== 'string' || !v) continue
          // A lazy field leaves a token (only for a value that is a picture address): the picture is fetched when a block asks.
          if (lazyFields.has(f) && mediaAddress(v)) out[f] = registerLazyMedia(() => fetchMedia(v))
          else out[f] = await fetchMedia(v)
        }
        for (const dv of derived) {
          const own: Record<string, string> = {}
          let safe = true
          for (const k of dv.path.matchAll(/\{(\w+)\}/g)) {
            const v = row[k[1]!]
            if ((typeof v === 'string' || typeof v === 'number') && !isSafeSegment(String(v))) safe = false
          }
          for (const [k, v] of Object.entries(row)) if (typeof v === 'string' || typeof v === 'number') own[k] = encodeURIComponent(String(v))
          const address = origin + fill(dv.path, own)
          if (!safe || !staysUnder(address, dv.path)) {
            out[dv.field] = ''
            continue
          }
          out[dv.field] = dv.lazy ? registerLazyMedia(() => fetchMedia(address, true, true)) : await fetchMedia(address, true, true)
        }
        for (const f of d.media?.jsonFields ?? []) {
          const v = out[f]
          if (typeof v !== 'string' || !v.startsWith('[')) continue
          try {
            const list = JSON.parse(v) as unknown
            if (!Array.isArray(list)) continue
            const bound = await Promise.all(
              list.map(async (e: unknown) => {
                const entry = e as { url?: unknown; type?: unknown }
                if (!entry || typeof entry !== 'object' || typeof entry.url !== 'string') return e
                const url = entry.url
                return { ...entry, ...(d.media?.fileAddress ? fileLinksOf(url, entry.type) : {}), url: lazyFields.has(f) && mediaAddress(url, true) ? registerLazyMedia(() => fetchMedia(url, true)) : await fetchMedia(url, true) }
              })
            )
            out[f] = JSON.stringify(bound)
          } catch {
            // not JSON: left as it is
          }
        }
        return out as T
      })
    )
  }

  /**
   * FILES OF A WRITE (`write.upload`). `$files` (the writer's reserved key)
   * holds `File`s: each is checked against `maxBytes`, then sent with one
   * `PUT` to the declared path (name made safe, a taken name renamed by the
   * API), and the record's `field` receives the JSON list of what was stored
   * (after any list it already holds).
   *
   * A CHANGE THAT NAMES THE LIST (`id` given, `rest[field]` a JSON list) keeps
   * only those entries the record really holds, matched by `id` (else by
   * `name`) and written back as STORED: a page reads the list with its
   * addresses bound to blob: URLs, which must never be written back. So a
   * change can drop entries and add `$files` without overwriting the rest.
   */
  async function uploadedWith(
    entityType: EntityTypeId,
    data: Record<string, unknown>,
    id?: EntityInstanceId,
    sending?: UploadOptions
  ): Promise<{ ok: true; data: Record<string, unknown>; pictures?: Record<string, string> } | { ok: false; error: string }> {
    const { $files: files, $images: images, $imageFields: imageFields, $imageAlts: imageAlts, ...rest } = data
    const how = d.write?.upload
    if (how && id !== undefined && typeof rest[how.field] === 'string' && String(rest[how.field]).startsWith('[')) {
      let given: Array<{ id?: unknown; name?: unknown }> = []
      try {
        given = JSON.parse(String(rest[how.field])) as typeof given
      } catch {
        return { ok: false, error: `The list "${how.field}" is not valid JSON.` }
      }
      const bound = await resolveBindings({})
      const base = await baseFor({})
      const answer = await base.exchange('GET', guarded(origin + fill(d.path, { ...bound, entityType: pathSegment(entityType, 'the entity type') }) + '/' + pathSegment(id, 'the id') + (d.params?.['expand'] ? `?expand=${d.params['expand']}` : '')))
      if (!answer.success) return { ok: false, error: answer.error }
      const raw = (Array.isArray(answer.data) ? {} : answer.data) as Record<string, unknown>
      const flat = readFlatten && readFlatten !== '*' ? (raw[readFlatten] as Record<string, unknown> | undefined) : raw
      let held: Array<{ id?: unknown; name?: unknown }> = []
      try {
        const text = flat?.[how.field]
        held = typeof text === 'string' && text.startsWith('[') ? (JSON.parse(text) as typeof held) : []
      } catch {
        held = []
      }
      const kept = given
        .map((g) => held.find((h) => (g.id !== undefined && g.id !== '' ? h.id === g.id : h.name === g.name)))
        .filter((h): h is NonNullable<typeof h> => h !== undefined)
      rest[how.field] = JSON.stringify(kept)
    }
    if (files === undefined && images === undefined) return { ok: true, data: rest }
    if (!how) return { ok: false, error: `engine "${name}" declares no upload (write.upload)` }
    if (images !== undefined && !how.pictureValue) return { ok: false, error: `engine "${name}" declares no picture value (write.upload.pictureValue)` }
    // PICTURE COLUMNS (`$images` + `$imageFields`, parallel lists): each file is stored like a `$files` one, and the
    // record's column NAMED at the same position receives the picture value the declaration builds
    // (`upload.pictureValue`, with the alt text when `$imageAlts` names one) instead of joining the `field` list.
    const pictures: Array<{ field: string; file: Blob }> = []
    if (images !== undefined) {
      const fl = (Array.isArray(images) ? images : [images]) as Blob[]
      const names = (Array.isArray(imageFields) ? imageFields : [imageFields]) as unknown[]
      if (fl.length !== names.length || names.some((n) => typeof n !== 'string' || n === '')) {
        return { ok: false, error: '$images and $imageFields must be lists of the same length, the second one of column names.' }
      }
      fl.forEach((file, i) => pictures.push({ field: names[i] as string, file }))
    }
    if (files === undefined && pictures.length === 0) return { ok: true, data: rest }
    const list = (files === undefined ? [] : Array.isArray(files) ? files : [files]) as Blob[]
    const all = [...list, ...pictures.map((p) => p.file)]
    const named = all.map((f) => ({ file: f, name: safeFileName((f as { name?: string }).name ?? 'file') }))
    const maxBytes = how.maxBytesByType?.[String(entityType)] ?? how.maxBytes
    for (const { file, name: fileName } of named) {
      if (file.size > maxBytes) {
        return { ok: false, error: `FILE_TOO_LARGE: "${fileName}" is ${file.size} bytes; the limit is ${maxBytes}.` }
      }
    }
    const total = all.reduce((n, f) => n + f.size, 0)
    let sentBytes = 0
    const bound = await resolveBindings({})
    const stored: Array<{ url: string; name: string; type: string; id?: string }> = []
    const pictureValues: Record<string, string> = {}
    const alts = (Array.isArray(imageAlts) ? imageAlts : []) as unknown[]
    for (const [index, { file, name: fileName }] of named.entries()) {
      if (sending?.signal?.aborted) return { ok: false, error: WRITE_CANCELLED }
      const template = how.paths?.[String(entityType)] ?? how.path
      let url: string
      try {
        const segments = { entityType: pathSegment(entityType, 'the entity type'), name: pathSegment(fileName, 'the file name') }
        url = guarded(origin + fill(template, { ...bound, ...segments }) + (how.query ? (template.includes('?') ? '&' : '?') + how.query : ''))
      } catch {
        return { ok: false, error: `UPLOAD_FAILED: unsafe name ("${fileName}")` }
      }
      const init: RequestInit = {
        method: 'PUT',
        headers: { ...(await authHeaders()), 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
        ...(sending?.signal ? { signal: sending.signal } : {}),
      }
      const before = sentBytes
      const report = sending?.onProgress && total > 0 ? (part: number) => sending.onProgress!((before + part * file.size) / total) : undefined
      let res: Response
      try {
        res = report && typeof XMLHttpRequest !== 'undefined' ? await uploadWithProgress(url, init, report) : await fetch(url, init)
      } catch (err) {
        if (sending?.signal?.aborted) return { ok: false, error: WRITE_CANCELLED }
        throw err
      }
      sentBytes += file.size
      if (!res.ok) return { ok: false, error: `UPLOAD_FAILED: "${fileName}" (${res.status})` }
      const answer = (await res.json()) as Record<string, unknown>
      const text = (key: string): string | undefined => (typeof answer[key] === 'string' ? (answer[key] as string) : undefined)
      const item = { id: text(how.response?.id ?? 'id'), name: text(how.response?.name ?? 'name'), webUrl: text(how.response?.address ?? 'url') }
      let rel = ''
      let host = ''
      try {
        const u = new URL(item.webUrl ?? '')
        rel = decodeURIComponent(u.pathname)
        host = u.origin
      } catch {
        return { ok: false, error: `UPLOAD_FAILED: "${fileName}" (no address answered)` }
      }
      if (index >= list.length) {
        const alt = alts[index - list.length]
        const hasAlt = typeof alt === 'string' && alt !== ''
        const value: Record<string, string> = {}
        for (const [key, template] of Object.entries(how.pictureValue!)) {
          if (template.includes('{alt}') && !hasAlt) continue
          value[key] = template.split('{name}').join(item.name ?? fileName).split('{origin}').join(host).split('{path}').join(rel).split('{alt}').join(hasAlt ? alt : '')
        }
        pictureValues[pictures[index - list.length]!.field] = JSON.stringify(value)
        continue
      }
      const type = /^image\//.test(file.type) ? 'image' : /^video\//.test(file.type) ? 'video' : 'file'
      stored.push({ url: rel, name: item.name ?? fileName, type, ...(item.id ? { id: item.id } : {}) })
    }
    // Stopped after the last byte, before the record: nothing is written.
    if (sending?.signal?.aborted) return { ok: false, error: WRITE_CANCELLED }
    // The picture values are the host's own shape: they go to the record AFTER the read-direction transforms (hosted-file-url would turn them into addresses).
    if (list.length === 0) return { ok: true, data: rest, pictures: pictureValues }
    const before = typeof rest[how.field] === 'string' && String(rest[how.field]).startsWith('[') ? (JSON.parse(String(rest[how.field])) as unknown[]) : []
    return { ok: true, data: { ...rest, [how.field]: JSON.stringify([...before, ...stored]) }, pictures: pictureValues }
  }
  function safeFileName(raw: string): string {
    const cleaned = raw.replace(/[\\/:*?"<>|#%]/g, '_').replace(/^\.+/, '').trim()
    return cleaned || 'file'
  }

  /** A query may name its own binding overrides (e.g. a different site). */
  function overridesFrom(query: EntityQuery | undefined): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries((query ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string' && k in stringConfig) {
        const safe = overrideAsPath(v)
        // A default that starts with "/" is a path: an override of it is one too (never a host or userinfo).
        if (safe === undefined || ((stringConfig[k] ?? '').startsWith('/') && !safe.startsWith('/'))) throw new BoundValueError(`SOURCE_FAILED: unsafe path override (${k})`)
        out[k] = safe
      }
    }
    return out
  }

  /** A declared search (`search`): the text POSTed as the declaration's body, hits read into rows. */
  async function searchQuery(_entityType: EntityTypeId, query: EntityQuery): Promise<ConnectorQueryResult> {
    const how = d.search!
    try {
      const rawText = typeof query.search === 'string' ? query.search.trim() : ''
      const args = searchArgs(rawText, how.args, new Set(Object.keys(await resolveBindings({}))))
      const text = args ? rawText : rawText.replace(/["\\]/g, ' ').trim()
      const cut = paginationOf(query.pagination)
      const wanted = cut?.limit ?? 25
      if (text === '') return { success: true, result: { items: [], total: 0, offset: 0, limit: wanted, hasMore: false } }
      const bound = await resolveBindings({})
      const size = Math.min(how.pageSize ?? 25, wanted)
      const maxPages = how.maxPages ?? 4
      const base = await baseFor({})
      const rows: Record<string, unknown>[] = []
      let more = false
      let from = cut?.offset ?? 0
      for (let page = 0; page < maxPages; page++) {
        let body: unknown
        try {
          body = fillJson(how.body, { ...bound, q: args ? '' : text }, { from, size }, args)
        } catch (err) {
          if (err instanceof BoundValueError) return { success: false, error: `search refused: ${err.message}` }
          throw err
        }
        const answer = await base.exchange(how.method, guarded(origin + fill(how.path, bound)), body as Record<string, unknown>)
        if (!answer.success) return { success: false, error: answer.error, ...(answer.code !== undefined ? { code: answer.code } : {}) }
        const hits = readPath(answer.data, how.items)
        const list = Array.isArray(hits) ? hits : []
        for (const hit of list) {
          const row: Record<string, unknown> = {}
          for (const [key, path] of Object.entries(how.map)) {
            const v = readPath(hit, path)
            if (v !== undefined) row[key] = v
          }
          rows.push(row)
        }
        more = how.more ? readPath(answer.data, how.more) === true : false
        from += size
        if (!more || list.length === 0 || rows.length >= wanted) break
      }
      const items = rows.slice(0, wanted)
      return { success: true, result: { items, total: (cut?.offset ?? 0) + items.length + (more || rows.length > wanted ? 1 : 0), offset: cut?.offset ?? 0, limit: wanted, hasMore: more || rows.length > wanted } }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : 'engine search failed' }
    }
  }

  return {
    name,
    type: 'custom' as const,

    async query(entityType: EntityTypeId, query: EntityQuery): Promise<ConnectorQueryResult> {
      if (d.search) return searchQuery(entityType, query)
      try {
        const overrides = overridesFrom(query)
        const base = await baseFor(overrides)
        // A declared engine talks to a FOREIGN API. The base connector would
        // serialise the surface's query as the platform's own wire params —
        // `filter=<json>&sort=&limit=&offset=` — which mean nothing there:
        // A foreign API may answer 400 to any list read carrying `filter=`.
        // What the declaration MAPS (`query`) is put to the API in its own
        // words; only what did not go there whole is applied here
        // (connector-manifest §3.2). A filter the API applied is not applied
        // again: it may name a parameter no row carries, and would drop every row.
        const plan = planDeclaredQuery(d.query, query)
        if (plan.matchesNothing) {
          // `in` of nothing: no row can match, so nothing is read (reading the list to drop every row would be the whole-list pull this mapping exists to avoid).
          const cutNone = paginationOf(query.pagination)
          return { success: true, result: { items: [], total: 0, offset: cutNone?.offset ?? 0, limit: cutNone?.limit ?? 0, hasMore: false } }
        }
        if (plan.recordId !== undefined) {
          const one = await readRecord(base, entityType, overrides, plan.recordId, query)
          const kept = applyEntityQuery(one, { ...(query.filter ? { filter: query.filter } : {}) }).items
          const expandedOne = await expandRows(kept, query.expand, expandReader(base, overrides))
          const itemsOne = await withMedia(await withEnrichment(expandedOne))
          return { success: true, result: { items: itemsOne, total: itemsOne.length, offset: 0, limit: itemsOne.length, hasMore: false } }
        }
        if (plan.clientSide.length > 0) {
          devWarn(
            `cs:${String(entityType)}:${plan.clientSide.join('|')}`,
            `"${name}" ${String(entityType)}: part of the query is applied in the browser, after the API sent more rows than the page needs: ${plan.clientSide.join('; ')}.`
          )
        }
        const read = await readPages(base, entityType, overrides, plan, query)
        const local: EntityQuery = {
          ...(query.filter && !plan.filterMapped ? { filter: query.filter } : {}),
          ...(query.search && !plan.searchMapped ? { search: query.search } : {}),
          ...(query.sort ? { sort: query.sort } : {}),
          ...(plan.pagedByServer ? {} : query.pagination ? { pagination: query.pagination } : {}),
        }
        const applied = applyEntityQuery(read.rows, local)
        const cut = paginationOf(query.pagination)
        const result = plan.pagedByServer
          ? {
              items: applied.items,
              total: (cut?.offset ?? 0) + applied.items.length + (read.more ? 1 : 0),
              offset: cut?.offset ?? 0,
              limit: cut?.limit ?? applied.items.length,
              hasMore: read.more,
            }
          : { ...applied, hasMore: applied.hasMore || read.more }
        const expanded = await expandRows(result.items, query.expand, expandReader(base, overrides))
        const items = await withMedia(await withEnrichment(expanded))
        return { success: true, result: { ...result, items } }
      } catch (err) {
        if (err instanceof ReadFailure) return { success: false, error: err.message, ...(err.code !== undefined ? { code: err.code } : {}) }
        return { success: false, error: err instanceof Error ? err.message : 'engine query failed' }
      }
    },

    async read(entityType: EntityTypeId, instanceId: EntityInstanceId): Promise<ConnectorResult> {
      const result = await this.query(entityType, { filter: { field: d.query?.recordKey ?? 'id', operator: 'eq', value: String(instanceId) } })
      if (!result.success) return { success: false, error: result.error }
      const match = result.result.items.find((i) => (i as { id?: unknown }).id === instanceId)
      return match ? { success: true, data: match } : { success: false, error: 'Not found' }
    },

    async create(entityType: EntityTypeId, rawData: Record<string, unknown>, sending?: UploadOptions): Promise<ConnectorResult> {
      try {
        const sent = await uploadedWith(entityType, rawData, undefined, sending)
        if (!sent.ok) return { success: false, error: sent.error }
        const data = sent.data
        const base = await baseFor({})
        // The wrap belongs to the LAYER: the base posts whatever it is handed,
        // and the declaration says what shape to hand it.
        const written = { ...applyTransforms(data), ...(sent.pictures ?? {}) }
        const body = d.write?.bodyWrap ? { [d.write.bodyWrap]: written } : written
        const result = await base.create(entityType, body)
        return result.success ? { success: true, data: mapRow(result.data) } : result
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'engine create failed' }
      }
    },

    /**
     * A change, AS DECLARED (`write.update`): its method, its path below the
     * collection (`{id}` filled; default `/{id}`) and its own body wrap. A
     * declaration without `write.update` still refuses, naming why — an API
     * whose update shape nobody stated is not guessed at.
     */
    async update(
      entityType: EntityTypeId,
      instanceId: EntityInstanceId,
      rawData: Record<string, unknown>,
      sending?: UploadOptions
    ): Promise<ConnectorResult> {
      const how = d.write?.update
      if (!how) {
        return { success: false, error: `engine "${name}" declares no update (write.update)` }
      }
      try {
        const sent = await uploadedWith(entityType, rawData, instanceId, sending)
        if (!sent.ok) return { success: false, error: sent.error }
        const data = sent.data
        const bound = await resolveBindings({})
        const collection = guarded(origin + fill(d.path, { ...bound, entityType: pathSegment(entityType, 'the entity type') }))
        const suffix = fill(how.path ?? '/{id}', { id: pathSegment(instanceId, 'the id') })
        const fields = { ...applyTransforms(stripKeys(data)), ...(sent.pictures ?? {}) }
        const body = how.bodyWrap ? { [how.bodyWrap]: fields } : fields
        const base = await baseFor({})
        const answer = await base.exchange(how.method, guarded(collection + suffix), body)
        if (!answer.success) return answer
        const raw = Array.isArray(answer.data) ? {} : answer.data
        // An API answers a change with the whole item, the changed bag alone
        // (a `…/fields` bag) or nothing (204): the row is built from what
        // came back, over the id that was changed.
        const mapped = readFlatten && raw[readFlatten] ? mapRow(raw) : applyTransforms({ ...raw })
        return { success: true, data: { ...fields, ...mapped, id: instanceId } }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'engine update failed' }
      }
    },

    async delete(entityType: EntityTypeId, instanceId: EntityInstanceId): Promise<ConnectorResult> {
      try {
        const base = await baseFor({})
        return await base.delete(entityType, instanceId)
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'engine delete failed' }
      }
    },

    /**
     * A FILE through this connection (the `download` action): `GET` of `path` on
     * the declared host, with the connection's own bearer token, answered as a
     * blob and the name `Content-Disposition` gives it (else the path's last
     * segment). `path` is an address on the declared host and nowhere else: it
     * starts with one `/`, has no `.`/`..` segment, no backslash or control
     * character, and the token never leaves the host. A connection that needs
     * no credential (`auth.type: none`) sends none.
     */
    async download(path: string, downloadOptions?: { readonly signal?: AbortSignal }): Promise<DownloadedFile> {
      // eslint-disable-next-line no-control-regex
      if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f]/.test(path)) {
        return { success: false, error: `a download path is an address on the connection's host, starting with one "/" (got "${String(path)}")` }
      }
      const bare = path.split(/[?#]/)[0] ?? ''
      const unsafe = bare.split('/').some((seg) => {
        try {
          const t = decodeURIComponent(seg)
          // eslint-disable-next-line no-control-regex
          return t === '.' || t === '..' || /[\\/\u0000-\u001f]/.test(t)
        } catch {
          return true
        }
      })
      if (unsafe) return { success: false, error: `the download path "${path}" has a segment that leaves the connection's host path` }
      const url = origin.replace(/\/+$/, '') + path
      try {
        const home = new URL(origin)
        const target = new URL(url)
        if (target.origin !== home.origin || !isUnderBasePath(target.pathname, home.pathname)) {
          return { success: false, error: `the download path "${path}" is not under the connection's host` }
        }
      } catch {
        return { success: false, error: `the download address "${url}" is not valid` }
      }
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { ...(await authHeaders()) },
          // The token is the credential; no cookie rides along to an API that did not ask for one.
          credentials: 'omit',
          ...(downloadOptions?.signal ? { signal: downloadOptions.signal } : {}),
        })
        if (!res.ok) return { success: false, error: `the download answered ${res.status}`, code: res.status }
        const blob = await res.blob()
        const filename = fileNameFromDisposition(res.headers.get('Content-Disposition')) ?? fileNameFromPath(path)
        return { success: true, blob, ...(filename ? { filename } : {}) }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'the download failed' }
      }
    },
  } as EntityConnector & FileDownloader
}
