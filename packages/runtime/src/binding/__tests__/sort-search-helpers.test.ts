import { describe, it, expect } from 'vitest'
import { DEFAULT_BINDING_HELPERS as H } from '../expression.js'

const rows = [
  { name: 'Işık', city: 'İzmir', price: 30 },
  { name: 'Cake', city: 'Ankara', price: 120 },
  { name: 'tea', city: 'Bursa', price: 4 },
]
const names = (list: unknown) => (list as { name: string }[]).map((r) => r.name)

describe('sortBy and search (5.0 data-layer helpers)', () => {
  it('sorts by a field, numbers as numbers, both ways; no field leaves the list', () => {
    expect(names(H['sortBy']!(rows, 'price'))).toEqual(['tea', 'Işık', 'Cake'])
    expect(names(H['sortBy']!(rows, 'price', 'desc'))).toEqual(['Cake', 'Işık', 'tea'])
    expect(names(H['sortBy']!(rows, ''))).toEqual(['Işık', 'Cake', 'tea'])
  })
  it('searches the named fields, folding Turkish letters; no text keeps all', () => {
    expect(names(H['search']!(rows, 'isik'))).toEqual(['Işık'])
    expect(names(H['search']!(rows, 'izmir', 'name'))).toEqual([])
    expect(names(H['search']!(rows, 'izmir', 'city'))).toEqual(['Işık'])
    expect(names(H['search']!(rows, ''))).toHaveLength(3)
  })
})
