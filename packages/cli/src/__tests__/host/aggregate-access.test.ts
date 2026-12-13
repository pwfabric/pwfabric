import { afterEach, describe, expect, it } from 'vitest'
import { accessOf, parseRule } from '../../host/index.js'
import { authDeclarationOf, readAuth, readEntities } from '../../host/definitions.js'
import { RecordStore } from '../../host/records.js'
import { withSessionSources } from '../../host/session-sources.js'
import { fixture, serve, type Served } from './serve.js'

let served: Served | undefined
afterEach(async () => {
  await served?.close()
  served = undefined
})

const DEV = { id: 'dev', email: 'dev@example.com', displayName: 'Dev' }

const dataOf = async (res: Response): Promise<unknown> => ((await res.json()) as { data: unknown }).data

describe('the aggregate grant (B14)', () => {
  it('is a verb of its own', () => {
    expect(parseRule('aggregate').verbs).toEqual(['aggregate'])
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const access = accessOf(like, readAuth(root), { principal: undefined, roles: [] })
    expect(access.aggregate).toBe('all')
    expect(access.list).toBe('none')
  })

  it('answers grouped counts over every row to a stranger, and no row', async () => {
    served = await serve('l-likes')
    const grouped = await fetch(`${served.base}/records/Like/aggregate?fn=count&groupBy=postId`)
    expect(grouped.status).toBe(200)
    expect(await dataOf(grouped)).toEqual({
      fn: 'count',
      value: 3,
      count: 3,
      groupBy: 'postId',
      groups: [
        { key: 'p1', value: 2, count: 2 },
        { key: 'p2', value: 1, count: 1 },
      ],
    })
    const filtered = await fetch(
      `${served.base}/records/Like/count?filter=${encodeURIComponent(JSON.stringify({ field: 'postId', operator: 'eq', value: 'p2' }))}`
    )
    expect(await dataOf(filtered)).toEqual({ fn: 'count', value: 1, count: 1 })
    expect((await fetch(`${served.base}/records/Like`)).status).toBe(401)
    expect((await fetch(`${served.base}/records/Like/l1`)).status).toBe(401)
  })

  it('marks an aggregate source on such a model readable signed out', () => {
    const root = fixture('l-likes')
    const receipt = {
      capabilities: [
        {
          capability: 'platform/persistence',
          config: {
            dataSources: [
              { id: 'likes', kind: 'entity', entityType: 'Like', aggregate: { fn: 'count', groupBy: 'postId' } },
              { id: 'rows', kind: 'entity', entityType: 'Like' },
            ],
          },
        },
      ],
    }
    const out = withSessionSources(receipt, readEntities(root), readAuth(root)) as typeof receipt
    const sources = out.capabilities[0]!.config.dataSources as Array<Record<string, unknown>>
    expect(sources[0]!['requiresSession']).toBeUndefined()
    expect(sources[1]!['requiresSession']).toBe(true)
  })
})

describe('search (records list)', () => {
  it('keeps the records holding every word, folded', async () => {
    served = await serve('l-likes')
    const res = await fetch(`${served.base}/records/Post?search=${encodeURIComponent('office oslo')}`)
    expect(((await dataOf(res)) as Array<{ id: string }>).map((r) => r.id)).toEqual(['p1'])
    const none = await fetch(`${served.base}/records/Post?search=tokyo`)
    expect(await dataOf(none)).toEqual([])
  })
})

describe('what an aggregate-only grant may count by (aggregate.fields)', () => {
  const q = (o: Record<string, string | object>): string =>
    Object.entries(o)
      .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}`)
      .join('&')

  it('groups and filters by a listed field', async () => {
    served = await serve('l-likes')
    const res = await fetch(`${served.base}/records/Like/aggregate?${q({ fn: 'count', groupBy: 'postId', filter: { field: 'postId', operator: 'in', value: ['p1', 'p2'] } })}`)
    expect(res.status).toBe(200)
  })

  it('never by an identity field, even when the rule lists it (voter)', async () => {
    served = await serve('l-likes')
    const res = await fetch(`${served.base}/records/Like/aggregate?${q({ fn: 'count', groupBy: 'voter' })}`)
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/groupBy voter is not allowed/)
  })

  it('refuses a filter on a field it does not list, nested ones included', async () => {
    served = await serve('l-likes')
    const flat = await fetch(`${served.base}/records/Like/count?${q({ filter: { field: 'voter', operator: 'eq', value: 'a@example.com' } })}`)
    expect(flat.status).toBe(403)
    const nested = await fetch(
      `${served.base}/records/Like/aggregate?${q({ fn: 'count', groupBy: 'postId', filter: { and: [{ field: 'postId', operator: 'eq', value: 'p1' }, { or: [{ field: 'id', operator: 'eq', value: 'l1' }] }] } })}`
    )
    expect(nested.status).toBe(403)
  })

  it('refuses a search', async () => {
    served = await serve('l-likes')
    const res = await fetch(`${served.base}/records/Like/count?search=example`)
    expect(res.status).toBe(403)
  })

  it('answers only the plain total when the rule lists no fields', () => {
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const auth = authDeclarationOf({ access: { rules: [{ subject: 'public', model: 'Like', rule: 'aggregate' }] } })
    const store = new RecordStore(root, DEV)
    const target = { entity: like, auth, caller: { principal: undefined } }
    expect(store.aggregate(target, new URLSearchParams(), true).data.value).toBe(3)
    expect(() => store.aggregate(target, new URLSearchParams({ fn: 'count', groupBy: 'postId' }), false)).toThrow(/groupBy postId is not allowed/)
  })

  it('leaves out a group smaller than minGroup, and a filtered total', () => {
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const auth = authDeclarationOf({
      access: { rules: [{ subject: 'public', model: 'Like', rule: 'aggregate', aggregate: { fields: ['postId'], minGroup: 2 } }] },
    })
    const store = new RecordStore(root, DEV)
    const target = { entity: like, auth, caller: { principal: undefined } }
    const grouped = store.aggregate(target, new URLSearchParams({ fn: 'count', groupBy: 'postId' }), false).data
    expect(grouped.groups).toEqual([{ key: 'p1', value: 2, count: 2 }])
    // The total no longer counts the left-out group (3 - 2 would give p2 away).
    expect(grouped).toMatchObject({ value: 2, count: 2 })
    // Every filter is refused for a caller held to minGroup > 1 (two answers could be subtracted).
    const ask = (filter: unknown, extra: Record<string, string> = {}): unknown =>
      store.aggregate(target, new URLSearchParams({ ...extra, filter: JSON.stringify(filter) }), true)
    const refused = /filters are not allowed here/
    expect(() => ask({ field: 'postId', operator: 'eq', value: 'p2' })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'eq', value: 'p1' }, { fn: 'count', groupBy: 'postId' })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'neq', value: 'p2' })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'in', value: ['p1', 'p2'] })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'gte', value: 'p1' })).toThrow(refused)
    expect(() => ask({ or: [{ field: 'postId', operator: 'eq', value: 'p1' }, { field: 'postId', operator: 'eq', value: 'p2' }] })).toThrow(refused)
    expect(() => ask({ not: { field: 'postId', operator: 'eq', value: 'p2' } })).toThrow(refused)
    expect(() => ask({ and: [{ field: 'postId', operator: 'eq', value: 'p1' }] })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'eq', value: 'p1', or: [{ field: 'postId', operator: 'eq', value: 'p2' }] })).toThrow(refused)
    expect(() => ask({ field: 'postId', operator: 'eq', value: ['p1', 'p2'] })).toThrow(refused)
  })

  it('withholds the plain total when a listed field has a group smaller than minGroup, so total minus groups gives nobody away', () => {
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const auth = authDeclarationOf({
      access: { rules: [{ subject: 'public', model: 'Like', rule: 'aggregate', aggregate: { fields: ['postId'], minGroup: 2 } }] },
    })
    const store = new RecordStore(root, DEV)
    const target = { entity: like, auth, caller: { principal: undefined } }
    // p2 has one like: the grouped answer leaves it out and totals what it shows (2) ...
    expect(store.aggregate(target, new URLSearchParams({ fn: 'count', groupBy: 'postId' }), false).data).toMatchObject({ value: 2, count: 2 })
    // ... so the ungrouped total (3) is withheld: 3 - 2 would be p2's one like.
    for (const plain of [true, false]) {
      const total = store.aggregate(target, new URLSearchParams(plain ? {} : { fn: 'count' }), plain).data
      expect(total).toMatchObject({ value: null, count: 0 })
    }
  })

  it('withholds a sum or an average the same way, and answers a total no group of which is small', () => {
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const rule = (minGroup: number, fields: string[]) =>
      authDeclarationOf({ access: { rules: [{ subject: 'public', model: 'Like', rule: 'aggregate', aggregate: { fields, minGroup } }] } })
    const store = new RecordStore(root, DEV)
    const at = (auth: ReturnType<typeof rule>) => ({ entity: like, auth, caller: { principal: undefined } })
    const withField = readEntities(root).find((e) => e.typeId === 'Like')!.fields.find((f) => f.type === 'number')?.name
    if (withField) {
      const secret = at(rule(2, ['postId', withField]))
      expect(store.aggregate(secret, new URLSearchParams({ fn: 'sum', field: withField }), false).data.value).toBeNull()
      expect(store.aggregate(secret, new URLSearchParams({ fn: 'avg', field: withField }), false).data.value).toBeNull()
    }
    // A rule that lists no field to group by has no group to give away: the total (3 rows >= 2) is answered.
    expect(store.aggregate(at(rule(2, [])), new URLSearchParams(), true).data).toMatchObject({ value: 3, count: 3 })
    // Fewer rows than minGroup: nothing is answered.
    expect(store.aggregate(at(rule(4, [])), new URLSearchParams(), true).data).toMatchObject({ value: null, count: 0 })
  })

  it('leaves a caller who may list every row every query', () => {
    const root = fixture('l-likes')
    const like = readEntities(root).find((e) => e.typeId === 'Like')!
    const auth = authDeclarationOf({
      access: {
        roles: ['staff'],
        rules: [
          { subject: 'public', model: 'Like', rule: 'aggregate', aggregate: { fields: ['postId'] } },
          { subject: 'staff', model: 'Like', rule: 'read' },
        ],
      },
    })
    const store = new RecordStore(root, DEV)
    const target = { entity: like, auth, caller: { principal: DEV } }
    const byVoter = store.aggregate(target, new URLSearchParams({ fn: 'count', groupBy: 'voter', search: 'example' }), false).data
    expect(byVoter.groups).toEqual([
      { key: 'a@example.com', value: 2, count: 2 },
      { key: 'b@example.com', value: 1, count: 1 },
    ])
  })

})
