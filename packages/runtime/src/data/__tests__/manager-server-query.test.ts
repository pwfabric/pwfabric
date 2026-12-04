/**
 * A `serverQuery` source (data-protocol §3.1): the app's own records are
 * read a page at a time, the server applying filter, sort and paging. The
 * query used to be applied in the browser to the host's newest 100 rows, so a
 * habit tracker silently lost its older months.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataService } from '../manager.js'
import type { DataSourceDefinition } from '../types.js'
import { applyEntityQuery, paginationOf } from '../../entity/apply-query.js'

describe('serverQuery sources', () => {
  const originalFetch = globalThis.fetch
  let service: DataService
  const fetchMock = (): ReturnType<typeof vi.fn> => globalThis.fetch as ReturnType<typeof vi.fn>

  beforeEach(() => {
    globalThis.fetch = vi.fn()
    service = new DataService()
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('sends filter, sort, offset and limit, and binds the page as answered', async () => {
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'z', day: '2026-01-02' }, { id: 'y', day: '2026-01-01' }], meta: { total: 412, offset: 100, limit: 50 } }),
    })
    service.registerSource({
      id: 'logs',
      kind: 'rest',
      endpoint: 'http://h/_host/records/Log',
      returns: 'data',
      serverQuery: true,
      query: {
        filter: { field: 'habit', operator: 'eq', value: 'water' },
        sort: [{ field: 'day', direction: 'desc' }],
        pagination: { offset: 0, limit: 50, page: 3 },
      },
    } as DataSourceDefinition)

    const result = await service.fetchData('logs')
    if (!result.success) throw new Error(result.error.message)
    // Bound as answered — the browser does not filter (the rows lack `habit`) nor re-cut.
    expect(result.data).toEqual([{ id: 'z', day: '2026-01-02' }, { id: 'y', day: '2026-01-01' }])
    expect(result.metadata.page).toEqual({ total: 412, hasMore: true })
    const url = new URL(String(fetchMock().mock.calls[0]?.[0]))
    expect(url.searchParams.get('filter')).toBe(JSON.stringify({ field: 'habit', operator: 'eq', value: 'water' }))
    expect(url.searchParams.get('sort')).toBe('day:desc')
    expect(url.searchParams.get('offset')).toBe('100')
    expect(url.searchParams.get('limit')).toBe('50')
  })

  it('a default page the server cut is "more"; the last page is not', async () => {
    fetchMock().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: Array.from({ length: 100 }, (_, i) => ({ id: String(i) })), meta: { total: 230, limit: 100, offset: 0, truncated: true } }),
    })
    service.registerSource({ id: 'all', kind: 'rest', endpoint: 'http://h/r/Log', returns: 'data', serverQuery: true } as DataSourceDefinition)
    const first = await service.fetchData('all')
    if (!first.success) throw new Error('expected success')
    expect(first.metadata.page).toEqual({ total: 230, hasMore: true })
    expect(String(fetchMock().mock.calls[0]?.[0])).toBe('http://h/r/Log')

    fetchMock().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: [{ id: 'a' }], meta: { total: 1 } }) })
    const last = await service.fetchData('all')
    if (!last.success) throw new Error('expected success')
    expect(last.metadata.page).toEqual({ total: 1, hasMore: false })
  })

  it('a rest source without serverQuery still never sends its query, and reports the filtered total', async () => {
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ s: 'open' }, { s: 'done' }, { s: 'open' }],
    })
    service.registerSource({
      id: 'x',
      kind: 'rest',
      endpoint: 'https://api.example/items',
      query: { filter: { field: 's', operator: 'eq', value: 'open' }, pagination: { offset: 0, limit: 1 } },
    } as DataSourceDefinition)
    const result = await service.fetchData('x')
    if (!result.success) throw new Error('expected success')
    expect(result.data).toEqual([{ s: 'open' }])
    expect(result.metadata.page).toEqual({ total: 2, hasMore: true })
    expect(String(fetchMock().mock.calls[0]?.[0])).toBe('https://api.example/items')
  })
})

describe('pagination.page', () => {
  it('stands for (page - 1) × limit; below 1 is 1; numerals count', () => {
    expect(paginationOf({ limit: 20, page: 3 })).toEqual({ offset: 40, limit: 20 })
    expect(paginationOf({ limit: '20', page: '0', offset: 99 })).toEqual({ offset: 0, limit: 20 })
    expect(paginationOf({ offset: 5 })).toEqual({ offset: 5 })
    expect(paginationOf(undefined)).toBeUndefined()
    const rows = Array.from({ length: 7 }, (_, i) => ({ i }))
    const r = applyEntityQuery(rows, { pagination: { offset: 0, limit: 3, page: 3 } })
    expect(r.items).toEqual([{ i: 6 }])
    expect(r.hasMore).toBe(false)
  })
})
