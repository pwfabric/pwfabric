/**
 * A control with only `stateKey` shows what page state already holds.
 *
 * A select (or a textarea) that writes its choice to `stateKey` but has no
 * `value` / `defaultValue` of its own showed nothing for a key the address or
 * the session had already seeded (`?status=open`): the author had to write
 * `defaultValue: "{{state.status}}"` beside it. A block whose manifest takes
 * `defaultValue` is seeded from the key: through `value` when it takes that
 * too, which follows state without drawing the field anew.
 */
import { describe, expect, it } from 'vitest'
import { resolveBlockExpressions, stateSeedsOf } from '../resolve-expressions.js'

const descriptors = [
  { blockType: 'select', moduleUrl: '', integrity: '', definition: { name: 'select', props: [{ name: 'stateKey' }, { name: 'defaultValue' }, { name: 'options' }] } },
  { blockType: 'input', moduleUrl: '', integrity: '', definition: { name: 'input', props: [{ name: 'stateKey' }, { name: 'defaultValue' }, { name: 'value' }] } },
] as never
const run = (type: string, props: Record<string, unknown>, state: Record<string, unknown>) =>
  resolveBlockExpressions([{ id: 'b', type, props } as never], { state }, undefined, { stateSeeds: stateSeedsOf(descriptors) })[0]!.props as Record<string, unknown>

describe('stateKey seeds defaultValue', () => {
  it('a select with only stateKey takes the value state holds', () => {
    expect(run('select', { stateKey: 'status' }, { status: 'open' })['defaultValue']).toBe('open')
  })
  it('a value written by the author wins; nothing is seeded when state holds nothing', () => {
    expect(run('select', { stateKey: 'status', defaultValue: 'all' }, { status: 'open' })['defaultValue']).toBe('all')
    expect('defaultValue' in run('select', { stateKey: 'status' }, {})).toBe(false)
  })
  it('a block that declares value is seeded through value, never defaultValue, when written with stateKey alone', () => {
    const seeded = run('input', { stateKey: 'q' }, { q: 'tea' })
    expect(seeded['value']).toBe('tea')
    expect('defaultValue' in seeded).toBe(false)
    // written with value, it follows that, and is not seeded
    expect(run('input', { stateKey: 'q', value: '{{state.q}}' }, { q: 'tea' })).toEqual({ stateKey: 'q', value: 'tea' })
    expect('value' in run('input', { stateKey: 'q', defaultValue: 'milk' }, { q: 'tea' })).toBe(false)
  })
  it('only an own key of state, never a prototype member', () => {
    expect('defaultValue' in run('select', { stateKey: 'constructor' }, {})).toBe(false)
  })
})

describe('a seeded value is text, never an expression', () => {
  // State is the visitor's data (an address `?status={{me.email}}`): put into
  // the props before they were resolved, it was evaluated as a template.
  it('a state value "{{me.email}}" renders as that text, alone or inside a list', () => {
    const ctx = { state: { status: '{{me.email}}', tags: ['a', '{{me.email}}'] }, me: { email: 'ada@example.com' } }
    const one = resolveBlockExpressions([{ id: 'b', type: 'select', props: { stateKey: 'status' } } as never], ctx, undefined, { stateSeeds: stateSeedsOf(descriptors) })[0]!.props as Record<string, unknown>
    expect(one['defaultValue']).toBe('{{me.email}}')
    const many = resolveBlockExpressions([{ id: 'b', type: 'select', props: { stateKey: 'tags' } } as never], ctx, undefined, { stateSeeds: stateSeedsOf(descriptors) })[0]!.props as Record<string, unknown>
    expect(many['defaultValue']).toEqual(['a', '{{me.email}}'])
  })
})
