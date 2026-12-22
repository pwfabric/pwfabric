/**
 * modal: a dialog with no trigger of its own, and any block inside it.
 *
 * A dialog opened by the page (a bound `open`, `openOnQuery`, an action that
 * writes the state key) still drew its own button when it had a title — a
 * second main action beside the page's. `trigger: "none"` draws none. And the
 * dialog took only `modal-content` children, so a form block of another pack
 * could not sit inside it; it takes any child now.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ModalBlock } from '../atoms/blocks/overlay/modal/component.js'
import { applied } from '../../test-support/applied-props.js'

type AnyBlock = React.FC<Record<string, unknown>>
beforeEach(() => window.history.replaceState({}, '', '/list'))
afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
})

function mount(props: Record<string, unknown>) {
  const C = ModalBlock as unknown as AnyBlock
  const p = { title: 'Say thanks', ...props }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('modal', p)} block={{ id: 'm', type: 'modal', props: p, layout: {} }} context={{ interactionMode: 'live' }}>
        <input aria-label="Name" />
      </C>
    </BehaviorSurfaceProvider>,
  ).container
}
const trigger = (c: HTMLElement) => c.querySelector('[data-block-type="modal-trigger"]')
const isOpen = (c: HTMLElement) => (c.querySelector('[data-pw-modal-overlay]') as HTMLElement).getAttribute('aria-hidden') !== 'true'

describe('modal trigger "none"', () => {
  it('draws no button of its own, though it has a title, and opens from the address', async () => {
    window.history.replaceState({}, '', '/list?new=1')
    let c!: HTMLElement
    await act(async () => { c = mount({ trigger: 'none', openOnQuery: 'new' }) })
    expect(trigger(c)).toBeNull()
    expect(isOpen(c)).toBe(true)
  })
  it('opens from page state (a bound open)', async () => {
    let c!: HTMLElement
    await act(async () => { c = mount({ trigger: 'none', open: true }) })
    expect(trigger(c)).toBeNull()
    expect(isOpen(c)).toBe(true)
  })
  it('even an explicit triggerLabel draws nothing', async () => {
    let c!: HTMLElement
    await act(async () => { c = mount({ trigger: 'none', triggerLabel: 'Open' }) })
    expect(trigger(c)).toBeNull()
  })
  it('the default still draws the title as its trigger (guard)', async () => {
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(trigger(c)?.textContent).toBe('Say thanks')
  })
})

describe('modal children', () => {
  it('accepts any child: the manifest names no child trait', () => {
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'overlay', 'modal', 'manifest.json'), 'utf8')) as { definition: { canHaveChildren: boolean; allowedChildTraits?: string[] } }
    expect(m.definition.canHaveChildren).toBe(true)
    expect(m.definition.allowedChildTraits ?? []).toEqual([])
  })
})
