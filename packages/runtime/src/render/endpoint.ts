/**
 * resolveEndpoint — place surface state into a REST source's `endpoint`.
 *
 * EVERY VALUE IS URL-ENCODED WHEN THE ENDPOINT MIXES TEXT AND EXPRESSIONS.
 *
 * A raw interpolation would be harmless if state could only come from the
 * page's own controls, but a published app can seed state from its address
 * (`/product?id=12`): `?id=12/../../admin` or `?id=1%26role=owner` would
 * rewrite the path or the query of a request the visitor's credential rides on. A space or a `ü`
 * was always encoded by `fetch`; what this adds is `& # + % ? /`.
 *
 * Four rules:
 *
 *   - mixed endpoint (`/products/{{state.id}}`, `?q={{state.q}}`): each value
 *     goes through `encodeURIComponent` — ALL values, not only the ones that
 *     came from the address, because the renderer cannot tell them apart;
 *   - `urlEncode(v)` in a mixed endpoint is `v`: the endpoint encodes it, once;
 *   - a value that is exactly `.` or `..` becomes `''` — `encodeURIComponent`
 *     leaves both alone, and a lone `..` segment still climbs a directory;
 *   - an endpoint that is ONE expression (`"{{state.url}}"`) is left as it
 *     resolves, unencoded — today's behaviour. The published-app runner never
 *     seeds a key read there (nor one read in the scheme/host part), so the
 *     address cannot reach it.
 *
 * A failed expression leaves the endpoint as authored, as it always did.
 *
 * @module @pwfabric/runtime/render/endpoint
 */
import type { CapabilityScope } from '../capability-modules.js'
import { createExpressionContext, evaluate, interpolate, type ExpressionContext } from '../surface/expression.js'

/** `"{{ expr }}"` and nothing else (surrounding whitespace allowed). */
const WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/

/** One `{{ … }}` placeholder — the same shape `interpolate` walks. */
const PLACEHOLDER = /\{\{(.+?)\}\}/g

const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * `urlEncode` WHERE THE ENDPOINT ENCODES EVERY VALUE ITSELF: the value's text,
 * so `/items/{{urlEncode(state.id)}}` is encoded once and asks for the same
 * address as `/items/{{state.id}}` (`a/b` is `a%2Fb`, not `a%252Fb`).
 */
const encodedByEndpoint = (ctx: ExpressionContext): ExpressionContext => ({
  ...ctx,
  helpers: { ...ctx.helpers, urlEncode: (v: unknown) => String(v ?? '').replace(loneSurrogate, '\uFFFD') },
})

/** The form a single state value takes inside a mixed endpoint. */
export function encodeEndpointValue(value: unknown): string {
  const s = String(value ?? '')
  if (s === '.' || s === '..') return ''
  return encodeURIComponent(s)
}

export function resolveEndpoint(
  endpoint: string,
  state: Readonly<Record<string, unknown>>,
  /** The capabilities of the app this page is of (capability-modules.ts). */
  caps?: CapabilityScope
): string {
  if (!endpoint.includes('{{')) return endpoint
  const ctx = createExpressionContext({ state: state as Record<string, unknown> }, undefined, undefined, caps)

  // One expression: resolved as before, no encoding (see module note).
  if (WHOLE.test(endpoint)) {
    const r = interpolate(endpoint, ctx)
    return r.success ? r.value : endpoint
  }

  const values = encodedByEndpoint(ctx)
  let failed = false
  const out = endpoint.replace(PLACEHOLDER, (_match, expression: string) => {
    if (failed) return ''
    const r = evaluate(expression.trim(), values)
    if (!r.success) {
      failed = true
      return ''
    }
    return encodeEndpointValue(r.value)
  })
  return failed ? endpoint : out
}

/**
 * Would this endpoint be requested with a required value MISSING?
 *
 * A detail source is authored as `/carts/{{state.numara}}`. Until the visitor
 * types a number, `numara` is empty and the request would go to `/carts/` —
 * the whole collection (DummyJSON redirects there), which then fails `returns`
 * and opens the page on an error. A placeholder in the PATH is
 * required: when it resolves to nothing (`''`, `null`, `undefined`) or cannot
 * be evaluated, the source is not fetched at all and stays idle.
 *
 * A placeholder in the QUERY STRING (`?q={{state.q}}`) is not required — an
 * empty search box legitimately means "no constraint". An endpoint that is
 * ONE expression (`{{state.url}}`) is required as a whole.
 */
export function endpointMissingPathValue(
  endpoint: string,
  state: Readonly<Record<string, unknown>>,
  /** The capabilities of the app this page is of (capability-modules.ts). */
  caps?: CapabilityScope
): boolean {
  if (!endpoint.includes('{{')) return false
  const ctx = createExpressionContext({ state: state as Record<string, unknown> }, undefined, undefined, caps)
  const empty = (expression: string): boolean => {
    const r = evaluate(expression.trim(), ctx)
    return !r.success || r.value === undefined || r.value === null || String(r.value).trim() === ''
  }
  const whole = WHOLE.exec(endpoint)
  if (whole) return empty(whole[1] ?? '')

  // The path part ends at the first `?` or `#` that is not inside a placeholder.
  let pathEnd = endpoint.length
  for (let i = 0, depth = 0; i < endpoint.length; i++) {
    if (endpoint.startsWith('{{', i)) {
      depth++
      i++
    } else if (endpoint.startsWith('}}', i) && depth > 0) {
      depth--
      i++
    } else if (depth === 0 && (endpoint[i] === '?' || endpoint[i] === '#')) {
      pathEnd = i
      break
    }
  }
  for (const m of endpoint.slice(0, pathEnd).matchAll(PLACEHOLDER)) {
    if (empty(m[1] ?? '')) return true
  }
  return false
}

/**
 * AN AGGREGATE'S FILTER IS RESOLVED AT FETCH TIME, NOT AT REWRITE TIME.
 *
 * A host that serves the app's own records rewrites an `entity` aggregate
 * into a `rest` source whose endpoint carries the filter as JSON
 * (`…/records/<T>/count?filter={…}`), and keeps the `aggregate` beside it.
 * The rewrite runs once, before any state exists, so a filter reading
 * `{{state.kid}}` was baked into the address percent-encoded — out of
 * `resolveEndpoint`'s reach — and the host counted rows whose field equals
 * the literal text `{{state.kid}}`: always 0.
 *
 * Given the source's `aggregate.filter` already resolved against state
 * (`resolveQueryState`, as `query.filter` is), this puts it in place of the
 * endpoint's `filter` parameter. A filter that resolves to nothing (`{}`)
 * drops the parameter: no constraint, as an emptied `query.filter` does.
 */
export function withAggregateFilter(endpoint: string, filter: unknown): string {
  const hashAt = endpoint.indexOf('#')
  const hash = hashAt >= 0 ? endpoint.slice(hashAt) : ''
  const beforeHash = hashAt >= 0 ? endpoint.slice(0, hashAt) : endpoint
  const qAt = beforeHash.indexOf('?')
  const path = qAt >= 0 ? beforeHash.slice(0, qAt) : beforeHash
  const params = new URLSearchParams(qAt >= 0 ? beforeHash.slice(qAt + 1) : '')
  const empty =
    filter === undefined ||
    filter === null ||
    (typeof filter === 'object' && Object.keys(filter as object).length === 0)
  if (empty) params.delete('filter')
  else params.set('filter', JSON.stringify(filter))
  const qs = params.toString()
  return `${path}${qs ? `?${qs}` : ''}${hash}`
}
