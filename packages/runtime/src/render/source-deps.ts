/**
 * A QUERY THAT READS OTHER SOURCES (data-protocol §3).
 *
 * A value of a source's `query`, of its aggregate's `filter`, or its `recordId`, may name
 * another source of the page (`{{pluck(ann, 'id')}}`): the likes of the
 * announcements on show, not of every announcement. Such a source WAITS (no
 * request) until each source it reads has settled, then asks with their rows,
 * and asks again when they change. The ids are found in the expressions with
 * the quoted text removed; a name that is called (`first(…)`) is a helper's.
 *
 * Sources that read each other in a circle can never be asked: none of them
 * has an answer to begin with. Each is idle, and the circle is named.
 *
 * @module @pwfabric/runtime/render/source-deps
 */
import { expressionRootReads } from '../binding/expression.js'
import type { SurfaceDataSourceDefinition } from './data-binding-types.js'

type Source = SurfaceDataSourceDefinition

/** Names that win over a source of the same id in a query (query-state.ts). */
const PAGE_NAMES = new Set(['state', 'me'])
const SOURCE_NAME = /^[A-Za-z_$][\w$-]*$/

/**
 * Whether an expression's text (the part between the braces) reads the name
 * `id` at its root: the parsed expression, as the evaluator walks it
 * (`expressionRootReads`, the condition the write-only check uses too). A
 * member (`order.orders`), an object key and quoted text are no reads. Text
 * the grammar cannot read is searched for the word outside quotes.
 */
export function readsName(expression: string, id: string): boolean {
  if (!SOURCE_NAME.test(id) || PAGE_NAMES.has(id)) return false
  const reads = expressionRootReads(expression)
  if (reads !== null) return reads.some((r) => r.name === id)
  const bare = expression.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''")
  return new RegExp(`(?<![\\w$.-])${id.replace(/\$/g, '\\$')}(?![\\w$-])(?!\\s*\\()`).test(bare)
}

function expressionsIn(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    for (const m of value.matchAll(/\{\{([^{}]+)\}\}/g)) if (m[1] !== undefined) out.push(m[1])
  } else if (Array.isArray(value)) value.forEach((v) => expressionsIn(v, out))
  else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach((v) => expressionsIn(v, out))
}

/** The sources a source names, itself included when it names itself. */
function namedBy(source: Source, all: readonly Source[]): string[] {
  if (source.kind === 'state') return []
  const exprs: string[] = []
  expressionsIn(source.query, exprs)
  expressionsIn(source.aggregate?.filter, exprs)
  expressionsIn(source.recordId, exprs)
  return exprs.length === 0 ? [] : all.filter((o) => exprs.some((e) => readsName(e, o.id))).map((o) => o.id)
}

interface Reads {
  readonly all: readonly Source[]
  readonly deps: readonly string[]
  readonly cycle?: readonly string[]
}
const memo = new WeakMap<object, Reads>()

function readsOf(source: Source, all: readonly Source[]): Reads {
  const hit = memo.get(source)
  if (hit && hit.all === all) return hit
  const direct = namedBy(source, all)
  const byId = new Map(all.map((s) => [s.id, s]))
  // The way back to the source through what it reads, if there is one.
  const seen = new Set<string>()
  const paths = direct.map((id) => [source.id, id])
  let cycle: string[] | undefined
  for (let path = paths.shift(); path && !cycle; path = paths.shift()) {
    const id = path[path.length - 1] as string
    if (id === source.id) cycle = path
    else if (!seen.has(id)) {
      seen.add(id)
      const next = byId.get(id)
      if (next) for (const dep of namedBy(next, all)) paths.push([...path, dep])
    }
  }
  const reads: Reads = cycle ? { all, deps: [], cycle } : { all, deps: direct }
  memo.set(source, reads)
  return reads
}

/** The ids of the sources `source` reads ([] for one in a circle: {@link sourceCycle}). */
export function sourceDeps(source: Source, all: readonly Source[] | undefined): readonly string[] {
  return all ? readsOf(source, all).deps : []
}

/** The circle a source reads itself through (`['a', 'b', 'a']`), or undefined. */
export function sourceCycle(source: Source, all: readonly Source[] | undefined): readonly string[] | undefined {
  return all ? readsOf(source, all).cycle : undefined
}

const told = new Set<string>()

/** Names a circle in the console, once. */
export function warnSourceCycle(cycle: readonly string[]): void {
  const key = [...new Set(cycle)].sort().join('\n')
  if (told.has(key)) return
  told.add(key)
  console.warn(`[surface] sources read each other in a circle (${cycle.join(' → ')}): none of them can be asked first, so none is. Take one of the reads out.`)
}
