/**
 * expandRows — resolve lookup ids to fields of the records they point at.
 *
 * A list API often answers a lookup with its id only (`CategoryRefId: "3"`,
 * a person column's `AuthorRefId`), and a page that shows the category's
 * title then needs a second source and a join prop on every block. An
 * `expand` entry states the join once, on the query:
 *
 *   { field: "CategoryRefId", entity: "NewsCategory", map: { "Title": "Category" } }
 *
 * Each row gets `Category` = the `Title` of the `NewsCategory` record whose
 * `id` is the row's `CategoryRefId`. A person field is the same join,
 * against the collection the API keeps its people in (for a list-style API
 * that is a user collection, fields `Title` and `EMail`).
 *
 * The value may be one id, a list of ids, or a list of objects carrying the
 * id under `idKey` (default `id`); a list maps to a list of values. A
 * missing target maps to nothing (the field is left unset), never to the id.
 *
 * Each target collection is read ONCE per call, whatever the number of rows
 * and expand entries naming it: the reader is memoised here, and the caller
 * hands in a fresh call per request so an edit to a category is seen on the
 * next read.
 *
 * @module @pwfabric/runtime/entity/expand
 */
import type { EntityExpand } from './types.js'

type Row = Record<string, unknown>

/** Reads every record of a target collection (the caller's own transport). */
export type ExpandTargetReader = (entity: string, ids: readonly string[], key: string) => Promise<readonly Row[]>

const scalarId = (v: unknown): string | undefined =>
  typeof v === 'string' ? (v === '' ? undefined : v) : typeof v === 'number' ? String(v) : undefined

function idsOf(value: unknown, idKey: string): { readonly many: boolean; readonly ids: string[] } {
  if (Array.isArray(value)) {
    const ids: string[] = []
    for (const v of value) {
      const id = v && typeof v === 'object' ? scalarId((v as Row)[idKey]) : scalarId(v)
      if (id !== undefined) ids.push(id)
    }
    return { many: true, ids }
  }
  const one = scalarId(value)
  return { many: false, ids: one === undefined ? [] : [one] }
}

/** Rows with every `expand` entry resolved; the input rows are not changed. */
export async function expandRows<T extends Row>(
  rows: readonly T[],
  expand: readonly EntityExpand[] | undefined,
  read: ExpandTargetReader
): Promise<T[]> {
  if (!expand || expand.length === 0 || rows.length === 0) return [...rows]
  const targets = new Map<string, Promise<Map<string, Row>>>()
  // The ids the rows point at, per target: a reader that can fetch records by address asks for these only.
  const idSets = new Map<string, Set<string>>()
  for (const e of expand) {
    if (!e || typeof e.field !== 'string' || typeof e.entity !== 'string') continue
    const set = idSets.get(`${e.entity}\u0000${e.key ?? 'id'}`) ?? new Set<string>()
    for (const row of rows) for (const id of idsOf(row[e.field], e.idKey ?? 'id').ids) set.add(id)
    idSets.set(`${e.entity}\u0000${e.key ?? 'id'}`, set)
  }
  const wanted = (entity: string, key: string): string[] => [...(idSets.get(`${entity}\u0000${key}`) ?? [])]
  const indexOf = (entity: string, key: string): Promise<Map<string, Row>> => {
    const cacheKey = `${entity}\u0000${key}`
    let pending = targets.get(cacheKey)
    if (!pending) {
      pending = read(entity, wanted(entity, key), key).then((list) => {
        const index = new Map<string, Row>()
        for (const r of list) {
          const id = scalarId(r[key])
          if (id !== undefined && !index.has(id)) index.set(id, r)
        }
        return index
      })
      targets.set(cacheKey, pending)
    }
    return pending
  }
  const valid = expand.filter((e) => e && typeof e.field === 'string' && typeof e.entity === 'string' && e.map && typeof e.map === 'object')
  const indexes = await Promise.all(valid.map((e) => indexOf(e.entity, e.key ?? 'id')))
  return rows.map((row) => {
    const out: Row = { ...row }
    valid.forEach((e, i) => {
      const index = indexes[i] as Map<string, Row>
      const { many, ids } = idsOf(row[e.field], e.idKey ?? 'id')
      for (const [from, to] of Object.entries(e.map)) {
        if (many) {
          out[to] = ids.map((id) => index.get(id)?.[from]).filter((v) => v !== undefined)
        } else {
          const hit = ids[0] !== undefined ? index.get(ids[0]) : undefined
          if (hit && hit[from] !== undefined) out[to] = hit[from]
        }
      }
    })
    return out as T
  })
}
