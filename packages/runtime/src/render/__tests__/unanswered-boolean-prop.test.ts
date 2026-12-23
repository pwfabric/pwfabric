/**
 * A boolean prop that reads a source with no answer yet is `false`, as a
 * `visibleWhen` reading it is: a form's `showSubmit: "{{length(rows) > 0}}"`
 * drew its button during the first load (the prop resolved to nothing and
 * the default, true, applied) while the same expression hid a block.
 */
import { describe, expect, it } from 'vitest'
import { resolveBlockExpressions, type BooleanProps } from '../resolve-expressions.js'

const booleanProps: BooleanProps = new Map([['form', new Set(['showSubmit', 'disabledWhen'])]])
const loading = { rows: undefined, __loading: { rows: true }, state: { ok: true } }
const answered = { rows: [{ id: 1 }], __loading: { rows: false }, __status: { rows: 200 }, state: { ok: true } }
const form = (props: Record<string, unknown>) => [{ id: 'f', type: 'form', props } as never]
const props = (data: Record<string, unknown>, p: Record<string, unknown>) => resolveBlockExpressions(form(p), data, undefined, { booleanProps })[0]!.props as Record<string, unknown>

describe('a boolean prop that reads an unanswered source', () => {
  it('is false while the source has not answered, like visibleWhen', () => {
    expect(props(loading, { showSubmit: '{{length(rows) > 0}}' })['showSubmit']).toBe(false)
    const hidden = resolveBlockExpressions([{ id: 'b', type: 'text', visibleWhen: '{{length(rows) > 0}}', props: {} } as never], loading)
    // the same expression in visibleWhen draws neither branch: the block is a pending wrapper, its content not drawn
    expect(hidden.length === 0 || Object.getOwnPropertySymbols(hidden[0]!).length > 0).toBe(true)
  })
  it('a prop that locks (disabledWhen) is true while unanswered: locked, never open', () => {
    expect(props(loading, { disabledWhen: '{{length(rows) == 0}}' })['disabledWhen']).toBe(true)
    expect(props(loading, { disabledWhen: '{{!rows}}' })['disabledWhen']).toBe(true)
  })
  it('resolves as written once it answered, and one reading only state is untouched (guards)', () => {
    expect(props(answered, { showSubmit: '{{length(rows) > 0}}' })['showSubmit']).toBe(true)
    expect(props(loading, { showSubmit: '{{state.ok}}' })['showSubmit']).toBe(true)
  })
})
