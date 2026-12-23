/**
 * A bracket reads a text key as a dot does: in a repeat, `{{order[item.at]}}`
 * with a text key gave nothing when `order` was a `rest` source that answered
 * one object (bound as a list of one), while `order.large` read it. Only a
 * text or a whole number is a key; own data only (own-properties.test.ts).
 *
 * @module @pwfabric/runtime/binding/__tests__/bracket-text-key
 */
import { describe, it, expect } from 'vitest'
import { evaluate, DEFAULT_HELPERS } from '../../surface/expression.js'

const val = (expr: string, data: Record<string, unknown>): unknown => {
  const r = evaluate(expr, { data, helpers: DEFAULT_HELPERS })
  if (!r.success) throw new Error(r.error)
  return r.value
}

describe('a bracket takes a text key', () => {
  it('in a repeat row: order[item.at] with a text key and with a number key', () => {
    const order = { small: 2, large: 5 }
    expect(val('order[item.at]', { order, item: { at: 'large' } })).toBe(5)
    // A `rest` source that answers one object binds as a list of one.
    expect(val('order[item.at]', { order: [order], item: { at: 'large' } })).toBe(5)
    expect(val('order[item.at]', { order: ['a', 'b'], item: { at: 1 } })).toBe('b')
    expect(val('order[item.at]', { order: { 3: 'three' }, item: { at: 3 } })).toBe('three')
    expect(val('order[item.at]', { order: ['a', 'b'], item: { at: '1' } })).toBe('b')
    expect(val("x['entries']", { x: [{ entries: [1, 2] }] })).toEqual([1, 2])
    expect(val("x['length']", { x: [{ entries: 1 }] })).toBe(1)
  })

  it('reads nothing for a key that is no text or number', () => {
    expect(val('order[item.at]', { order: { true: 1, '[object Object]': 2 }, item: { at: true } })).toBeUndefined()
    expect(val('order[item.at]', { order: { '[object Object]': 2 }, item: { at: {} } })).toBeUndefined()
    expect(val('order[1.5]', { order: [1, 2] })).toBeUndefined()
    expect(val('order[-1]', { order: [1, 2] })).toBeUndefined()
  })
})
