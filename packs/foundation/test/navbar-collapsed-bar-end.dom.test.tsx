/**
 * Foundation 3.7.1: a bar collapsed on a wide screen (the links do not fit one
 * row, at 768px or more) keeps its call to action and menu button at its end.
 *
 * The closed menu's <nav> was forced to `display: block` in the collapsed
 * form, so it was an empty third flex item at the bar's end and the bar's
 * space-between put the button group in the middle (265–354px short of the
 * end on a site at 768–920px). Closed, it now draws no box (as on a phone);
 * open, it is the full-width row of the drawer.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type AnyBlock = React.FC<Record<string, unknown>>
const props = {
  logoText: 'Studio',
  logoHref: '/',
  links: ['Services', 'Work', 'About', 'Journal', 'Events', 'Contact'].map((label) => ({ label, href: `/${label.toLowerCase()}` })),
  showCTA: true,
  ctaLabel: 'Get a quote',
  ctaHref: '/quote',
}

function tree(): React.ReactElement {
  const Comp = NavbarBlock as unknown as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', props)} block={{ id: 'nav', type: 'navbar', props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}

/** An 840px bar whose links row overflows: the bar draws its narrow form there. */
function collapsedAt840(): void {
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb() } disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(840)
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(1000)
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
}

describe('navbar collapsed on a wide screen: the button group ends the bar', () => {
  it('closed, the menu nav draws no box: the CTA and menu-button group is the last flex item', () => {
    collapsedAt840()
    const { container } = render(tree())
    const header = container.querySelector('header[data-pw-navbar]') as HTMLElement
    expect(header.hasAttribute('data-pw-nav-collapsed')).toBe(true)
    const nav = header.querySelector('nav[data-pw-nav-narrow]') as HTMLElement
    expect(nav.hasAttribute('data-pw-nav-open')).toBe(false)
    expect(getComputedStyle(nav).display).toBe('contents')
    // The flex items that draw a box, in order: the last is the button group.
    const boxes = Array.from(header.children).filter((n) => !['STYLE'].includes(n.tagName) && getComputedStyle(n).display !== 'none' && getComputedStyle(n).display !== 'contents')
    const group = header.querySelector('div[data-pw-nav-narrow]') as HTMLElement
    expect(boxes[boxes.length - 1]).toBe(group)
    expect(group.querySelector('[data-pw-nav-cta-narrow]')).not.toBeNull()
    expect(group.querySelector('button[aria-controls="nav-menu"]')).not.toBeNull()
  })

  it('open, the menu nav is a block: the drawer row under the bar', () => {
    collapsedAt840()
    const { container } = render(tree())
    fireEvent.click(container.querySelector('button[aria-controls="nav-menu"]') as HTMLElement)
    const nav = container.querySelector('nav[data-pw-nav-narrow]') as HTMLElement
    expect(nav.hasAttribute('data-pw-nav-open')).toBe(true)
    expect(getComputedStyle(nav).display).toBe('block')
    expect(nav.style.width).toBe('100%')
  })

  it('the rule: block only with the drawer open, never on a closed collapsed bar', () => {
    const html = renderToString(tree()).replace(/&gt;/g, '>')
    expect(html).toContain('[data-pw-navbar][data-pw-nav-collapsed] nav[data-pw-nav-narrow] { display: contents !important; }')
    expect(html).toContain('[data-pw-navbar][data-pw-nav-collapsed] nav[data-pw-nav-narrow][data-pw-nav-open] { display: block !important; }')
    expect(html).not.toContain('nav[data-pw-nav-narrow] { display: block !important; }')
    // The first frame is closed: no open mark on the server.
    expect(html).not.toMatch(/<nav[^>]*data-pw-nav-open/)
  })
})
