/**
 * `filter(list, field, 'eq', null)` — an explicit `null` asks for the rows
 * that have no value; it used to return every row, as if no constraint had
 * been written. `undefined` and `''` stay no constraint (an empty search box
 * widens a list).
 */
import { describe, it, expect } from 'vitest'
import { DEFAULT_BINDING_HELPERS as H, evaluateExpression } from '../expression.js'

const call = (name: string, ...args: unknown[]): unknown => (H[name] as (...a: unknown[]) => unknown)(...args)

const rows = [
  { id: 1, owner: 'ana', meta: { tag: 'x' } },
  { id: 2, owner: null, meta: { tag: null } },
  { id: 3, meta: {} },
  { id: 4, owner: '', meta: { tag: '' } },
  { id: 5, owner: 'bo', meta: { tag: 'y' } },
]
const ids = (list: unknown): unknown[] => (list as { id: number }[]).map((r) => r.id)

describe('filter with an explicit null', () => {
  it('eq null keeps the rows whose field is null, absent or empty', () => {
    expect(ids(call('filter', rows, 'owner', 'eq', null))).toEqual([2, 3, 4])
  })

  it('neq null keeps the rows that have a value', () => {
    expect(ids(call('filter', rows, 'owner', 'neq', null))).toEqual([1, 5])
  })

  it('reads a dotted path the same way', () => {
    expect(ids(call('filter', rows, 'meta.tag', 'eq', null))).toEqual([2, 3, 4])
    expect(ids(call('filter', rows, 'meta.tag', 'neq', null))).toEqual([1, 5])
  })

  it('is the same written as an expression', () => {
    const r = evaluateExpression("filter(state.rows, 'owner', 'eq', null)", { data: {}, state: { rows }, params: {}, helpers: H })
    expect(r.success && ids(r.value)).toEqual([2, 3, 4])
  })

  it('undefined and "" are still no constraint', () => {
    expect(call('filter', rows, 'owner', 'eq', undefined)).toHaveLength(5)
    expect(call('filter', rows, 'owner', 'eq', '')).toHaveLength(5)
    expect(call('filter', rows, 'owner', 'neq', '')).toHaveLength(5)
  })

  it('null with another operator is still no constraint', () => {
    expect(call('filter', rows, 'owner', 'contains', null)).toHaveLength(5)
    expect(call('filter', rows, 'id', 'gt', null)).toHaveLength(5)
  })
})
