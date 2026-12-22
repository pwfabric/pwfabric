/**
 * modal: a child can open its host dialog (`pw:overlay-open`, the counterpart
 * of `pw:overlay-dismiss`), and the trigger can look like a search field.
 *
 * A command palette inside a modal could close it but not open it: a page had
 * to wire a state key and listen for Ctrl+K itself. And the trigger took only
 * the button looks, so a header restyled it with !important rules to make it
 * read as a search field.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ModalBlock } from '../atoms/blocks/overlay/modal/component.js'
import { OVERLAY_OPEN_EVENT } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
function mount(props: Record<string, unknown>, context: Record<string, unknown> = { interactionMode: 'live' }) {
  const C = ModalBlock as unknown as React.FC<Record<string, unknown>>
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('modal', props)} block={{ id: 'm', type: 'modal', props, layout: {} }} context={context}>
        <input aria-label="Search" data-child="" />
      </C>
    </BehaviorSurfaceProvider>,
  ).container
}
const isOpen = (c: HTMLElement) => (c.querySelector('[data-pw-modal-overlay]') as HTMLElement).getAttribute('aria-hidden') !== 'true'

describe('pw:overlay-open', () => {
  it('is the event a child dispatches to open its host modal', () => {
    expect(OVERLAY_OPEN_EVENT).toBe('pw:overlay-open')
  })
  it('a bubbling pw:overlay-open from a child opens the dialog', async () => {
    const c = mount({ title: 'Search', trigger: 'none' })
    expect(isOpen(c)).toBe(false)
    await act(async () => { c.querySelector('[data-child]')!.dispatchEvent(new CustomEvent(OVERLAY_OPEN_EVENT, { bubbles: true })) })
    expect(isOpen(c)).toBe(true)
  })
  it('one from outside the modal does not (guard), nor in an inert render', async () => {
    const c = mount({ title: 'Search', trigger: 'none' })
    await act(async () => { document.body.dispatchEvent(new CustomEvent(OVERLAY_OPEN_EVENT, { bubbles: true })) })
    expect(isOpen(c)).toBe(false)
    cleanup()
    const inert = mount({ title: 'Search', trigger: 'none' }, { interactionMode: 'inert' })
    await act(async () => { inert.querySelector('[data-child]')!.dispatchEvent(new CustomEvent(OVERLAY_OPEN_EVENT, { bubbles: true })) })
    expect(isOpen(inert)).toBe(false)
  })
})

describe('triggerVariant "search"', () => {
  it('draws a field-like trigger: a search icon, the label as a placeholder, and the shortcut chip', () => {
    const c = mount({ title: 'Search', triggerLabel: 'Search apps and pages', triggerVariant: 'search', triggerShortcut: 'Ctrl K' })
    const t = c.querySelector<HTMLElement>('[data-block-type="modal-trigger"]')!
    expect(t.getAttribute('data-pw-trigger-look')).toBe('search')
    expect(t.querySelector('svg')).toBeTruthy()
    expect(t.querySelector('[data-pw-trigger-placeholder]')?.textContent).toBe('Search apps and pages')
    expect(t.querySelector('kbd')?.textContent).toBe('Ctrl K')
    expect(t.getAttribute('aria-keyshortcuts')).toBe('Control+K')
    expect(t.style.color).toContain('--pw-color-text-muted')
  })
  it('the other looks are unchanged (guard)', () => {
    const c = mount({ title: 'New', triggerVariant: 'secondary' })
    const t = c.querySelector<HTMLElement>('[data-block-type="modal-trigger"]')!
    expect(t.textContent).toBe('New')
    expect(t.querySelector('kbd')).toBeNull()
  })
})
