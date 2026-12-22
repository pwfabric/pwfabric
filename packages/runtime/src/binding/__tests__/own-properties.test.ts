/**
 * An expression reads a value's OWN data, never its prototype. A `rest`
 * source that answers one object binds as a list of one, and a field named
 * like an array method (`entries`, `keys`, `map`) read the method of that
 * list: `length(x.entries)` was 0. `__proto__`, `constructor` and
 * `prototype` never resolve, with a dot or with brackets, and a bracket
 * takes a text key as a dot does.
 *
 * @module @pwfabric/runtime/binding/__tests__/own-properties
 */
import { describe, it, expect } from 'vitest'
import { evaluateExpression, readProperty, resolvePath, DEFAULT_BINDING_HELPERS } from '../expression.js'
import { evaluate, DEFAULT_HELPERS, resolvePath as surfacePath } from '../../surface/expression.js'

const val = (expr: string, data: Record<string, unknown>): unknown => {
  const r = evaluate(expr, { data, helpers: DEFAULT_HELPERS })
  if (!r.success) throw new Error(r.error)
  return r.value
}
const bind = (expr: string, data: Record<string, unknown>): unknown => {
  const r = evaluateExpression(expr, { data, state: {}, params: {}, helpers: DEFAULT_BINDING_HELPERS })
  if (!r.success) throw new Error(r.error)
  return r.value
}

const METHOD_NAMES = ['entries', 'keys', 'values', 'map', 'filter', 'find', 'forEach', 'at', 'join', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']
const FORBIDDEN = ['__proto__', 'constructor', 'prototype']

describe('a field named like a prototype member reads the data', () => {
  it('on an object source bound as a list of one', () => {
    const record = Object.fromEntries(METHOD_NAMES.map((k) => [k, [k, k]]))
    for (const k of METHOD_NAMES) {
      expect(val(`length(x.${k})`, { x: [record] })).toBe(2)
      expect(val(`x.${k}`, { x: [record] })).toEqual([k, k])
      expect(bind(`x.${k}`, { x: [record] })).toEqual([k, k])
    }
  })

  it('is nothing when the data has no such field', () => {
    for (const k of [...METHOD_NAMES, 'length']) {
      expect(val(`x.${k}`, { x: {} })).toBeUndefined()
      expect(val(`x['${k}']`, { x: {} })).toBeUndefined()
      expect(val(`x.${k}`, { x: [{}] })).toBe(k === 'length' ? 1 : undefined)
      expect(val(`x.${k}`, { x: [{}, {}] })).toBe(k === 'length' ? 2 : undefined)
    }
    expect(val('x.toFixed', { x: 5 })).toBeUndefined()
    expect(val("'abc'.at", {})).toBeUndefined()
  })

  it('keeps the length of a list and of a text', () => {
    expect(val('x.length', { x: [1, 2, 3] })).toBe(3)
    expect(val('x.length', { x: [9] })).toBe(1)
    expect(val('x.length', { x: 'abcd' })).toBe(4)
    expect(val("x['length']", { x: [1, 2] })).toBe(2)
    expect(val('x.0', { x: ['a', 'b'] })).toBe('a')
    expect(bind('data.x.length', { x: [1, 2] })).toBe(2)
  })
})

describe('the prototype is never reached', () => {
  it('with a dot, with brackets, through a list of one, and in the path helpers', () => {
    const own = JSON.parse('{"__proto__": {"x": 1}, "constructor": "c", "prototype": "p"}') as Record<string, unknown>
    for (const k of FORBIDDEN) {
      for (const data of [{ x: {} }, { x: [{}] }, { x: own }, { x: [own] }, { x: [] }, { x: () => 1 }]) {
        expect(val(`x['${k}']`, data)).toBeUndefined()
        expect(readProperty(data.x, k)).toBeUndefined()
        expect(resolvePath(data, `x.${k}`)).toBeUndefined()
        expect(surfacePath(data, `x.${k}`)).toBeUndefined()
      }
      expect(val(`x.${k}`, { x: {} })).toBeUndefined()
      expect(val(`x.${k}`, { x: own })).toBeUndefined()
      expect(bind(`data.x.${k}`, { x: {} })).toBeUndefined()
      expect(val(`x[k]`, { x: {}, k })).toBeUndefined()
      expect(val(`x.a.${k}`, { x: { a: [] } })).toBeUndefined()
    }
    expect(val("x['constructor']['constructor']", { x: {} })).toBeUndefined()
  })

  it('in the helpers that read a field of each row', () => {
    const rows = [{ a: 1 }, { a: 2 }]
    for (const k of [...FORBIDDEN, 'toString', 'hasOwnProperty']) {
      expect(val(`pluck(rows, '${k}')`, { rows })).toEqual([undefined, undefined])
      expect(val(`map(rows, '${k}')`, { rows })).toEqual([undefined, undefined])
      expect(val(`find(rows, '${k}', 1)`, { rows })).toBeUndefined()
      expect(val(`sumBy(rows, '${k}')`, { rows })).toBe(0)
    }
    expect(val(`pluck(rows, 'entries')`, { rows: [{ entries: 3 }] })).toEqual([3])
  })
})

describe('a root name is the page own', () => {
  it('reads nothing of the scope object prototype', () => {
    for (const k of [...FORBIDDEN, 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(val(k, { x: 1 })).toBeUndefined()
      expect(bind(k, { x: 1 })).toBeUndefined()
    }
    expect(val('entries', { entries: [1] })).toEqual([1])
    expect(bind('entries', { entries: [1] })).toEqual([1])
  })
})

describe('groupCount and groupSum: a group may be named like a prototype member', () => {
  it('counts and sums __proto__, constructor and toString as plain groups', async () => {
    const { DEFAULT_BINDING_HELPERS: H } = await import('../expression.js')
    const rows = [{ g: '__proto__', n: 2 }, { g: 'constructor', n: 3 }, { g: '__proto__', n: 4 }, { g: 'toString', n: 1 }]
    const count = (H['groupCount'] as (...a: unknown[]) => Record<string, number>)(rows, 'g')
    const sum = (H['groupSum'] as (...a: unknown[]) => Record<string, number>)(rows, 'g', 'n')
    expect(Object.getOwnPropertyDescriptor(count, '__proto__')?.value).toBe(2)
    expect(count['constructor']).toBe(1)
    expect(Object.getOwnPropertyDescriptor(sum, '__proto__')?.value).toBe(6)
    expect(sum['toString']).toBe(1)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})
