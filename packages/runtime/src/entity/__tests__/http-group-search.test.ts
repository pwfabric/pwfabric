/**
 * The platform connector sends `search` and a grouped aggregate, and reads
 * the groups back.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpEntityConnector } from '../http-connector.js'
import type { EntityTypeId } from '../types.js'

const urls: string[] = []
function stub(body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(String(url))
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    })
  )
}
afterEach(() => {
  urls.length = 0
  vi.unstubAllGlobals()
})

describe('HttpEntityConnector', () => {
  it('sends search with a list read', async () => {
    stub({ data: [], meta: { total: 0 } })
    await new HttpEntityConnector('c', { baseUrl: 'http://h/records' }).query('Post' as EntityTypeId, { search: ' ofis ' })
    expect(new URL(urls[0]!).searchParams.get('search')).toBe('ofis')
  })

  it('asks /aggregate with groupBy and reads the groups', async () => {
    stub({ data: { fn: 'count', value: 3, count: 3, groupBy: 'postId', groups: [{ key: 'p1', value: 2, count: 2 }, { key: 'p2', value: 1, count: 1 }] } })
    const res = await new HttpEntityConnector('c', { baseUrl: 'http://h/records' }).aggregate('Like' as EntityTypeId, { fn: 'count', groupBy: 'postId' })
    const u = new URL(urls[0]!)
    expect(u.pathname).toBe('/records/Like/aggregate')
    expect(u.searchParams.get('groupBy')).toBe('postId')
    expect(res.success && res.result.groups).toEqual([{ key: 'p1', value: 2, count: 2 }, { key: 'p2', value: 1, count: 1 }])
  })

  it('refuses malformed groups', async () => {
    stub({ data: { fn: 'count', value: 1, count: 1, groups: [{ key: 1 }] } })
    const res = await new HttpEntityConnector('c', { baseUrl: 'http://h/records' }).aggregate('Like' as EntityTypeId, { fn: 'count', groupBy: 'x' })
    expect(res.success).toBe(false)
  })
})
