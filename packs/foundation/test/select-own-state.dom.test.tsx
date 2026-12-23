/**
 * A select bound to its own state keeps keyboard focus on every choice: the
 * choice came back as a new defaultValue and remounted it (focus to <body>).
 * And it follows a `value` set from outside without remounting.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { SelectBlock } from '../atoms/blocks/form/select/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const C = SelectBlock as unknown as React.FC<Record<string, unknown>>
const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }]
const el = (props: Record<string, unknown>) => {
  const all = { name: 'g', label: 'G', options, stateKey: 'g', ...props }
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('select', all)} block={{ id: 's', type: 'select', props: all, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}

describe('select bound to its own state', () => {
  it('its own choice echoed back as defaultValue keeps the same element and focus', () => {
    const r = render(el({ defaultValue: 'a' }))
    const before = r.container.querySelector('select')!
    before.focus()
    fireEvent.change(before, { target: { value: 'b' } })
    r.rerender(el({ defaultValue: 'b' }))
    expect(r.container.querySelector('select')).toBe(before)
    expect(document.activeElement).toBe(before)
  })
  it('follows a value set from outside, without remounting', () => {
    const r = render(el({ value: 'a' }))
    const before = r.container.querySelector('select')!
    r.rerender(el({ value: 'c' }))
    expect(r.container.querySelector('select')).toBe(before)
    expect(before.value).toBe('c')
  })
})
