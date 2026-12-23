/**
 * A record id is ONE path segment of the connector's address: encoded once,
 * never empty, `.` or `..`. Written as it came, an id from data (`../admin`,
 * `a/b`) changed which address a read, an update or a delete went to.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpEntityConnector, idSegment } from '../http-connector.js'

afterEach(() => vi.unstubAllGlobals())

describe('HttpEntityConnector record ids', () => {
  it('idSegment encodes once and refuses what is no id', () => {
    expect(idSegment('a/b?c')).toBe('a%2Fb%3Fc')
    expect(idSegment(7)).toBe('7')
    for (const bad of ['', '  ', '.', '..', undefined, null]) expect(idSegment(bad), String(bad)).toBeNull()
  })
  it('update and delete send to the encoded id, and refuse "..", without a request', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(u); return new Response('{}', { status: 200 }) }))
    const c = new HttpEntityConnector('t', { baseUrl: 'https://api.example.com', retry: { maxRetries: 0, baseDelay: 0, maxDelay: 0, retryableStatuses: [] } })
    await c.update('Order' as never, '../admin' as never, { a: 1 })
    await c.delete('Order' as never, 'a/b' as never)
    expect(urls.every((u) => !u.includes('/../') && !u.endsWith('/a/b'))).toBe(true)
    expect(urls.some((u) => u.endsWith('/..%2Fadmin'))).toBe(true)
    urls.length = 0
    const r = await c.delete('Order' as never, '..' as never)
    expect(r.success).toBe(false)
    expect(urls).toEqual([])
  })
})
