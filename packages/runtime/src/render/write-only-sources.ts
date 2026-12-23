/**
 * WRITE-ONLY SOURCES — a form's target that nothing on the page reads.
 *
 * A data source a form writes to (`platform/entities` `config.formBindings[].sourceId`)
 * was also fetched as a list on mount and again after every submit (the
 * bridge's `refreshAll`). For an intake-only model — anonymous visitors may
 * create, never list — that is a refused request on every visit and every
 * submit (`GET /_host/records/<model>` → 403
 * `RECORDS_NOT_PUBLIC`, `__errors.records` set, no block bound to it).
 *
 * A source is write-only when:
 *  - at least one form binding or `write` action targets it, and every form
 *    binding that does writes with POST (a PATCH/PUT needs the loaded record
 *    to know what to update; a `write` names its record itself), and
 *  - its id is referenced NOWHERE else: no block (props, expressions, actions,
 *    repeat), no behavior, no other source, no other capability config.
 *
 * WHAT COUNTS AS A READ. A page reads a source through an expression
 * (`{{orders}}`, `{{__errors.orders}}`, `{{length(orders)}}`) or by naming it
 * whole as a value (`{ "type": "refresh", "sourceId": "orders" }`). So a
 * string reads `<id>` when it IS the id, or when one of its `{{ … }}`
 * expressions reads the id at its ROOT (`expressionRootReads`, the parsed
 * expression the evaluator walks). Plain text does not: the check
 * used to search every string for the word, and the shop's own nav link
 * `/orders` (label "Orders" aside) made the checkout's write-only `orders`
 * source read — a 401 on every visit to a page that only creates orders.
 * Inside an expression a MEMBER of something else (`{{order.returns}}`), an
 * object key (`{ lose: 1 }`) and quoted text (`state.ask == 'lose'`) are no
 * reads: each made a page GET a source it only writes. The page's own maps
 * (`__errors.open`, `__errors[x]` and their like) do read it. An expression
 * that does not parse errs on the side of fetching (its words outside quotes).
 * A `write` action names its source to write it, not to read it, and a
 * source only a `write` action names is written to and never listed.
 * A write-only source stays declared and registered — it is still the write
 * target — it is just never asked for its rows.
 *
 * @module @pwfabric/runtime/render/write-only-sources
 */

import { expressionRootReads } from '../binding/expression.js'
import { isCapability } from '../capability/type-mapping.js'

interface FormBindingLike {
  readonly sourceId?: unknown
  readonly method?: unknown
}

interface CapabilityLike {
  readonly capability?: string
  readonly config?: unknown
}

export interface WriteOnlySourceInput {
  readonly blocks: readonly unknown[]
  readonly dataSources: readonly { readonly id: string }[]
  readonly capabilities?: readonly unknown[] | undefined
  readonly behaviors?: readonly unknown[] | undefined
}

function collectStrings(value: unknown, out: string[], seen: Set<object>, keys = true): void {
  collectInto(value, out, seen, keys)
}

/** The sources a `write` action names, anywhere in `value` (a block's action, a behavior, an `onSuccess`). */
function collectWriteTargets(value: unknown, out: Set<string>, seen: Set<object>): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const v of value) collectWriteTargets(v, out, seen)
    return
  }
  const rec = value as Record<string, unknown>
  if (rec['type'] === 'write' && typeof rec['sourceId'] === 'string') out.add(rec['sourceId'])
  for (const v of Object.values(rec)) collectWriteTargets(v, out, seen)
}

function collectInto(value: unknown, out: string[], seen: Set<object>, keys = true): void {
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (value === null || typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const v of value) collectInto(v, out, seen, keys)
    return
  }
  const isWrite = (value as Record<string, unknown>)['type'] === 'write'
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isWrite && k === 'sourceId') continue
    // A key can be a reference too (`{ records: … }` maps) — but not a
    // MEMBER NAME of a declaration (`keys` false): a source's own `returns`,
    // a state key `order.returns`. Every rest source declares `returns`, so
    // a source named `returns` read itself through its neighbours.
    if (keys) out.push(k)
    collectInto(v, out, seen, keys)
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The ids of the declared sources that are only ever written to. */
export function writeOnlySourceIds(input: WriteOnlySourceInput): ReadonlySet<string> {
  const capabilities = (input.capabilities ?? []) as readonly CapabilityLike[]
  const entities = capabilities.find((c) => isCapability(c, 'platform/entities'))
  const rawBindings = (entities?.config as { formBindings?: unknown } | undefined)?.formBindings
  const bindings = Array.isArray(rawBindings) ? rawBindings : []

  // Candidates: written by a form (only ever with POST) or by a `write` action.
  const postOnly = new Map<string, boolean>()
  for (const raw of bindings as readonly FormBindingLike[]) {
    if (typeof raw?.sourceId !== 'string') continue
    const isPost = raw.method === undefined || raw.method === 'POST'
    postOnly.set(raw.sourceId, (postOnly.get(raw.sourceId) ?? true) && isPost)
  }
  const written = new Set<string>()
  const writeSeen = new Set<object>()
  collectWriteTargets(input.blocks, written, writeSeen)
  collectWriteTargets(input.behaviors ?? [], written, writeSeen)
  for (const c of capabilities) {
    const config = c.config
    if (config === null || typeof config !== 'object') continue
    const rest: Record<string, unknown> = { ...(config as Record<string, unknown>) }
    delete rest['dataSources']
    collectWriteTargets(rest, written, writeSeen)
  }
  for (const id of written) if (!postOnly.has(id)) postOnly.set(id, true)
  const declared = new Set(input.dataSources.map((s) => s.id))
  const candidates = [...postOnly].filter(([id, post]) => post && declared.has(id)).map(([id]) => id)
  if (candidates.length === 0) return new Set()

  // Everything that could read a source, minus the declarations themselves:
  // the form bindings (they ARE the write) and the source list (each source is
  // checked against the OTHER sources below).
  const strings: string[] = []
  const seen = new Set<object>()
  collectStrings(input.blocks, strings, seen)
  collectStrings(input.behaviors ?? [], strings, seen)
  for (const c of capabilities) {
    const config = c.config
    if (config === null || typeof config !== 'object') continue
    const rest: Record<string, unknown> = { ...(config as Record<string, unknown>) }
    delete rest['dataSources']
    delete rest['behaviors'] // collected above (the same list, seeded from persistence)
    if (c === entities) delete rest['formBindings']
    // Page state's keys are its own names, not reads; its values may be expressions.
    const initial = rest['initialState']
    delete rest['initialState']
    collectStrings(rest, strings, seen)
    if (initial !== undefined) collectStrings(initial, strings, seen, false)
  }

  const result = new Set<string>()
  for (const id of candidates) {
    const others: string[] = []
    for (const s of input.dataSources) if (s.id !== id) collectStrings(s, others, new Set(), false)
    const read = strings.some((s) => readsSource(s, id)) || others.some((s) => readsSource(s, id))
    if (!read) result.add(id)
  }
  return result
}

const EXPRESSION = /\{\{([\s\S]*?)\}\}/g
const QUOTED = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g

/** Does `text` read the source `id` — is it the id, or does an expression in it read the id at its root? */
function readsSource(text: string, id: string): boolean {
  if (text.trim() === id) return true
  if (!text.includes('{{')) return false
  for (const m of text.matchAll(EXPRESSION)) {
    const expression = m[1] ?? ''
    const reads = expressionRootReads(expression)
    if (reads === null) {
      if (wordReads(expression, id)) return true
      continue
    }
    // The id itself, or a page map keyed by source (`__errors.<id>`, any key when computed).
    if (reads.some((r) => r.name === id || (r.name.startsWith('__') && (r.key === id || r.key === null)))) return true
  }
  return false
}

/**
 * An expression the grammar cannot read (it renders nothing either): the id
 * as a whole word outside quotes, not a member of something else, counts, so
 * the check errs on the side of fetching.
 */
function wordReads(expression: string, id: string): boolean {
  const bare = expression.replace(QUOTED, "''")
  const word = new RegExp(`(^|[^A-Za-z0-9_$])${escapeRegExp(id)}(?![A-Za-z0-9_$])`, 'g')
  for (const hit of bare.matchAll(word)) {
    const start = (hit.index ?? 0) + (hit[1]?.length ?? 0)
    if (!isMemberOfOther(bare, start)) return true
  }
  return false
}

/**
 * Is the word at `start` a member of something else (`app.open`, `a?.open`,
 * `list[0].open`)? Not a read of a source of that name. The page's own maps
 * (`__errors.open`, `__idle.open` … any `__` root) are reads: they are keyed
 * by source.
 */
function isMemberOfOther(expression: string, start: number): boolean {
  const before = expression.slice(0, start).replace(/\s+$/, '')
  if (!before.endsWith('.')) return false
  // A spread or a number's point is no member access, but neither is valid here: treat a leading `.` as a member.
  const root = /([A-Za-z_$][A-Za-z0-9_$]*)(?:\??\.[A-Za-z_$][A-Za-z0-9_$]*)*\??\.$/.exec(before)
  return root === null || !(root[1] ?? '').startsWith('__')
}
