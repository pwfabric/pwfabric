/**
 * WCAG 2.4.11 Focus Not Obscured. A bar fixed to the screen's edge covers what
 * scrolls under it; the document keeps that much room (scroll-padding) when the
 * browser scrolls a focused element into view. Top: the sticky navbar publishes
 * its height (--pw-sticky-top-offset). Bottom: a displayed bottom bar, or an
 * app rail drawn as one on a phone, marks the document and the rule pads it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { BOTTOM_BAR_SCROLL_CSS } from '../atoms/lib/_shared-utils.js'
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
function block(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const Comp = C as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'x', type, props, layout: {} }} context={{ interactionMode: 'live', ...context }} />
    </BehaviorSurfaceProvider>
  )
}

describe('the rule', () => {
  it('pads the document bottom by the bar while one is shown', () => {
    expect(BOTTOM_BAR_SCROLL_CSS).toBe(
      ':root[data-pw-bottom-bar-height] { scroll-padding-bottom: calc(var(--pw-bottom-bar-height, 60px) + env(safe-area-inset-bottom, 0px) + 8px); }',
    )
  })
})

describe('the bars that cover the bottom draw it', () => {
  it('a fixed bottom bar draws the rule and, displayed, marks the document', () => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{ width: 375, height: 60 }] as unknown as DOMRectList)
    const { container } = render(block(BottomBarBlock, 'bottom-bar', { items: ITEMS }))
    expect(container.innerHTML).toContain(':root[data-pw-bottom-bar-height] { scroll-padding-bottom')
    expect(document.documentElement.getAttribute('data-pw-bottom-bar-height')).toBe('60')
  })

  it('a static bottom bar covers nothing and draws no rule', () => {
    expect(renderToString(block(BottomBarBlock, 'bottom-bar', { items: ITEMS, position: 'static' }))).not.toContain('scroll-padding-bottom')
  })

  it('an app rail carries its bottom bar for a phone and draws the rule; the side rail itself does not', () => {
    const html = renderToString(block(AppRailBlock, 'app-rail', { items: ITEMS }, { viewport: 'lg' }))
    expect(html).toContain('scroll-padding-bottom')
    expect(html).toContain('data-pw-shape="bottom-bar"')
    expect(html).toContain('data-pw-shape="side-rail"')
    // the same markup at every viewport: the media query picks the shape
    expect(renderToString(block(AppRailBlock, 'app-rail', { items: ITEMS }, { viewport: 'xs' }))).toBe(html)
  })
})

describe('the sticky navbar pads the top', () => {
  it('from the first frame, by its published height', () => {
    expect(renderToString(block(NavbarBlock, 'navbar', { logoText: 'A' }))).toContain('scroll-padding-top: var(--pw-sticky-top-offset, 64px)')
  })
})
