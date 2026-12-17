import { describe, it, expect } from 'vitest'
import type { Block } from '@pwfabric/core'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { resolveBlockExpressions } from '../resolve-expressions.js'

const L = DEFAULT_BLOCK_LAYOUT
const list = (extra: Record<string, unknown>): Block =>
  ({
    id: 'list',
    type: 'container',
    layout: L,
    props: {},
    repeat: '{{products}}',
    children: [{ id: 'row', type: 'text', layout: L, props: { content: '{{item.name}}' } }],
    repeatEmpty: [{ id: 'none', type: 'text', layout: L, props: { content: 'Nothing yet' } }],
    repeatLoading: { when: '{{__loading.products}}', count: 3, blocks: [{ id: 'bone', type: 'skeleton', layout: L, props: {} }] },
    ...extra,
  }) as unknown as Block

const kids = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  (resolveBlockExpressions([list(extra)], data)[0]?.children ?? []).map((c) => [c.id, c.type, (c.props as { content?: unknown }).content])

describe('repeat: rows, empty state, loading skeleton (5.0)', () => {
  it('draws its rows when the list has items', () => {
    expect(kids({ products: [{ name: 'Tea' }, { name: 'Cake' }], __loading: { products: false } })).toEqual([
      ['row--0', 'text', 'Tea'],
      ['row--1', 'text', 'Cake'],
    ])
  })

  it('draws the empty state when the list is empty', () => {
    expect(kids({ products: [], __loading: { products: false } })).toEqual([['none--empty', 'text', 'Nothing yet']])
  })

  it('draws the skeleton count times while the list loads, whatever it holds', () => {
    expect(kids({ products: [{ name: 'stale' }], __loading: { products: true } })).toEqual([
      ['bone--loading-0', 'skeleton', undefined],
      ['bone--loading-1', 'skeleton', undefined],
      ['bone--loading-2', 'skeleton', undefined],
    ])
  })

  it('without them, an empty list draws nothing, as before', () => {
    expect(kids({ products: [] }, { repeatEmpty: undefined, repeatLoading: undefined })).toEqual([])
  })

  it('never leaks the stand-ins onto the resolved block', () => {
    const out = resolveBlockExpressions([list({})], { products: [] })[0] as unknown as Record<string, unknown>
    expect('repeatEmpty' in out || 'repeatLoading' in out || 'repeat' in out).toBe(false)
  })
})
