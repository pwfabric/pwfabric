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

/**
 * A page opened at `#two` scrolled to 64px, the first frame's guess, before
 * the bar was measured: its heading stood under a taller bar.
 */
describe('a page opened at an anchor', () => {
  const setup = (o: { hash?: string; top?: number; bar?: number; y?: number; surfaceId?: string; margin?: string; blockId?: boolean } = {}) => {
    const { hash = '#two', top = 64, y = 900, surfaceId = '' } = o
    const state = { bar: o.bar ?? 113, resize: [] as (() => void)[] }
    window.history.replaceState(null, '', `/${hash}`)
    vi.stubGlobal('scrollY', y)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { state.resize.push(cb) } observe() {} disconnect() {} unobserve() {} })
    document.documentElement.style.scrollPaddingTop = '64px'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.dataset['target'] !== undefined ? { top, height: 30 } : { top: 0, height: state.bar }) as DOMRect
    })
    const C = NavbarBlock as unknown as React.FC<Record<string, unknown>>
    const props = { brand: 'Shop', links: [] }
    const target = { 'data-target': '', style: { scrollMarginTop: o.margin }, ...(o.blockId ? { 'data-block-id': 'two' } : { id: 'two' }) }
    render(
      <AppMessagesContext.Provider value={{}}>
        <BehaviorSurfaceProvider surfaceId={surfaceId} onEvent={() => {}}>
          <div style={{ position: 'sticky', top: 0 }}>
            <C props={applied('navbar', props)} block={{ id: 'n', type: 'navbar', props, layout: {} }} context={{ interactionMode: 'live', viewport: 'xs' }} />
          </div>
          <h2 {...target}>Two</h2>
        </BehaviorSurfaceProvider>
      </AppMessagesContext.Provider>,
    )
    return { scrollBy, state }
  }
  afterEach(() => {
    window.history.replaceState(null, '', '/')
    document.documentElement.style.scrollPaddingTop = ''
  })

  it.each([
    ['#two', {}],
    ['#/page#two (hash routing)', { hash: '#/page#two' }],
    ['a block with no id of its own', { blockId: true }],
    ['a target with a scroll margin', { margin: '10px', top: 74 }],
  ])('comes out from under a taller bar, once and at once: %s', (_what, o) => {
    const focused = document.activeElement
    const { scrollBy, state } = setup(o)
    expect(scrollBy.mock.calls).toEqual([[{ top: -49, behavior: 'instant' }]])
    expect(document.activeElement).toBe(focused)
    // A later resize publishes the new height and moves nothing.
    state.bar = 160
    act(() => state.resize.forEach((cb) => cb()))
    expect(document.documentElement.style.getPropertyValue('--pw-sticky-top-offset')).toBe('160px')
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the visitor has scrolled, or a position was put back', { top: -300 }],
    ['the page names no anchor', { hash: '' }],
    ['the anchor is a route', { hash: '#/two' }],
    ['nothing has scrolled yet', { y: 0 }],
    ['the bar is no taller than the guess', { bar: 60 }],
    ['the app is embedded in another page', { surfaceId: 'pwapp-1' }],
  ])('stays when %s', (_why, o) => {
    expect(setup(o).scrollBy).not.toHaveBeenCalled()
  })
})
