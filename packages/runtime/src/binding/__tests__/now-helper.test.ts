/**
 * `now()`: the visitor's local date and time, `YYYY-MM-DDTHH:mm`. `today()`
 * gave the date only, so a page could not hide the times of today that have
 * passed (a booking's free slots) or compare with a stored date-time.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import { DEFAULT_BINDING_HELPERS as H, evaluateExpression } from '../expression.js'

afterEach(() => vi.useRealTimers())
const evalIn = (expr: string, state: Record<string, unknown> = {}): unknown => {
  const r = evaluateExpression(expr, { data: {}, state, params: {}, helpers: H })
  if (!r.success) throw new Error(r.error)
  return r.value
}

describe('now()', () => {
  it('is the local date and minute, in the form a datetime-local field stores', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 22, 9, 5, 42))
    expect(evalIn('now()')).toBe('2026-12-22T09:05')
    expect(evalIn('today()')).toBe('2026-12-22')
  })
  it('shifts by whole minutes, across a day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 22, 23, 50))
    expect(evalIn('now(15)')).toBe('2026-12-23T00:05')
    expect(evalIn('now(-60)')).toBe('2026-12-22T22:50')
    expect(evalIn('now("x")')).toBe('2026-12-22T23:50')
  })
  it('compares as text with a slot of today: past times drop out', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 22, 13, 0))
    const slots = ['2026-12-22T09:00', '2026-12-22T13:00', '2026-12-22T15:30']
    expect(evalIn("filter(slots, 'start', 'gte', now())", { slots: slots.map((start) => ({ start })) })).toEqual([{ start: '2026-12-22T13:00' }, { start: '2026-12-22T15:30' }])
  })
})
