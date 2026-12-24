/**
 * resolveQueryState — substitute `{{state.x}}` (and any expression) inside a
 * data-source `query` object before it reaches the connector.
 *
 * Without it state would be interpolated ONLY in REST `endpoint` strings and
 * connector/entity sources would pass `source.query` to the engine raw, so a
 * pagination block writing `state.page` and a segmented-control writing
 * `state.severity` could never reach `query.pagination.offset` or
 * `query.filter.value`. This walks the query deeply and resolves every string
 * that contains `{{ }}`.
 *
 * A string that is EXACTLY one expression (`"{{state.page}}"`) resolves to
 * the raw value (number stays number, array stays array) so
 * `pagination.limit: "{{state.pageSize}}"` yields a number, not "20".
 * Mixed strings (`"prefix-{{state.x}}"`) resolve to a string.
 *
 * THE CALLER'S OWN RECORD (data-protocol §2.2). A query value may read the
 * signed-in visitor, `{{me.*}}` (`me` is `__auth.user`, `null` while nobody
 * is signed in): `{ field: "email", operator: "eq", value: "{{me.email}}" }`
 * finds the caller's own row in a shared collection. It is only a filter
 * value: who may read which rows is still the server's access rules. A
 * condition on `me` that resolves to nothing — nobody signed in — matches
 * NOTHING (queryAsksForNothing), never "no constraint": signed out, "your
 * team" must not list every team.
 */
import type { CapabilityScope } from '../capability-modules.js'
import { createExpressionContext, evaluate, interpolate } from '../surface/expression.js'
import { readsName } from './source-deps.js'

const WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/
/** An expression that reads the signed-in visitor. */
const READS_ME = /(?:^|[^\w.$])me\b/

/**
 * `scope` is the rows of the OTHER sources of the page, by source id: a query
 * value may read them (`{{slice(pluck(ann, 'id'), 0, 40)}}`), so a likes source
 * asks for the items the list above it shows and not for every like there is.
 * `state` and `me` always win over a source of the same id.
 */
export function resolveQueryState<T>(
  query: T,
  state: Readonly<Record<string, unknown>>,
  me?: unknown,
  scope?: Readonly<Record<string, unknown>>,
  /** The capabilities of the app this page is of (capability-modules.ts). */
  caps?: CapabilityScope
): T {
  const ctx = createExpressionContext({ ...(scope ?? {}), state, me: me ?? null }, undefined, undefined, caps)
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (!v.includes('{{')) return v
      const whole = WHOLE.exec(v)
      if (whole && whole[1] !== undefined) {
        const r = evaluate(whole[1], ctx)
        if (!r.success) return undefined
        // An "All" segment and an empty search box both write '' (or null) into
        // state. Read literally that is `field eq ''`, which matches no row —
        // the control that was meant to WIDEN the list emptied it. A whole
        // expression resolving to nothing is no constraint, so the key drops.
        // A literal '' written into the query by an author is untouched: only
        // an expression can resolve away.
        if (r.value === '' || r.value === null) return undefined
        return r.value
      }
      const r = interpolate(v, ctx)
      return r.success ? r.value : v
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        const w = walk(val)
        // an unresolved whole-expression drops the key so the connector sees
        // "no constraint", not `undefined` as a literal filter value
        if (w !== undefined) out[k] = w
      }
      return out
    }
    return v
  }
  return walk(query) as T
}

/**
 * AN EMPTY RECORD KEY ASKS FOR NO RECORD (data-protocol §1.1).
 *
 * An emptied state value drops its key from the query (above), which is what
 * lets an "All" choice widen a list. On the record's own key it did the
 * opposite of what the page meant: `id eq {{state.id}}` with no `?id=` lost
 * its only constraint and listed EVERY record, so a detail page opened on the
 * first dish and a `notFoundWhenEmpty` source never found itself missing.
 * Pages worked around it with a sentinel (`state.id || 'none'`).
 *
 * An equality whose value is exactly one expression and resolves to nothing
 * (`''`, `null`, absent or unevaluable) MATCHES NOTHING when
 *  - its field is `id`, the record's address — the analogue of a REST path
 *    value (endpoint.ts); or
 *  - the source is `notFoundWhenEmpty`: it is the one record the page shows,
 *    so any key it is looked up by is its address.
 * So does a condition, with any operator, whose value reads ANOTHER SOURCE's
 * rows (`scope`) and comes to nothing: "the bookings of these rooms" with no
 * rooms is no booking, never every booking.
 * Elsewhere such a value stays no constraint. True when the whole filter can
 * match nothing: a top-level or `and` member that matches nothing, or an `or`
 * every branch of which does. A source asking for nothing is idle — not
 * fetched, no rows, `__idle.<id>` true.
 */
export function queryAsksForNothing(
  query: unknown,
  state: Readonly<Record<string, unknown>>,
  notFoundWhenEmpty = false,
  me?: unknown,
  scope?: Readonly<Record<string, unknown>>,
  /** The capabilities of the app this page is of (capability-modules.ts). */
  caps?: CapabilityScope
): boolean {
  if (!query || typeof query !== 'object') return false
  const filter = (query as { filter?: unknown }).filter
  if (!filter || typeof filter !== 'object') return false
  const ctx = createExpressionContext({ ...(scope ?? {}), state, me: me ?? null }, undefined, undefined, caps)
  const sources = Object.keys(scope ?? {})
  const onSource = (expression: string): boolean => sources.some((id) => readsName(expression, id))
  const emptyKey = (n: Record<string, unknown>): boolean => {
    // `in` of nothing (a list of ids that came out empty) matches no row: asking the host for it
    // would pull the whole collection for the browser to throw away.
    if (n.operator === 'in' && typeof n.field === 'string' && n.field !== '') {
      if (Array.isArray(n.value)) return n.value.length === 0
      if (typeof n.value === 'string') {
        const w = WHOLE.exec(n.value)
        if (w && w[1] !== undefined) {
          const r = evaluate(w[1], ctx)
          if (r.success && Array.isArray(r.value)) return r.value.every((v) => v === undefined || v === null || v === '')
          return onSource(w[1]) && (!r.success || r.value === '' || r.value === null || r.value === undefined)
        }
      }
      return false
    }
    if (typeof n.field !== 'string' || n.field === '' || typeof n.value !== 'string') return false
    const whole = WHOLE.exec(n.value)
    if (!whole || whole[1] === undefined) return false
    // A condition on the caller or on another source's rows (any operator) asks for nothing without one.
    const onCaller = READS_ME.test(whole[1]) || onSource(whole[1])
    if (!onCaller && n.operator !== 'eq') return false
    if (!onCaller && !notFoundWhenEmpty && n.field !== 'id') return false
    const r = evaluate(whole[1], ctx)
    return !r.success || r.value === '' || r.value === null || r.value === undefined
  }
  const nothing = (node: unknown): boolean => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false
    const n = node as Record<string, unknown>
    if (emptyKey(n)) return true
    if (Array.isArray(n.and) && n.and.some(nothing)) return true
    return Array.isArray(n.or) && n.or.length > 0 && n.or.every(nothing)
  }
  return nothing(filter)
}

/** True when any string inside the query carries an expression. */
export function queryHasState(query: unknown): boolean {
  if (typeof query === 'string') return query.includes('{{')
  if (Array.isArray(query)) return query.some(queryHasState)
  if (query && typeof query === 'object') return Object.values(query as Record<string, unknown>).some(queryHasState)
  return false
}
