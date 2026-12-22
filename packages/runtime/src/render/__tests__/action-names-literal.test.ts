/**
 * Which capability action an action calls is written by the author: a
 * capability action's `capability` and `action` are never resolved, so data
 * (a row, state) cannot choose them.
 */
import { describe, expect, it } from 'vitest'
import { resolveBlockExpressions } from '../resolve-expressions.js'

const run = (action: unknown, data: Record<string, unknown>) =>
  (resolveBlockExpressions([{ id: 'b', type: 'button', props: { action } } as never], data)[0]!.props as { action: Record<string, unknown> }).action

describe('action names are literal', () => {
  it('a capability name or action read from data stays as written', () => {
    const out = run({ type: 'capability', capability: '{{state.cap}}', action: '{{state.act}}', input: { q: '{{state.q}}' } }, { state: { cap: 'pay', act: 'refund', q: 'x' } })
    expect(out['capability']).toBe('{{state.cap}}')
    expect(out['action']).toBe('{{state.act}}')
    expect(out['input']).toEqual({ q: 'x' })
  })
  it('a literal capability action is unchanged (guard)', () => {
    expect(run({ type: 'capability', capability: 'guide', action: 'here' }, {})).toEqual({ type: 'capability', capability: 'guide', action: 'here' })
  })
})
