/**
 * UNKNOWN: a block that reads a source that has not answered
 * (resolve-expressions.ts) — which sources count, what exempts a block, what
 * a pending block keeps.
 */
import { describe, expect, it } from 'vitest'
import type { Block } from '@pwfabric/core'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { isPendingBlock, pendingSourcesOf, resolveBlockExpressions } from '../resolve-expressions.js'

const L = DEFAULT_BLOCK_LAYOUT
const block = (b: Record<string, unknown>): Block => ({ type: 'text', layout: L, ...b }) as never

/** The page scope of a page whose `items` has not answered. */
const loading = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: { id: 'x' },
  __loading: { items: true, other: false },
  __status: { items: null, other: 200 },
  __errorCodes: { items: null, other: null },
  other: [1],
  ...extra,
})
const answered = (rows: unknown[]): Record<string, unknown> => ({
  state: { id: 'x' },
  items: rows,
  __loading: { items: false },
  __status: { items: 200 },
  __errorCodes: { items: null },
})

describe('pendingSourcesOf', () => {
  it('is a loading source with no rows, no status and no failure', () => {
    expect([...pendingSourcesOf(loading())]).toEqual(['items'])
  })
  it('is not a source being refreshed (it still has its last answer) or one that failed', () => {
    expect(pendingSourcesOf(loading({ items: [] })).size).toBe(0)
    expect(pendingSourcesOf({ ...loading(), __errorCodes: { items: 401 } }).size).toBe(0)
  })
  it('is empty for a host that gives no loading flags', () => {
    expect(pendingSourcesOf({ state: {} }).size).toBe(0)
  })
})

describe('a block that reads a source that has not answered', () => {
  const empty = block({ id: 'empty', visibleWhen: '{{length(items) == 0}}', props: { content: 'No items' }, children: [block({ id: 'inner' })] })

  it('is its wrapper only: marked pending, no children, no props resolved from the source', () => {
    const [b] = resolveBlockExpressions([empty], loading())
    expect(isPendingBlock(b)).toBe(true)
    expect(b?.children).toBeUndefined()
    expect(b?.layout).toBe(L)
  })
  it('resolves as before once the source answered: shown for zero rows, gone for some', () => {
    const [shown] = resolveBlockExpressions([empty], answered([]))
    expect(isPendingBlock(shown)).toBe(false)
    expect(shown?.id).toBe('empty')
    expect(resolveBlockExpressions([empty], answered([{ id: 1 }]))).toEqual([])
  })
  it('reads only what the evaluation reached: a short-circuit before the source reads nothing', () => {
    const short = block({ id: 's', visibleWhen: '{{state.id == "" && length(items) == 0}}', props: { content: 'x' } })
    const [b] = resolveBlockExpressions([short], loading())
    expect(b).toBeUndefined() // state.id is "x": false without reading items — known, hidden
  })
  it('a leaf whose text reads the source is pending; a container with children keeps them', () => {
    const count = block({ id: 'c', props: { content: '{{length(items)}} items' } })
    const section = block({ id: 'sec', type: 'section', props: { title: '{{length(items)}} items' }, children: [block({ id: 'k', props: { content: 'Static' } })] })
    const [c, s] = resolveBlockExpressions([count, section], loading())
    expect(isPendingBlock(c)).toBe(true)
    expect(isPendingBlock(s)).toBe(false)
    expect(s?.children?.map((x) => x.id)).toEqual(['k'])
  })
  it('a repeat over the source is pending, not an empty list', () => {
    const list = block({ id: 'l', type: 'container', repeat: '{{items}}', children: [block({ id: 'row', props: { content: '{{item.n}}' } })] })
    expect(isPendingBlock(resolveBlockExpressions([list], loading())[0])).toBe(true)
    const [done] = resolveBlockExpressions([list], answered([{ n: 'a' }]))
    expect(done?.children?.map((x) => x.id)).toEqual(['row--0'])
  })
})

describe('what is exempt', () => {
  it.each(['__loading.items', '__anyLoading', '__idle.items', '__errors.items', '__notFound.items'])(
    'a block that reads %s guards itself and resolves as before',
    (guard) => {
      const b = block({ id: 'g', visibleWhen: `{{${guard} || length(items) == 0}}`, props: { content: 'x' } })
      const [out] = resolveBlockExpressions([b], loading({ __anyLoading: true, __idle: { items: false }, __errors: { items: null }, __notFound: { items: false } }))
      expect(isPendingBlock(out)).toBe(false)
    }
  )
  it('a guard in a prop exempts the block (a skeleton flag beside a bound value)', () => {
    const b = block({ id: 'g', props: { loading: '{{__loading.items}}', rows: '{{items}}' } })
    const [out] = resolveBlockExpressions([b], loading())
    expect(isPendingBlock(out)).toBe(false)
    expect(out?.props?.['loading']).toBe(true)
  })
  it('content that reads no pending source (static text, state, an answered source) is untouched', () => {
    const blocks = [
      block({ id: 'a', props: { content: 'Static' } }),
      block({ id: 'b', visibleWhen: '{{state.id == "x"}}', props: { content: '{{state.id}}' } }),
      block({ id: 'c', props: { content: '{{length(other)}}' } }),
    ]
    const out = resolveBlockExpressions(blocks, loading())
    expect(out.map(isPendingBlock)).toEqual([false, false, false])
    expect(out[2]?.props?.['content']).toBe(1)
  })
})
