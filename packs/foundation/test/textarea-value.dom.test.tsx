/**
 * A textarea takes `value` from state, as form.input does: a value set from
 * outside is shown in the box; the echo of the visitor's own typing is not
 * written back over what they type.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TextareaBlock } from '../atoms/blocks/form/textarea/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const C = TextareaBlock as unknown as React.FC<Record<string, unknown>>
const el = (value: unknown) => {
  const props = { name: 'note', label: 'Note', stateKey: 'note', value }
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('textarea', props)} block={{ id: 'n', type: 'textarea', props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}

describe('textarea value from state', () => {
  it('shows the value state holds, and a change from outside', () => {
    const r = render(el('first'))
    const box = r.container.querySelector('textarea')!
    expect(box.value).toBe('first')
    r.rerender(el('a template chosen'))
    expect(box.value).toBe('a template chosen')
  })
  it('the echo of typing does not overwrite what is typed', () => {
    const r = render(el(''))
    const box = r.container.querySelector('textarea')!
    fireEvent.change(box, { target: { value: 'hel' } })
    fireEvent.change(box, { target: { value: 'hello' } })
    r.rerender(el('hel')) // a stale echo
    expect(box.value).toBe('hello')
  })
})
