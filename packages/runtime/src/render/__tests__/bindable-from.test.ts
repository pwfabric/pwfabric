/**
 * bindableFrom: a prop the block acts on (a toast's posts, a table's row
 * actions) resolves only from the roots its manifest names. A binding to
 * anything else — a source's rows anyone can write to — leaves the prop out,
 * so data never makes the app act.
 */
import { describe, expect, it, vi } from 'vitest'
import { boundFromOf, resolveBlockExpressions } from '../resolve-expressions.js'

const descriptors = [
  { blockType: 'toast', moduleUrl: '', integrity: '', definition: { name: 'toast', props: [{ name: 'toasts', bindableFrom: ['state'] }, { name: 'message' }] } },
  { blockType: 'table', moduleUrl: '', integrity: '', definition: { name: 'table', props: [{ name: 'rowActions', bindableFrom: [] }] } },
] as never
const data = { state: { toasts: [{ message: 'mine' }] }, inbox: [{ message: 'theirs', action: { type: 'write' } }] }

describe('bindableFrom', () => {
  const boundFrom = boundFromOf(descriptors)
  const run = (type: string, props: Record<string, unknown>) => resolveBlockExpressions([{ id: 'b', type, props } as never], data, undefined, { boundFrom })[0]!.props as Record<string, unknown>
  it('a binding to state resolves; one to a source is left out (with a console word)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(run('toast', { toasts: '{{state.toasts}}' })['toasts']).toEqual([{ message: 'mine' }])
    const out = run('toast', { toasts: '{{inbox}}', message: '{{first(inbox).message}}' })
    expect('toasts' in out).toBe(false)
    expect(out['message']).toBe('theirs') // another prop binds freely
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
  it('[]: literals and helpers only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const literal = [{ id: 'e', label: 'Edit', action: { type: 'navigate', url: '/e/{id}' } }]
    expect(run('table', { rowActions: literal })['rowActions']).toEqual(literal)
    expect('rowActions' in run('table', { rowActions: '{{inbox}}' })).toBe(false)
    warn.mockRestore()
  })
  it('without the map nothing changes (guard)', () => {
    const out = resolveBlockExpressions([{ id: 'b', type: 'toast', props: { toasts: '{{inbox}}' } } as never], data)[0]!.props as Record<string, unknown>
    expect(out['toasts']).toEqual(data.inbox)
  })
})
