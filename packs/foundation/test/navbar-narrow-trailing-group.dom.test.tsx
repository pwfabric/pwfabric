/**
 * Foundation 3.7.2: in the narrow form (below 768px, or collapsed at any
 * width) the bar ends with one group: the children placed in the bar (those not
 * in menuChildren), the call to action and the menu button sit together at the
 * inline end.
 *
 * With the bar's space-between alone, a children slot between the brand and
 * the menu button floated mid-bar: 174px from the menu button at 700px, 185px
 * on a bar collapsed at 768px. The first item of the group now takes the free
 * space (margin-inline-start: auto), the next keeps the group's 12px. The
 * layout itself is measured in a browser (jsdom draws no boxes); these tests
 * hold the rules and the order of the items they rely on.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type AnyBlock = React.FC<Record<string, unknown>>
const links = ['Features', 'Pricing', 'Documentation'].map((label) => ({ label, href: `/${label.toLowerCase()}` }))
const cta = { showCTA: true, ctaLabel: 'Get a quote', ctaHref: '/quote' }

/** The bar with a child it keeps (two account buttons) and, optionally, a child in the menu. */
function tree(extra: Record<string, unknown>, withChild: boolean): React.ReactElement {
  const Comp = NavbarBlock as unknown as AnyBlock
  const props = { logoText: 'Studio', logoHref: '/', links, menuChildren: ['lang'], ...extra }
  const kids = withChild
    ? [
        <nav key="lang" data-testid="lang" aria-label="Language"><a href="/tr/">Türkçe</a></nav>,
        <div key="acts" data-testid="acts"><a href="/sign-in">Sign in</a><a href="/plans">Choose a plan</a></div>,
      ]
    : null
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', props)} block={{ id: 'nav', type: 'navbar', props, layout: {} }} context={{ interactionMode: 'live' }}>
        {kids}
      </Comp>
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

const css = (): string => renderToString(tree({}, true)).replace(/&gt;/g, '>')

describe('navbar narrow form: one trailing group at the inline end', () => {
  for (const scope of ['[data-pw-navbar]', '[data-pw-navbar][data-pw-nav-collapsed]']) {
    it(`${scope === '[data-pw-navbar]' ? 'below 768px' : 'collapsed at any width'}: the group's first item takes the free space, the next keeps 12px`, () => {
      const out = css()
      expect(out).toContain(`${scope} > [data-pw-nav-children], ${scope} > div[data-pw-nav-narrow] { margin-inline-start: auto !important; }`)
      expect(out).toContain(`${scope} > [data-pw-nav-children] ~ div[data-pw-nav-narrow] { margin-inline-start: 12px !important; }`)
    })
  }

  it('the below-768px rules sit inside the narrow media query, so a wide bar is untouched', () => {
    const out = css()
    expect(out).toContain('@media (max-width: 767.98px) { [data-pw-navbar] > [data-pw-nav-children], [data-pw-navbar] > div[data-pw-nav-narrow] { margin-inline-start: auto !important; }')
    expect(out).not.toMatch(/@media \(min-width: 768px\) \{[^}]*data-pw-nav-children[^}]*margin-inline-start/)
  })

  const cases = [
    { name: 'bar children only', extra: {}, child: true },
    { name: 'bar children and a call to action', extra: cta, child: true },
    { name: 'a call to action only (the 3.7.1 case)', extra: cta, child: false },
  ]
  for (const c of cases) {
    it(`collapsed with ${c.name}: the trailing items are adjacent and nothing that draws a box follows them`, () => {
      collapsedAt840()
      const { container } = render(tree(c.extra, c.child))
      const header = container.querySelector('header[data-pw-navbar]') as HTMLElement
      expect(header.hasAttribute('data-pw-nav-collapsed')).toBe(true)
      const items = Array.from(header.children).filter((n) => n.tagName !== 'STYLE')
      const group = header.querySelector(':scope > div[data-pw-nav-narrow]') as HTMLElement
      const slot = header.querySelector(':scope > [data-pw-nav-children]')
      if (c.child) {
        // The slot comes right before the button group: the `~` rule gives the group 12px, the slot the auto margin.
        expect(slot).not.toBeNull()
        expect(slot!.nextElementSibling).toBe(group)
        expect(slot!.querySelector('[data-testid="acts"]')).not.toBeNull()
        // The child named in menuChildren is not in the bar.
        expect(slot!.querySelector('[data-testid="lang"]')).toBeNull()
      } else {
        expect(slot).toBeNull()
      }
      // After the button group comes only the closed menu nav, which draws no box.
      const after = items.slice(items.indexOf(group) + 1)
      expect(after.map((n) => `${n.tagName}:${n.hasAttribute('data-pw-nav-narrow')}:${n.hasAttribute('data-pw-nav-open')}`)).toEqual(['NAV:true:false'])
      expect(group.querySelector('button[aria-controls="nav-menu"]')).not.toBeNull()
      expect(group.querySelector('[data-pw-nav-cta-narrow]') !== null).toBe('showCTA' in c.extra)
    })
  }
})
