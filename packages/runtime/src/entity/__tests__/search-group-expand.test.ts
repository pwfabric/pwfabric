/**
 * free-text search, grouped aggregates and lookup expansion in memory.
 *
 * @module @pwfabric/runtime/entity/__tests__/search-group-expand
 */
import { describe, it, expect, vi } from 'vitest'

import { aggregateEntities, applyEntityQuery, matchesSearch, searchWordsOf } from '../apply-query.js'
import { expandRows } from '../expand.js'

const ROWS = [
  { id: 'a', Title: 'New office opened', Body: 'Zürich' },
  { id: 'b', Title: 'Canteen menu', Body: 'Oslo', Tags: ['office'] },
  { id: 'c', Title: 'Other', Body: 'Lima' },
]

describe('search', () => {
  it('keeps rows holding every word, folded', () => {
    expect(applyEntityQuery(ROWS, { search: 'office zurich' }).items.map((r) => r.id)).toEqual(['a'])
    expect(applyEntityQuery(ROWS, { search: 'OFFICE' }).items.map((r) => r.id)).toEqual(['a', 'b'])
  })
  it('an empty search is no constraint', () => {
    expect(applyEntityQuery(ROWS, { search: '  ' }).items).toHaveLength(3)
    expect(searchWordsOf(undefined)).toEqual([])
  })
  it('does not search the id', () => {
    expect(matchesSearch({ id: 'needle', Title: 'x' }, ['needle'])).toBe(false)
  })
})

describe('grouped aggregate', () => {
  const likes = [
    { ItemId: '1', n: 1 },
    { ItemId: '2', n: 3 },
    { ItemId: '1', n: 2 },
    { ItemId: 3, n: 'x' },
  ]
  it('answers one group per value in first-seen order, beside the overall number', () => {
    const r = aggregateEntities(likes, { fn: 'count', groupBy: 'ItemId' })
    expect(r.value).toBe(4)
    expect(r.groupBy).toBe('ItemId')
    expect(r.groups).toEqual([
      { key: '1', value: 2, count: 2 },
      { key: '2', value: 1, count: 1 },
      { key: '3', value: 1, count: 1 },
    ])
  })
  it('sums per group, null where nothing is numeric', () => {
    const r = aggregateEntities(likes, { fn: 'sum', field: 'n', groupBy: 'ItemId' })
    expect(r.groups).toEqual([
      { key: '1', value: 3, count: 2 },
      { key: '2', value: 3, count: 1 },
      { key: '3', value: null, count: 1 },
    ])
  })
  it('has no groups without groupBy', () => {
    expect(aggregateEntities(likes, { fn: 'count' }).groups).toBeUndefined()
  })
})

describe('expandRows', () => {
  it('maps lookups, reads each target once, leaves unknown ids unset', async () => {
    const read = vi.fn(async (entity: string) =>
      entity === 'Cat' ? [{ id: '1', Title: 'One' }, { id: 2, Title: 'Two' }] : []
    )
    const out = await expandRows(
      [{ id: 'r1', CatId: '1' }, { id: 'r2', CatId: 2 }, { id: 'r3', CatId: '9' }, { id: 'r4', CatId: ['1', { id: 2 }] }],
      [{ field: 'CatId', entity: 'Cat', map: { Title: 'Cat' } }],
      read
    )
    expect(out.map((r) => r['Cat'])).toEqual(['One', 'Two', undefined, ['One', 'Two']])
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('reads the id of an object under the entry\'s idKey', async () => {
    const read = vi.fn(async () => [{ id: '1', Title: 'One' }, { id: '2', Title: 'Two' }])
    const rows = [{ id: 'r', Tags: [{ refId: 1 }, { refId: 2 }] }]
    const out = await expandRows(rows, [{ field: 'Tags', entity: 'Tag', map: { Title: 'TagTitles' }, idKey: 'refId' }], read)
    expect(out[0]!['TagTitles']).toEqual(['One', 'Two'])
    // without the key the objects name no id: nothing resolves, and the id is never shown in its place
    const none = await expandRows(rows, [{ field: 'Tags', entity: 'Tag', map: { Title: 'TagTitles' } }], read)
    expect(none[0]!['TagTitles']).toEqual([])
  })
  it('does nothing without expand', async () => {
    const read = vi.fn(async () => [])
    expect(await expandRows([{ id: 1 }], undefined, read)).toEqual([{ id: 1 }])
    expect(read).not.toHaveBeenCalled()
  })
})
