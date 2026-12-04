/**
 * Date and list helpers (expressions §6): calendar-day arithmetic that is
 * never a day off, and list folds a page needs without lambdas.
 */
import { describe, it, expect } from 'vitest'
import { DEFAULT_BINDING_HELPERS as H, evaluateExpression, localeHelpers } from '../expression.js'

const call = (name: string, ...args: unknown[]): unknown => (H[name] as (...a: unknown[]) => unknown)(...args)
const evalIn = (expr: string, state: Record<string, unknown> = {}): unknown => {
  const r = evaluateExpression(expr, { data: {}, state, params: {}, helpers: H })
  if (!r.success) throw new Error(r.error)
  return r.value
}

describe('date helpers — calendar days', () => {
  it('daysBetween counts whole days, positive when b is later; null for no date', () => {
    expect(call('daysBetween', '2026-12-04', '2027-06-19')).toBe(197)
    expect(call('daysBetween', '2026-12-04', '2026-12-01')).toBe(-3)
    expect(call('daysBetween', '2026-03-28', '2026-03-30')).toBe(2) // across a clock change (EU)
    expect(call('daysBetween', '2026-11-01', '2026-11-02')).toBe(1) // across a clock change (US)
    expect(call('daysBetween', '', '2026-01-01')).toBeNull()
    expect(call('daysBetween', 'nope', '2026-01-01')).toBeNull()
    expect(call('daysBetween', '2026-02-31', '2026-03-01')).toBeNull()
  })

  it('a date-time is the day it falls on in the visitor zone', () => {
    const local = new Date(2026, 10, 18, 23, 30) // 18 Nov, 23:30 local
    expect(call('daysBetween', local, '2026-11-19')).toBe(1)
    expect(call('addDays', local.getTime(), 0)).toBe('2026-11-18')
  })

  it('addDays writes YYYY-MM-DD across month, year and leap day; "" for no date', () => {
    expect(call('addDays', '2026-12-30', 3)).toBe('2027-01-02')
    expect(call('addDays', '2028-03-01', -1)).toBe('2028-02-29')
    expect(call('addDays', '2026-12-04', '7')).toBe('2026-12-11')
    expect(call('addDays', undefined, 1)).toBe('')
  })

  it('weekday is 0 Sunday … 6 Saturday, or a localized name with a style', () => {
    expect(call('weekday', '2026-12-05')).toBe(6) // a Saturday
    expect(call('weekday', '2026-12-06')).toBe(0)
    expect(call('weekday', 'x')).toBeNull()
    const tr = localeHelpers('tr-TR')
    expect((tr.weekday as (...a: unknown[]) => unknown)('2026-12-05', 'long')).toBe('Cumartesi')
    const en = localeHelpers('en-GB')
    expect((en.weekday as (...a: unknown[]) => unknown)('2026-12-05', 'short')).toBe('Sat')
  })

  it('startOfWeek finds the first day on or before d (Monday by default, Sunday with 0)', () => {
    expect(call('startOfWeek', '2026-12-04')).toBe('2026-11-30') // Friday → Monday
    expect(call('startOfWeek', '2026-11-30')).toBe('2026-11-30') // Monday stays
    expect(call('startOfWeek', '2026-12-06')).toBe('2026-11-30') // Sunday → previous Monday
    expect(call('startOfWeek', '2026-12-04', 0)).toBe('2026-11-29')
    expect(call('startOfWeek', '2026-12-04', 6)).toBe('2026-11-28')
    expect(call('startOfWeek', '')).toBe('')
  })

  it('isoWeek follows ISO 8601 at year edges', () => {
    expect(call('isoWeek', '2026-12-04')).toBe(49)
    expect(call('isoWeek', '2027-01-01')).toBe(53) // Friday: still 2026-W53
    expect(call('isoWeek', '2026-01-01')).toBe(1) // Thursday
    expect(call('isoWeek', '2024-12-30')).toBe(1) // Monday of 2025-W01
    expect(call('isoWeek', null)).toBeNull()
  })

  it('formatDate writes a pattern or a style in the app locale', () => {
    const tr = localeHelpers('tr-TR').formatDate as (...a: unknown[]) => unknown
    expect(tr('2026-11-18', 'd MMMM EEEE')).toBe('18 Kasım Çarşamba')
    expect(tr('2026-11-18', "dd.MM.yyyy 'hafta' yy")).toBe('18.11.2026 hafta 26')
    expect(tr('2026-11-18', 'd MMM', 'en-GB')).toBe('18 Nov')
    expect(tr('2026-11-18', 'long')).toBe('18 Kasım 2026')
    expect(tr('', 'd MMMM')).toBe('')
    expect(call('formatDate', '2026-11-18', 'yyyy-MM-dd')).toBe('2026-11-18')
  })

  it('a countdown and "this week" read as one expression', () => {
    expect(evalIn("daysBetween('2026-12-04', state.exam) + ' gün'", { exam: '2027-06-19' })).toBe('197 gün')
    const chores = [{ date: '2026-11-29' }, { date: '2026-11-30' }, { date: '2026-12-04' }]
    expect(evalIn("length(filter(state.chores, 'date', 'gte', startOfWeek('2026-12-04')))", { chores })).toBe(2)
  })
})

describe('list helpers — map, filter, groupSum, entries', () => {
  const rows = [
    { name: 'Kira', category: 'Ev', amount: 12000, owner: { name: 'Ali' } },
    { name: 'Market', category: 'Gıda', amount: '850.5' },
    { name: 'Fatura', category: 'Ev', amount: 900 },
    { name: 'Hediye', category: '', amount: 'n/a' },
  ]

  it('map reads a field path, or an expression over item and index', () => {
    expect(call('map', rows, 'name')).toEqual(['Kira', 'Market', 'Fatura', 'Hediye'])
    expect(call('map', rows, 'owner.name')).toEqual(['Ali', undefined, undefined, undefined])
    expect(call('map', [{ p: 2, q: 3 }, { p: 5, q: 1 }], 'item.p * item.q')).toEqual([6, 5])
    expect(call('map', ['a', 'b'], "(index + 1) + '. ' + upper(item)")).toEqual(['1. A', '2. B'])
    expect(call('map', 'no list', 'x')).toEqual([])
  })

  it('map expressions reach nothing of the page but item, index and helpers', () => {
    expect(evalIn("map(state.rows, 'state')", { rows: [1] })).toEqual([undefined])
    expect(() => call('map', [1], 'item.constructor.constructor("x")()')).toThrow()
  })

  it('filter applies a query node; an empty value is no constraint', () => {
    expect(call('filter', rows, 'category', 'eq', 'Ev')).toHaveLength(2)
    expect(call('filter', rows, 'amount', 'lt', 1000)).toEqual([rows[1], rows[2]])
    expect(call('filter', rows, 'name', 'contains', 'FAT')).toEqual([rows[2]])
    expect(call('filter', rows, 'category', 'in', ['Gıda', 'Ev'])).toHaveLength(3)
    expect(call('filter', rows, 'category', 'eq', '')).toHaveLength(4)
    expect(call('filter', rows, 'category', 'eq', undefined)).toHaveLength(4)
    expect(call('filter', rows, 'category', 'like', 'Ev')).toEqual([])
    expect(call('filter', null, 'a', 'eq', 1)).toEqual([])
  })

  it('groupSum totals per group; entries turns it into chart rows', () => {
    const totals = call('groupSum', rows, 'category', 'amount')
    expect(totals).toEqual({ Ev: 12900, Gıda: 850.5, unknown: 0 })
    expect(call('entries', totals)).toEqual([
      { key: 'Ev', value: 12900 },
      { key: 'Gıda', value: 850.5 },
      { key: 'unknown', value: 0 },
    ])
    expect(call('groupSum', undefined, 'a', 'b')).toEqual({})
    expect(call('entries', [1, 2])).toEqual([])
  })

  it('a comparison table takes any number of columns from the list', () => {
    const picked = [{ title: 'A', rent: 100 }, { title: 'B', rent: 200 }, { title: 'C', rent: 300 }, { title: 'D', rent: 1 }, { title: 'E', rent: 2 }, { title: 'F', rent: 3 }]
    expect(evalIn("map(state.picked, 'title')", { picked })).toHaveLength(6)
    expect(evalIn("sumBy(filter(state.picked, 'rent', 'gte', 100), 'rent')", { picked })).toBe(600)
  })
})
