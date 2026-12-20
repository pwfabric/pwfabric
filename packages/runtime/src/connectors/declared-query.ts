/**
 * planDeclaredQuery — the part of an engine query a declaration lets the
 * foreign API apply, written in that API's own words.
 *
 * A declared engine used to fetch the WHOLE collection and filter, sort and
 * page it in the browser: one page of a large list was all there was, and a
 * search over it searched that page. A declaration's `query` names, from a
 * closed set, how the API takes a filter (`odata`, `params`), a sort
 * (`space`, `colon`, `minus`), a limit, an offset and a search; this turns an
 * `EntityQuery` into those parameters.
 *
 * ONLY A RELAXATION IS EVER SENT. A filter node the API cannot take (an
 * operator it does not list, a value it cannot write) is left out of the
 * AND it sits in, and an OR with a branch left wholly out is left out
 * whole — so the API returns a SUPERSET of the rows, and the caller applies
 * the full filter again in the browser. A filter or a search that went there
 * COMPLETE is the API's alone (`filterMapped`, `searchMapped`): its fields
 * need not be in the rows (`from` in a list of rates is a parameter, not a
 * column). Pagination is put to the API only
 * when everything before it (filter, search, sort) went there complete:
 * paging a list the browser still has to filter would drop rows.
 *
 * @module @pwfabric/runtime/connectors/declared-query
 */
import type { EngineDeclaration } from '@pwfabric/contracts'

import { normalizeEntitySort, paginationOf } from '../entity/apply-query.js'
import type { EntityFilter, EntityQuery } from '../entity/types.js'

type QueryDeclaration = NonNullable<EngineDeclaration['query']>
type Operator = EntityFilter['operator']

export interface DeclaredQueryPlan {
  /** Parameters to add to the read, beside the declaration's fixed `params`. */
  readonly params: Readonly<Record<string, string>>
  /** Whether anything of the query was put to the API (its `headers` go with it). */
  readonly mapped: boolean
  /** The API applies offset and limit: the browser must not page again. */
  readonly pagedByServer: boolean
  /** The whole filter went to the API: the browser must not filter again. */
  readonly filterMapped: boolean
  /** The API applied the search: the browser must not search again. */
  readonly searchMapped: boolean
  /** Rows enough to answer the query, when known (next links stop there). */
  readonly wanted?: number
  /** The fields the API was asked to filter or sort on, as the query names them (not the API's spelling). */
  readonly fieldsUsed: readonly string[]
  /**
   * What the API was NOT asked to do, so the browser does it: an operator the
   * declaration lacks, a value with no literal, a search or a sort nobody
   * mapped, an `in` list over `maxIn`. Empty when the whole query went to
   * the API. The connector turns a non-empty list into a development warning.
   */
  readonly clientSide: readonly string[]
  /** A filter no row can satisfy (an `in` of nothing): there is nothing to read. */
  readonly matchesNothing: boolean
  /** The record asked for by its address (`recordKey eq v`): read that one record. */
  readonly recordId?: string
}

const DEFAULT_OPERATORS: Readonly<Record<'odata' | 'params', readonly Operator[]>> = {
  odata: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'startsWith'],
  params: ['eq'],
}

const ODATA_OPS: Partial<Record<Operator, string>> = { eq: 'eq', neq: 'ne', gt: 'gt', gte: 'ge', lt: 'lt', lte: 'le' }

const NONE: DeclaredQueryPlan = {
  params: {},
  mapped: false,
  pagedByServer: false,
  filterMapped: false,
  searchMapped: false,
  fieldsUsed: [],
  clientSide: [],
  matchesNothing: false,
}

/** An `in` list longer than this is not sent (a very long OR chain is slow or refused); the browser applies it. */
const DEFAULT_MAX_IN = 50

interface OdataOptions {
  readonly booleans: 'literal' | 'numeric'
  readonly maxIn: number
  readonly numeric: readonly string[]
}

/** A number-looking string becomes a number for a field listed in `numeric` (exact name, or `*Suffix`). */
function numericValue(field: string, value: unknown, numeric: readonly string[]): unknown {
  if (!numeric.some((n) => (n.startsWith('*') ? field.endsWith(n.slice(1)) : field === n))) return value
  if (Array.isArray(value)) return value.map((v) => numericValue(field, v, numeric))
  if (typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) return Number(value)
  return value
}

/** An OData literal, or undefined for a value OData has no literal for. */
function odataLiteral(value: unknown, booleans: 'literal' | 'numeric' = 'literal'): string | undefined {
  if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'boolean') return booleans === 'numeric' ? (value ? '1' : '0') : value ? 'true' : 'false'
  if (value === null) return 'null'
  return undefined
}

interface Translated {
  /** The expression, or undefined for "no constraint sent". */
  readonly expr?: string
  /** Whether the expression says all the node said. */
  readonly complete: boolean
}

interface Trace {
  readonly fields: Set<string>
  readonly notes: string[]
}

function odataNode(node: EntityFilter, field: (f: string) => string, allowed: ReadonlySet<Operator>, opts: OdataOptions, trace: Trace): Translated {
  const parts: string[] = []
  let complete = true
  const hasLeaf = typeof node.field === 'string' && node.field !== '' && node.operator !== undefined && node.value !== undefined
  if (hasLeaf) {
    const leaf = allowed.has(node.operator) ? odataLeaf(field(node.field), node.operator, numericValue(node.field, node.value, opts.numeric), opts) : undefined
    if (leaf) {
      parts.push(leaf)
      trace.fields.add(node.field as string)
    } else {
      complete = false
      trace.notes.push(
        allowed.has(node.operator)
          ? `${node.field} ${node.operator}: the value has no literal or the list is over ${opts.maxIn}`
          : `${node.field} ${node.operator}: the declaration does not list that operator`
      )
    }
  }
  for (const child of node.and ?? []) {
    const t = odataNode(child, field, allowed, opts, trace)
    if (t.expr) parts.push(t.expr)
    if (!t.complete) complete = false
  }
  if (node.or && node.or.length > 0) {
    const branches = node.or.map((b) => odataNode(b, field, allowed, opts, trace))
    if (branches.every((b) => b.expr)) {
      parts.push(branches.length === 1 ? (branches[0]?.expr as string) : `(${branches.map((b) => b.expr).join(' or ')})`)
      if (branches.some((b) => !b.complete)) complete = false
    } else {
      complete = false
    }
  }
  if (parts.length === 0) return { complete }
  return { expr: parts.length === 1 ? (parts[0] as string) : parts.map((p) => (p.startsWith('(') ? p : `(${p})`)).join(' and '), complete }
}

function odataLeaf(f: string, op: Operator, value: unknown, opts: OdataOptions): string | undefined {
  const simple = ODATA_OPS[op]
  if (simple) {
    const lit = odataLiteral(value, opts.booleans)
    return lit === undefined ? undefined : `${f} ${simple} ${lit}`
  }
  if (op === 'in') {
    const list = Array.isArray(value) ? value : [value]
    if (list.length > opts.maxIn) return undefined
    const lits = list.map((v) => odataLiteral(v, opts.booleans))
    if (lits.length === 0 || lits.some((l) => l === undefined)) return undefined
    return lits.length === 1 ? `${f} eq ${lits[0]}` : `(${lits.map((l) => `${f} eq ${l}`).join(' or ')})`
  }
  if (op === 'contains' || op === 'startsWith') {
    if (typeof value !== 'string') return undefined
    return `${op === 'contains' ? 'contains' : 'startswith'}(${f},${odataLiteral(value)})`
  }
  return undefined
}

/** `params`: each `eq` leaf of the top-level AND, as `<field>=<value>`. */
function paramsFilter(
  node: EntityFilter,
  field: (f: string) => string,
  allowed: ReadonlySet<Operator>
): { readonly params: Record<string, string>; readonly complete: boolean } {
  const params: Record<string, string> = {}
  let complete = !(node.or && node.or.length > 0)
  const leaves = [node, ...(node.and ?? [])]
  leaves.forEach((leaf, i) => {
    if (i > 0 && ((leaf.and && leaf.and.length > 0) || (leaf.or && leaf.or.length > 0))) complete = false
    const hasLeaf = typeof leaf.field === 'string' && leaf.field !== '' && leaf.operator !== undefined && leaf.value !== undefined
    if (!hasLeaf) return
    const v = leaf.value
    if (leaf.operator === 'eq' && allowed.has('eq') && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && (params[field(leaf.field)] ?? String(v)) === String(v)) {
      params[field(leaf.field)] = String(v)
    } else {
      complete = false
    }
  })
  return { params, complete }
}

/**
 * A filter no row can satisfy: an `in` of nothing, at the top or in an AND, or
 * an OR whose every branch is such. Reading the collection for it would pull
 * every row only to throw them all away.
 */
export function filterMatchesNothing(node: EntityFilter | undefined): boolean {
  if (!node) return false
  if (node.operator === 'in' && Array.isArray(node.value) && node.value.length === 0 && typeof node.field === 'string' && node.field !== '') return true
  if (node.and?.some(filterMatchesNothing)) return true
  return Boolean(node.or && node.or.length > 0 && node.or.every(filterMatchesNothing))
}

/** The value of a top-level (or AND-ed) `<key> eq <scalar>` leaf. */
function recordIdOf(node: EntityFilter | undefined, key: string): string | undefined {
  if (!node) return undefined
  if (node.field === key && node.operator === 'eq' && (typeof node.value === 'string' || typeof node.value === 'number') && String(node.value) !== '') return String(node.value)
  for (const c of node.and ?? []) {
    const v = recordIdOf(c, key)
    if (v !== undefined) return v
  }
  return undefined
}

export function planDeclaredQuery(declaration: QueryDeclaration | undefined, query: EntityQuery | undefined): DeclaredQueryPlan {
  if (!declaration || !query) return NONE
  const fieldOf = (f: string): string => declaration.fieldMap?.[f] ?? (declaration.field ? declaration.field.replace(/\{field\}/g, f) : f)
  const params: Record<string, string> = {}
  const trace: Trace = { fields: new Set<string>(), notes: [] }
  const matchesNothing = filterMatchesNothing(query.filter)
  const recordId = declaration.recordKey ? recordIdOf(query.filter, declaration.recordKey) : undefined

  // filter
  let filterComplete = true
  if (query.filter) {
    const fd = declaration.filter
    if (!fd) {
      filterComplete = false
      trace.notes.push('filter: the declaration maps no filter')
    } else {
      const allowed = new Set<Operator>(fd.operators ?? DEFAULT_OPERATORS[fd.dialect])
      if (fd.dialect === 'odata') {
        const t = odataNode(query.filter, fieldOf, allowed, { booleans: fd.booleans ?? 'literal', maxIn: fd.maxIn ?? DEFAULT_MAX_IN, numeric: fd.numeric ?? [] }, trace)
        if (t.expr) params[fd.param ?? '$filter'] = t.expr
        filterComplete = t.complete
      } else {
        const t = paramsFilter(query.filter, fieldOf, allowed)
        Object.assign(params, t.params)
        for (const k of Object.keys(t.params)) trace.fields.add(k)
        filterComplete = t.complete
        if (!t.complete) trace.notes.push('filter: the params dialect takes only equality leaves of the top-level AND')
      }
    }
  }

  // search
  const search = typeof query.search === 'string' ? query.search.trim() : ''
  let searchMapped = false
  if (search) {
    if (declaration.search) {
      params[declaration.search] = search
      searchMapped = true
    }
  }
  const searchComplete = !search || searchMapped
  if (!searchComplete) trace.notes.push('search: the declaration maps no search')

  // sort
  const sort = normalizeEntitySort(query.sort)
  let sortComplete = sort.length === 0
  if (sort.length > 0 && !declaration.sort) trace.notes.push('sort: the declaration maps no sort')
  if (sort.length > 0 && declaration.sort) {
    for (const s of sort) trace.fields.add(s.field)
    const { param, style } = declaration.sort
    params[param] = sort
      .map((s) =>
        style === 'space'
          ? `${fieldOf(s.field)} ${s.direction}`
          : style === 'colon'
            ? `${fieldOf(s.field)}:${s.direction}`
            : `${s.direction === 'desc' ? '-' : ''}${fieldOf(s.field)}`
      )
      .join(',')
    sortComplete = true
  }

  // select — only the columns the page reads (a list view must not carry every rich-text body)
  if (declaration.select && Array.isArray(query.select) && query.select.length > 0) {
    params[declaration.select.param] = declaration.select.value.replace(/\{fields\}/g, query.select.join(','))
  }

  // pagination — only after a complete filter, search and sort
  const cut = paginationOf(query.pagination)
  let pagedByServer = false
  let wanted: number | undefined
  if (cut?.limit !== undefined && filterComplete && searchComplete && sortComplete) {
    if (declaration.limit && declaration.offset) {
      params[declaration.limit] = String(cut.limit)
      if (cut.offset > 0) params[declaration.offset] = String(cut.offset)
      pagedByServer = true
    } else {
      wanted = cut.offset + cut.limit
      if (declaration.limit) params[declaration.limit] = String(wanted)
    }
  }

  if (cut?.limit !== undefined && !(filterComplete && searchComplete && sortComplete)) {
    trace.notes.push('pagination: paged in the browser because the filter, search or sort is not wholly sent')
  }

  return {
    params,
    mapped: Object.keys(params).length > 0,
    pagedByServer,
    filterMapped: query.filter !== undefined && filterComplete,
    searchMapped,
    ...(wanted !== undefined ? { wanted } : {}),
    fieldsUsed: [...trace.fields],
    clientSide: trace.notes,
    matchesNothing,
    ...(recordId !== undefined ? { recordId } : {}),
  }
}
