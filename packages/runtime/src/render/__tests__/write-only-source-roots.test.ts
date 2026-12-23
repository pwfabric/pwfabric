/**
 * A write-only source is read only by an expression whose ROOT is its id
 * (or a page map keyed by it, `__errors.<id>`). The same word as a member
 * (`order.returns`), an object key (`{ lose: 1 }`) or text in quotes
 * (`state.ask == 'lose'`) is no read: such a page asked GET for a source it
 * only ever writes.
 *
 * @module @pwfabric/runtime/render/__tests__/write-only-source-roots
 */
import { describe, it, expect } from 'vitest'
import { writeOnlySourceIds } from '../write-only-sources.js'
import { readsName } from '../source-deps.js'

const dataSources = [{ id: 'returns' }, { id: 'lose' }, { id: 'orders' }]
const write = (sourceId: string) => ({ id: `w-${sourceId}`, type: 'button', props: { action: { type: 'write', sourceId, op: 'create' } } })
const text = (content: string) => ({ id: 't', type: 'text', props: { content } })
const writeOnly = (id: string, content: string): boolean =>
  writeOnlySourceIds({ blocks: [write(id), text(content)], dataSources }).has(id)

describe('a write-only source is read only through a root reference', () => {
  it('a member of something else is no read', () => {
    expect(writeOnly('returns', '{{order.returns}}')).toBe(true)
    expect(writeOnly('returns', '{{ item.order . returns }}')).toBe(true)
    expect(writeOnly('returns', '{{(a || b).returns}}')).toBe(true)
    expect(writeOnly('returns', '{{length(order.returns) > 0 ? "x" : "y"}}')).toBe(true)
  })

  it('text in quotes is no read', () => {
    expect(writeOnly('lose', "{{state.ask == 'lose'}}")).toBe(true)
    expect(writeOnly('lose', '{{state.ask == "lose" ? t(\'game.lose\') : \'\'}}')).toBe(true)
    expect(writeOnly('lose', "{{map(rows, 'item.lose')}}")).toBe(true)
  })

  it('an object key is no read', () => {
    expect(writeOnly('lose', "{{t('game.result', { lose: 1 })}}")).toBe(true)
  })

  it('a root reference, or the page map keyed by the id, is a read', () => {
    expect(writeOnly('returns', '{{returns}}')).toBe(false)
    expect(writeOnly('returns', '{{length(returns)}}')).toBe(false)
    expect(writeOnly('returns', '{{order[returns]}}')).toBe(false)
    expect(writeOnly('returns', '{{ { n: returns } }}')).toBe(false)
    expect(writeOnly('lose', "{{state.ask == 'x' ? lose : 0}}")).toBe(false)
    expect(writeOnly('returns', '{{__errors.returns}}')).toBe(false)
    expect(writeOnly('returns', "{{__errors['returns']}}")).toBe(false)
    expect(writeOnly('returns', '{{__errors[state.which]}}')).toBe(false)
    expect(writeOnly('returns', '{{returns.includes(1)}}')).toBe(false)
  })

  it('an expression the grammar cannot read errs on the side of fetching, outside quotes', () => {
    expect(writeOnly('returns', '{{returns +}}')).toBe(false)
    expect(writeOnly('lose', "{{state.ask == 'lose' +}}")).toBe(true)
  })
})

describe('readsName (a source whose query reads another) uses the same condition', () => {
  it('reads a root, not a member, a key or a quoted word', () => {
    expect(readsName('pluck(orders, "id")', 'orders')).toBe(true)
    expect(readsName('first(orders).id', 'orders')).toBe(true)
    expect(readsName('order.orders', 'orders')).toBe(false)
    expect(readsName("state.tab == 'orders'", 'orders')).toBe(false)
    expect(readsName("t('x', { orders: 1 })", 'orders')).toBe(false)
    expect(readsName('orders(1)', 'orders')).toBe(false)
  })
})

describe('a member name of a declaration is no read (5.3)', () => {
  it('a source named returns, beside rest sources that declare returns, and a state key order.returns', () => {
    const sources = [
      { id: 'lose', kind: 'rest', method: 'GET', endpoint: '/api/lose', returns: 'data' },
      { id: 'returns', kind: 'rest', method: 'GET', endpoint: '/api/returns', returns: 'data' },
    ]
    const ids = writeOnlySourceIds({
      blocks: [{ id: 'b', type: 'text', props: { content: 'dotted: {{order.returns}}' } }],
      dataSources: sources,
      capabilities: [
        { capability: 'platform/persistence', config: { dataSources: sources, initialState: { order: { returns: 3 } } } },
        { capability: 'platform/entities', config: { formBindings: [{ formId: 'f1', sourceId: 'lose', method: 'POST' }, { formId: 'f2', sourceId: 'returns', method: 'POST' }] } },
      ],
    })
    expect([...ids].sort()).toEqual(['lose', 'returns'])
  })
  it('a source another source names in a value is still read (guard)', () => {
    const sources = [{ id: 'returns', kind: 'rest', endpoint: '/a' }, { id: 'b', kind: 'rest', endpoint: '/b/{{returns[0].id}}' }]
    const ids = writeOnlySourceIds({ blocks: [], dataSources: sources, capabilities: [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', sourceId: 'returns', method: 'POST' }] } }] })
    expect(ids.has('returns')).toBe(false)
  })
})
