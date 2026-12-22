/**
 * ONE RECORD BY ID (`recordId`, data-protocol §2.2).
 *
 * A source with `recordId` reads one record of its collection: a `rest`
 * source asks `GET <endpoint>/<id>` (the own-records rewrite writes one for an
 * `entity` source, at `<base>/records/<T>`), an `entity` source served by a
 * facade asks for the row whose `id` is that value. It binds the record
 * OBJECT, not a list of one.
 *
 * `recordId` is resolved like a query value (`{{state.id}}`, `{{me.id}}`, a
 * value of another source). It asks for NOTHING — the source is idle: not
 * fetched, neither "not found" nor in error — when it resolves to no text
 * (`''`, `null`, absent, unevaluable, a list or an object), or to `.` or `..`,
 * which as a path segment would climb out of the collection. Any other value
 * is sent as text, percent-encoded once by the data service, so `../x` or
 * `a/b?c` names one record and never another address.
 *
 * @module @pwfabric/runtime/render/record-id
 */
import type { SurfaceDataSourceDefinition } from './data-binding-types.js'
import { resolveQueryState } from './query-state.js'

/** Whether `source` reads one record by id. */
export function readsOneRecord(source: Pick<SurfaceDataSourceDefinition, 'kind' | 'recordId'>): boolean {
  return source.recordId !== undefined && (source.kind === 'rest' || source.kind === 'entity')
}

/**
 * The id a one-record source asks for, as text; `null` when it asks for none
 * (idle); `undefined` when the source does not read one record.
 */
export function recordIdOf(
  source: Pick<SurfaceDataSourceDefinition, 'kind' | 'recordId'>,
  state: Readonly<Record<string, unknown>>,
  me?: unknown,
  scope?: Readonly<Record<string, unknown>>
): string | null | undefined {
  if (!readsOneRecord(source)) return undefined
  const value: unknown = resolveQueryState(source.recordId, state, me, scope)
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (text === '' || text === '.' || text === '..' || text.includes('{{')) return null
  return text
}

/** The query a facade is asked for one record with. */
export function oneRecordQuery(id: string): { filter: { field: 'id'; operator: 'eq'; value: string }; pagination: { limit: 1 } } {
  return { filter: { field: 'id', operator: 'eq', value: id }, pagination: { limit: 1 } }
}
