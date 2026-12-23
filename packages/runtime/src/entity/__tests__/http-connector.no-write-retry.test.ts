/**
 * A write that is not idempotent is never sent twice by the connector.
 *
 * The retry loop ignored the method: a POST (a create: an order, a payment,
 * a booking) or a PATCH that got 408, 429, 5xx, a timeout or a broken answer
 * was sent up to four times without an idempotency key, so one form press
 * stored two to four records. GET, HEAD, PUT and DELETE are retried as before.
 * A connection whose server honours an `Idempotency-Key` may opt in
 * (`retry.retryNonIdempotent`): then one key is sent with every attempt.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpEntityConnector } from '../http-connector.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Req = (...a: unknown[]) => Promise<{ success: boolean; code?: unknown }>
const call = (c: HttpEntityConnector, method: string, url: string) =>
  (c as unknown as { requestJson: Req }).requestJson(method, url, method === 'GET' || method === 'DELETE' ? undefined : { a: 1 }, (j: unknown): j is object => typeof j === 'object', 'an object')

describe('HttpEntityConnector: retries only what may be sent twice', () => {
  for (const method of ['POST', 'PATCH']) {
    for (const [what, answer] of [
      ['a 503', () => new Response('busy', { status: 503 })],
      ['a 429', () => new Response('slow', { status: 429 })],
      ['a 408', () => new Response('late', { status: 408 })],
      ['a network failure', () => { throw new TypeError('Failed to fetch') }],
    ] as const) {
      it(`${method} after ${what} is sent once and reported`, async () => {
        vi.useFakeTimers()
        const f = vi.fn(async () => answer())
        vi.stubGlobal('fetch', f)
        const c = new HttpEntityConnector('t', { baseUrl: `https://w-${method}.example.com` })
        const p = call(c, method, `https://w-${method}.example.com/orders`)
        await vi.advanceTimersByTimeAsync(120_000)
        expect((await p).success).toBe(false)
        expect(f).toHaveBeenCalledTimes(1)
      })
    }
  }
  for (const method of ['GET', 'PUT', 'DELETE']) {
    it(`${method} after a 503 is retried as before (positive control)`, async () => {
      vi.useFakeTimers()
      const f = vi.fn(async () => (f.mock.calls.length < 2 ? new Response('busy', { status: 503 }) : new Response('{}', { status: 200 })))
      vi.stubGlobal('fetch', f)
      const c = new HttpEntityConnector('t', { baseUrl: `https://r-${method}.example.com` })
      const p = call(c, method, `https://r-${method}.example.com/x`)
      await vi.advanceTimersByTimeAsync(120_000)
      expect((await p).success).toBe(true)
      expect(f).toHaveBeenCalledTimes(2)
    })
  }
  it('a connection that opts in retries a POST with one Idempotency-Key on every attempt', async () => {
    vi.useFakeTimers()
    const keys: (string | null)[] = []
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      keys.push(new Headers(init.headers).get('Idempotency-Key'))
      return keys.length < 3 ? new Response('busy', { status: 503 }) : new Response('{}', { status: 201 })
    })
    vi.stubGlobal('fetch', f)
    const c = new HttpEntityConnector('t', {
      baseUrl: 'https://idem.example.com',
      retry: { maxRetries: 3, baseDelay: 10, maxDelay: 100, retryableStatuses: [503], retryNonIdempotent: true },
    })
    const p = call(c, 'POST', 'https://idem.example.com/orders')
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await p).success).toBe(true)
    expect(keys).toHaveLength(3)
    expect(keys[0]).toMatch(/^[0-9a-f-]{16,}$/)
    expect(new Set(keys).size).toBe(1)
  })
  it('a GET carries no Idempotency-Key', async () => {
    const seen: (string | null)[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      seen.push(new Headers(init.headers).get('Idempotency-Key'))
      return new Response('{}', { status: 200 })
    }))
    const c = new HttpEntityConnector('t', { baseUrl: 'https://g.example.com', retry: { maxRetries: 1, baseDelay: 0, maxDelay: 0, retryableStatuses: [], retryNonIdempotent: true } })
    await call(c, 'GET', 'https://g.example.com/x')
    expect(seen).toEqual([null])
  })
})
