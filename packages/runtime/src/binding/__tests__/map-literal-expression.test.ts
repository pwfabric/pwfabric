/**
 * `map(list, '<expression>')` evaluates its expression only when the author
 * wrote it: a string computed at run time (`map(rows, state.f)`,
 * `map(rows, concat('item.x * ', state.n))`, a record's own text) was
 * evaluated as code: visitor state or data turned into an expression. A
 * computed string is a field path or nothing. Outer values reach a written
 * expression as named, read-only variables (a third argument), as values,
 * never parsed.
 */
import { describe, it, expect, vi } from 'vitest'
import { DEFAULT_BINDING_HELPERS as H, evaluateExpression } from '../expression.js'

const run = (expr: string, state: Record<string, unknown> = {}, data: Record<string, unknown> = {}): unknown => {
  const r = evaluateExpression(expr, { data, state, params: {}, helpers: H })
  if (!r.success) throw new Error(r.error)
  return r.value
}
const rows = [{ x: 2, name: 'a', formula: 'item.x * 1000' }, { x: 3, name: 'b', formula: 'item.x * 1000' }]

describe('map: a written expression only', () => {
  it('evaluates an expression the author wrote', () => {
    expect(run("map(rows, 'item.x * 10')", {}, { rows })).toEqual([20, 30])
  })
  it('a computed string is never code: state, built text and a record’s own field', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(run('map(rows, state.f)', { f: '1) || me.email || (1' }, { rows })).toEqual([])
    expect(run("map(rows, concat('item.x * ', state.n))", { n: '10' }, { rows })).toEqual([])
    expect(run('map(rows, first(rows).formula)', {}, { rows })).toEqual([])
    warn.mockRestore()
  })
  it('a computed field name is refused too (the same condition validate uses); pluck reads a computed field', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(run('map(rows, state.col)', { col: 'name' }, { rows })).toEqual([])
    warn.mockRestore()
    expect(run('pluck(rows, state.col)', { col: 'name' }, { rows })).toEqual(['a', 'b'])
  })
  it('computedMapArguments counts the calls validate reports', async () => {
    const { computedMapArguments } = await import('../expression.js')
    expect(computedMapArguments("map(rows, 'item.x')")).toBe(0)
    expect(computedMapArguments('map(rows, state.f)')).toBe(1)
    expect(computedMapArguments("sum(map(rows, concat('item.', state.f)))")).toBe(1)
    expect(computedMapArguments("map(rows, 'item.x * r', { r: state.r })")).toBe(0)
    expect(computedMapArguments('((')).toBeNull()
  })
  it('outer values come in as named variables, read as values', () => {
    expect(run("map(rows, 'item.x * rate', { rate: state.rate })", { rate: 10 }, { rows })).toEqual([20, 30])
    // a variable's string is never parsed: it stays text
    expect(run("map(rows, 'label', { label: state.l })", { l: '1) || item.x || (1' }, { rows })).toEqual(['1) || item.x || (1', '1) || item.x || (1'])
    // item and index cannot be shadowed
    expect(run("map(rows, 'item.x', { item: state.fake })", { fake: { x: 99 } }, { rows })).toEqual([2, 3])
  })
})
