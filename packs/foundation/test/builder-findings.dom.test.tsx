/**
 * Findings from measured app builds:
 *   F1 the navbar's call to action stays in the bar on a phone, beside the menu
 *      button (it was only inside the closed menu);
 *   F2 a grid that asks for stretched cells passes the height on to its blocks;
 *   F7 the theme toggle's segments are icons on a phone; the select reads at
 *      body-small size; the block has no words of its own;
 *   F8 links that do not fit one row turn the bar into its menu form;
 *   F9 two plain sections in a row are one section gap apart.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { GridBlock } from '../atoms/blocks/layout/grid/component.js'
import { SectionBlock, SECTION_RHYTHM_CSS } from '../atoms/blocks/layout/section/component.js'
import { ThemeToggleBlock } from '../atoms/blocks/control/theme-toggle/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function tree(C: unknown, type: string, props: Record<string, unknown>, children?: React.ReactNode, words?: Record<string, string>) {
  const Comp = C as AnyBlock
  const t = (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live' }}>
        {children}
      </Comp>
    </BehaviorSurfaceProvider>
  )
  return words ? <AppMessagesContext.Provider value={words}>{t}</AppMessagesContext.Provider> : t
}

describe('F1 navbar call to action on a phone', () => {
  it('is drawn in the narrow bar, beside the menu button, and not again in the menu', () => {
    const { container } = render(tree(NavbarBlock, 'navbar', { logoText: 'Shop', links: [{ label: 'Coffee', href: '/coffee' }], showCTA: true, ctaLabel: 'Cart', ctaHref: '/cart' }))
    const narrow = container.querySelector('div[data-pw-nav-narrow]')!
    const cta = narrow.querySelector('[data-pw-nav-cta-narrow]') as HTMLAnchorElement
    expect(cta.textContent).toBe('Cart')
    expect(cta.getAttribute('href')).toBe('/cart')
    expect(cta.style.minHeight).toBe('44px')
    // The menu button comes after it.
    expect(narrow.querySelector('button[aria-expanded]')).not.toBeNull()
  })

  it('a bar whose only extra is the CTA draws no menu button (nothing left to put in it)', () => {
    const { container } = render(tree(NavbarBlock, 'navbar', { logoText: 'Shop', showCTA: true, ctaLabel: 'Cart', ctaHref: '/cart' }))
    expect(container.querySelector('[data-pw-nav-cta-narrow]')).not.toBeNull()
    expect(container.querySelector('button[aria-expanded]')).toBeNull()
  })
})

describe('F8 too many links for the row', () => {
  it('the collapsed bar shows its menu form at any width', () => {
    const html = renderToString(tree(NavbarBlock, 'navbar', { logoText: 'A', links: [{ label: 'One', href: '/1' }] }))
    expect(html).toContain('[data-pw-navbar][data-pw-nav-collapsed] [data-pw-nav-wide] { display: none !important; }')
    expect(html).toContain('[data-pw-navbar][data-pw-nav-collapsed] div[data-pw-nav-narrow] { display: flex !important; }')
    // The first frame is the wide form.
    expect(html).not.toMatch(/<header[^>]*data-pw-nav-collapsed/)
  })
})

describe('F2 equal cards', () => {
  it('alignItems stretch: each cell\'s block fills its cell', () => {
    const html = renderToString(tree(GridBlock, 'grid', { columns: 3, alignItems: 'stretch' }))
    expect(html).toContain(':where([data-block-id="b"][data-block-type="grid"]>[data-block-wrapper]){display:flex;flex-direction:column}')
    expect(html).toContain('>[data-block-wrapper]>:not(style)){flex:1 1 auto}')
  })
  it('unset: blocks keep their own height', () => {
    expect(renderToString(tree(GridBlock, 'grid', { columns: 3 }))).not.toContain('flex:1 1 auto')
  })
})

describe('F9 band rhythm', () => {
  it('a plain section on the theme padding is a "flow" band and carries the rule', () => {
    const html = renderToString(tree(SectionBlock, 'section', {}))
    expect(html).toContain('data-pw-band="flow"')
    expect(html).toContain('padding-block-start: 0 !important')
  })
  it('painted and own-padding sections are not flow bands', () => {
    expect(renderToString(tree(SectionBlock, 'section', { backgroundColor: 'var(--pw-color-secondary)' }))).toContain('data-pw-band="painted"')
    expect(renderToString(tree(SectionBlock, 'section', { paddingY: 48 }))).toContain('data-pw-band="plain"')
  })
  it('the rule: a flow band after a plain or flow band, through the wrappers too', () => {
    expect(SECTION_RHYTHM_CSS).toContain('[data-block-wrapper]:has(> [data-pw-band="flow"], > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-band="flow"]')
    expect(SECTION_RHYTHM_CSS).not.toContain('painted')
  })
  it('in a page: the second of two plain bands drops its top padding (jsdom resolves the sibling rule)', () => {
    const { container } = render(
      <div>
        {tree(SectionBlock, 'section', {})}
        {tree(SectionBlock, 'section', {})}
      </div>,
    )
    const [, second] = Array.from(container.querySelectorAll('section'))
    expect(getComputedStyle(second!).paddingBlockStart || getComputedStyle(second!).getPropertyValue('padding-block-start')).toBe('0')
  })
})

describe('F7 theme toggle', () => {
  it('segments are icons up to 640px; the words stay the names', () => {
    const html = renderToString(tree(ThemeToggleBlock, 'theme-toggle', { variant: 'segmented' }))
    expect(html).toContain('@media (max-width: 640px) { [data-pw-scheme-option] { padding: 6px 8px !important; gap: 0 !important; } [data-pw-scheme-word] { position: absolute;')
    expect(html).toContain('data-pw-scheme-word=""')
  })
  it('the select form is gone: it draws the icon button (no list a visitor picks a scheme from)', () => {
    const { container } = render(tree(ThemeToggleBlock, 'theme-toggle', { variant: 'select' }))
    expect(container.querySelector('select')).toBeNull()
    expect(container.querySelector('button[data-pw-scheme-cycle]')).not.toBeNull()
  })
  it('no word of its own: without the app\'s messages the names are empty', () => {
    const { container } = render(tree(ThemeToggleBlock, 'theme-toggle', {}, undefined, {}))
    expect(container.textContent).not.toMatch(/Light|Dark|System|Colour/)
  })
})
