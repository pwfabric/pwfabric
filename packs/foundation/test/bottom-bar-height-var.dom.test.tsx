/**
 * `--pw-bottom-bar-height` is published only while the bar is DISPLAYED.
 *
 * The bottom-bar shells hide the bar from md up (`layout.hideOn`) and show a
 * navbar instead. The bar stays mounted, display:none — and it still wrote its
 * 60px on the document root, so toasts and a chat launcher floated 60px above
 * a bar nobody could see. A displayed element has client rects; a hidden one
 * (or one inside a hidden wrapper) has none. jsdom draws nothing, so each test
 * states which it is.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.style.removeProperty('--pw-bottom-bar-height')
  document.documentElement.removeAttribute('data-pw-bottom-bar-height')
})

type AnyBlock = React.FC<Record<string, unknown>>

const ITEMS = [
  { label: 'Home', href: '/', icon: 'home' },
  { label: 'Menu', href: '/menu', icon: 'list' },
]

function mount(props: Record<string, unknown> = {}) {
  const Comp = BottomBarBlock as unknown as AnyBlock
  const all = { items: ITEMS, activeHref: '/', ...props }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('bottom-bar', all)} block={{ id: 'bar', type: 'bottom-bar', props: all, layout: {} }} context={{}} />
    </BehaviorSurfaceProvider>
  )
}

/** Whether the element (the bar's wrapper) is displayed: one rect or none. */
function displayed(shown: () => boolean): void {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
    () => (shown() ? [{ width: 375, height: 60 }] : []) as unknown as DOMRectList
  )
}

const rootVar = () => document.documentElement.style.getPropertyValue('--pw-bottom-bar-height')

describe('the bottom bar publishes its height only while it is displayed', () => {
  it('a displayed fixed bar sets the variable and the attribute', () => {
    displayed(() => true)
    mount()
    expect(rootVar()).toBe('60px')
    expect(document.documentElement.getAttribute('data-pw-bottom-bar-height')).toBe('60')
  })

  it('a bar hidden by the shell (md and up) leaves the variable unset', () => {
    displayed(() => false)
    mount()
    expect(rootVar()).toBe('')
    expect(document.documentElement.hasAttribute('data-pw-bottom-bar-height')).toBe(false)
  })

  it('crossing the breakpoint is rechecked on resize, both ways', () => {
    let shown = true
    displayed(() => shown)
    mount()
    expect(rootVar()).toBe('60px')
    shown = false
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(rootVar()).toBe('')
    shown = true
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(rootVar()).toBe('60px')
  })

  it('a static bar (an editor canvas) never sets it', () => {
    displayed(() => true)
    mount({ position: 'static' })
    expect(rootVar()).toBe('')
  })

  it('unmounting a displayed bar removes what it wrote', () => {
    displayed(() => true)
    const r = mount()
    expect(rootVar()).toBe('60px')
    r.unmount()
    expect(rootVar()).toBe('')
  })
})
