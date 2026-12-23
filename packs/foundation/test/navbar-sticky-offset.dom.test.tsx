/**
 * A sticky navbar publishes its BAR's height as --pw-sticky-top-offset, not
 * the open phone menu's: 234px was published for a 69px bar, and an in-page
 * link in the menu landed far below the bar once it closed.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.style.removeProperty('--pw-sticky-top-offset')
})

describe('the sticky offset', () => {
  it('stays the closed bar height while the phone menu is open', () => {
    let height = 69
    const observers: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { observers.push(cb) } observe() {} disconnect() {} unobserve() {} })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ height, width: 390, top: 0, left: 0, right: 390, bottom: height, x: 0, y: 0, toJSON() {} }) as DOMRect)
    const C = NavbarBlock as unknown as React.FC<Record<string, unknown>>
    const props = { brand: 'Shop', links: [{ label: 'A', href: '#a' }, { label: 'B', href: '#b' }] }
    const { container } = render(
      <AppMessagesContext.Provider value={{ 'ui.menu.open': 'Open menu', 'ui.menu.close': 'Close menu' }}>
        <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
          <div style={{ position: 'sticky', top: 0 }}>
            <C props={applied('navbar', props)} block={{ id: 'n', type: 'navbar', props, layout: {} }} context={{ interactionMode: 'live', viewport: 'xs' }} />
          </div>
        </BehaviorSurfaceProvider>
      </AppMessagesContext.Provider>,
    )
    const offset = () => document.documentElement.style.getPropertyValue('--pw-sticky-top-offset')
    expect(offset()).toBe('69px')
    const toggle = container.querySelector('button[aria-label="Open menu"]') as HTMLButtonElement
    expect(toggle).toBeTruthy()
    act(() => fireEvent.click(toggle))
    height = 234
    act(() => observers.forEach((cb) => cb()))
    expect(offset()).toBe('69px')
    height = 69
    act(() => fireEvent.click(container.querySelector('button[aria-label="Close menu"]') as HTMLButtonElement))
    expect(offset()).toBe('69px')
  })
})
