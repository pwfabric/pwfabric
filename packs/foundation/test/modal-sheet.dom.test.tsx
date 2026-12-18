/**
 * A modal on a phone is a bottom sheet (presentation "auto", the default): up
 * to 640px it rises from the bottom edge full width, as the drawer's bottom
 * placement does; above it is a centred dialog. The rule is CSS, so the first
 * frame is right; the focus trap and Escape are unchanged.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ModalBlock, MODAL_SHEET_CSS } from '../atoms/blocks/overlay/modal/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function mount(props: Record<string, unknown>) {
  const C = ModalBlock as unknown as AnyBlock
  const p = { title: 'Book a table', ...props }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('modal', p)} block={{ id: 'm', type: 'modal', props: p, layout: {} }} context={{ interactionMode: 'live' }}>
        <input aria-label="Name" />
        <button type="button">Book</button>
      </C>
    </BehaviorSurfaceProvider>,
  ).container
}

describe('modal presentation', () => {
  it('auto by default: a sheet up to 640px, from the first frame', () => {
    const c = mount({})
    expect(c.querySelector('[data-block-type="modal"]')!.getAttribute('data-pw-sheet')).toBe('auto')
    expect(c.innerHTML).toContain('@media (max-width: 640px) { [data-pw-sheet="auto"] [data-pw-modal-overlay] { align-items: flex-end !important; }')
    expect(MODAL_SHEET_CSS).toContain('[data-pw-sheet="auto"] [data-pw-modal-dialog] { max-width: none !important; max-height: 90dvh !important;')
  })

  it('"sheet" at every width; "dialog" and a full-size modal never', () => {
    expect(mount({ presentation: 'sheet' }).querySelector('[data-pw-sheet]')!.getAttribute('data-pw-sheet')).toBe('always')
    expect(MODAL_SHEET_CSS).toMatch(/ \[data-pw-sheet="always"\] \[data-pw-modal-overlay\] \{ align-items: flex-end/)
    cleanup()
    const d = mount({ presentation: 'dialog' })
    expect(d.querySelector('[data-pw-sheet]')).toBeNull()
    expect(d.innerHTML).not.toContain('data-pw-sheet=')
    cleanup()
    expect(mount({ size: 'full' }).querySelector('[data-pw-sheet]')).toBeNull()
  })

  it('a closed sheet waits below the edge', () => {
    expect(MODAL_SHEET_CSS).toContain('[data-pw-modal-overlay][aria-hidden="true"] [data-pw-modal-dialog] { transform: translateY(100%) !important; }')
  })

  it('the focus trap and Escape are unchanged', async () => {
    const c = mount({})
    await act(async () => {
      fireEvent.click(c.querySelector('[data-block-type="modal-trigger"]')!)
    })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Name')
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(c.querySelector('[data-pw-modal-overlay]')!.getAttribute('aria-hidden')).toBe('true')
  })
})
