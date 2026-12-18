/**
 * A button that started a running action says so: `loading` draws a spinner
 * over the label (which stays, transparent, so the width does not jump), the
 * button carries aria-busy, ignores clicks and keeps keyboard focus. The name a
 * screen reader hears while it runs is the app's `loadingLabel`, never a word of
 * the block's own.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ButtonBlock, BUTTON_LOADING_CSS } from '../atoms/blocks/control/button/component.js'
import { applied } from '../../test-support/applied-props.js'

type AnyBlock = React.FC<Record<string, unknown>>
afterEach(cleanup)

function mount(props: Record<string, unknown>) {
  const events: unknown[] = []
  const Comp = ButtonBlock as unknown as AnyBlock
  const p = { label: 'Save changes', ...props }
  const r = render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={(e: unknown) => events.push(e)}>
      <Comp props={applied('button', p)} block={{ id: 'b', type: 'button', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  )
  return { ...r, events }
}

describe('button loading', () => {
  it('idle: no spinner, no aria-busy, the click is emitted', () => {
    const { container, events } = mount({})
    const b = container.querySelector('button')!
    expect(b.getAttribute('aria-busy')).toBeNull()
    expect(container.querySelector('[data-pw-btn-spinner]')).toBeNull()
    const before = events.length
    fireEvent.click(b)
    expect(events.length).toBe(before + 1)
  })

  it('loading: spinner over a transparent label, aria-busy, the click is ignored, focus kept', () => {
    const { container, events } = mount({ loading: true })
    const b = container.querySelector('button')!
    expect(b.getAttribute('aria-busy')).toBe('true')
    expect(b.getAttribute('aria-disabled')).toBe('true')
    // Not disabled: the visitor's keyboard focus stays on it.
    expect(b.disabled).toBe(false)
    const spinner = container.querySelector('[data-pw-btn-spinner]')!
    expect(spinner.getAttribute('aria-hidden')).toBe('true')
    const content = container.querySelector('[data-pw-btn-content]') as HTMLElement
    // The label stays in the box (its width) and in the name.
    expect(content.textContent).toBe('Save changes')
    expect(content.style.opacity).toBe('0')
    expect(b.style.position).toBe('relative')
    expect(b.textContent).toBe('Save changes')
    const before = events.length
    fireEvent.click(b)
    expect(events.length).toBe(before)
    expect(BUTTON_LOADING_CSS).toContain('[data-pw-btn-spinner]{position:absolute;inset:0;margin:auto')
  })

  it('a bound "true" counts as loading', () => {
    const { container } = mount({ loading: 'true' })
    expect(container.querySelector('button')!.getAttribute('aria-busy')).toBe('true')
  })

  it('the name while loading is the app\'s loadingLabel; without one the label stays the name', () => {
    expect(mount({ loading: true, loadingLabel: 'Saving…' }).container.querySelector('button')!.getAttribute('aria-label')).toBe('Saving…')
    cleanup()
    expect(mount({ loading: true }).container.querySelector('button')!.getAttribute('aria-label')).toBeNull()
    cleanup()
    // loadingLabel alone does nothing while idle.
    expect(mount({ loadingLabel: 'Saving…' }).container.querySelector('button')!.getAttribute('aria-label')).toBeNull()
  })

  it('a button with an address is a <button> while it loads (busy, not a way out)', () => {
    const { container } = mount({ loading: true, href: '/next' })
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('button')!.getAttribute('aria-busy')).toBe('true')
  })
})
