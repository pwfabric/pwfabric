import { afterEach, describe, expect, it, vi } from 'vitest'
import { HttpEntityConnector, retryAfterMs } from '../http-connector.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('retryAfterMs', () => {
  it('reads seconds and dates, caps them, and ignores junk', () => {
    expect(retryAfterMs('3')).toBe(3000)
    expect(retryAfterMs('9999')).toBe(30_000)
    expect(retryAfterMs(null)).toBe(0)
    expect(retryAfterMs('soon')).toBe(0)
    expect(retryAfterMs(new Date(5000).toUTCString(), 2000)).toBe(3000)
  })
})

describe('HttpEntityConnector 429', () => {
  it('waits at least the Retry-After, retries, and gives up after 3 retries', async () => {
    vi.useFakeTimers()
    const calls: number[] = []
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls.push(Date.now())
      if (calls.length < 3) return new Response('', { status: 429, headers: { 'Retry-After': '5' } })
      return new Response(JSON.stringify({ items: [] }), { status: 200 })
    }))
    const c = new HttpEntityConnector('t', { baseUrl: 'https://throttle-a.example.com' })
    const p = (c as unknown as { requestJson: (...a: unknown[]) => Promise<{ success: boolean }> }).requestJson('GET', 'https://throttle-a.example.com/x', undefined, (j: unknown): j is object => typeof j === 'object', 'an object')
    await vi.advanceTimersByTimeAsync(20_000)
    expect((await p).success).toBe(true)
    expect(calls).toHaveLength(3)
    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(5000)
  })

  it('stops after 3 retries and reports the status', async () => {
    vi.useFakeTimers()
    const f = vi.fn(async () => new Response('slow down', { status: 429 }))
    vi.stubGlobal('fetch', f)
    const c = new HttpEntityConnector('t', { baseUrl: 'https://throttle-b.example.com' })
    const p = (c as unknown as { requestJson: (...a: unknown[]) => Promise<{ success: boolean; code?: unknown }> }).requestJson('GET', 'https://throttle-b.example.com/x', undefined, (j: unknown): j is object => typeof j === 'object', 'an object')
    await vi.advanceTimersByTimeAsync(60_000)
    const r = await p
    expect(r.success).toBe(false)
    expect(r.code).toBe(429)
    expect(f).toHaveBeenCalledTimes(4)
  })
})
