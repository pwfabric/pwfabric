/**
 * Foundation 3.7.0: navbar `menuChildren`.
 *
 * A child of the bar named in `menuChildren` (by block id) belongs to the menu:
 * on a wide screen it is drawn in the links row, right after the links; in the
 * narrow form (below 768px, or collapsed at any width) it leaves the bar and is
 * drawn in the drawer after the links. It is drawn once, in one place at a time.
 * Children not named stay in the bar's own slot; unset, nothing moves.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { LanguageSwitchBlock } from '../atoms/blocks/control/language-switch/component.js'
import { applied } from '../../test-support/applied-props.js'
import { phoneViewport } from '../../test-support/viewport.js'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type AnyBlock = React.FC<Record<string, unknown>>
const HERE = dirname(fileURLToPath(import.meta.url))

const context = {
  interactionMode: 'live',
  locale: 'en',
  locales: ['en', 'tr'],
  alternates: { en: '/en/about', tr: '/tr/hakkinda' },
}

/** The children as the engine hands them over: each keyed by its block id. */
function kids(): React.ReactElement[] {
  const Lang = LanguageSwitchBlock as unknown as AnyBlock
  const lp = { separator: 'none' }
  return [
    <Lang key="lang" props={applied('language-switch', lp)} block={{ id: 'lang', type: 'language-switch', props: lp, layout: {} }} context={context} />,
    <button key="theme" type="button" data-testid="theme">Theme</button>,
  ]
}

const base = {
  logoText: 'Studio',
  logoHref: '/',
  activeHref: '/about',
  links: [
    { label: 'Home', href: '/' },
    { label: 'About', href: '/about' },
  ],
  account: { state: 'signed-in', name: 'Ada' },
}

function tree(props: Record<string, unknown>, children: React.ReactNode = kids()): React.ReactElement {
  const Comp = NavbarBlock as unknown as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', props)} block={{ id: 'nav', type: 'navbar', props, layout: {} }} context={context}>
        {children}
      </Comp>
    </BehaviorSurfaceProvider>
  )
}

const langSwitches = (root: ParentNode) => root.querySelectorAll('nav[data-block-type="language-switch"]')
const menuButton = (root: ParentNode) => root.querySelector('button[aria-controls="nav-menu"]') as HTMLButtonElement

describe('navbar menuChildren: default unchanged', () => {
  it('unset, every child stays in the bar slot, as before', () => {
    const { container } = render(tree(base))
    const slot = container.querySelector('[data-pw-nav-children]') as HTMLElement
    expect(slot).not.toBeNull()
    expect(langSwitches(slot)).toHaveLength(1)
    expect(slot.querySelector('[data-testid="theme"]')).not.toBeNull()
    expect(container.querySelector('[data-pw-nav-menu-children]')).toBeNull()
  })

  it('unset, an empty list and an id no child has draw the same markup', () => {
    const html = renderToString(tree(base))
    expect(renderToString(tree({ ...base, menuChildren: [] }))).toBe(html)
    expect(renderToString(tree({ ...base, menuChildren: ['nobody'] }))).toBe(html)
  })

  it('a bar with no children and no menuChildren draws no slot', () => {
    const { container } = render(tree(base, null))
    expect(container.querySelector('[data-pw-nav-children]')).toBeNull()
    expect(container.querySelector('[data-pw-nav-menu-children]')).toBeNull()
  })
})

describe('navbar menuChildren: wide screen', () => {
  it('a named child is drawn in the links row, right after the links; the rest stay in the bar', () => {
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    const row = container.querySelector('nav[data-pw-nav-wide]') as HTMLElement
    const last = row.lastElementChild as HTMLElement
    expect(last.getAttribute('data-pw-nav-menu-place')).toBe('row')
    expect(langSwitches(last)).toHaveLength(1)
    // Spaced like the links (the row's own 24px), on their line.
    expect(last.style.display).toBe('flex')
    expect(last.style.alignItems).toBe('center')
    expect(last.style.gap).toBe('24px')
    // Per child: the theme toggle and the account are where they were.
    const bar = container.querySelector('[data-pw-nav-children]') as HTMLElement
    expect(bar.querySelector('[data-testid="theme"]')).not.toBeNull()
    expect(langSwitches(bar)).toHaveLength(0)
    expect(container.querySelector('div[data-pw-nav-narrow] button[aria-haspopup]')).not.toBeNull()
  })

  it('every child named: no bar slot is drawn', () => {
    const { container } = render(tree({ ...base, menuChildren: ['lang', 'theme'] }))
    expect(container.querySelector('[data-pw-nav-children]')).toBeNull()
    const row = container.querySelector('[data-pw-nav-menu-place="row"]') as HTMLElement
    expect(langSwitches(row)).toHaveLength(1)
    expect(row.querySelector('[data-testid="theme"]')).not.toBeNull()
  })

  it('the row slot is part of the wide form, so it is hidden below 768px and when the bar is collapsed', () => {
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    const row = container.querySelector('[data-pw-nav-menu-place="row"]') as HTMLElement
    expect(row.closest('[data-pw-nav-wide]')).not.toBeNull()
    const html = renderToString(tree({ ...base, menuChildren: ['lang'] })).replace(/&gt;/g, '>')
    expect(html).toContain('@media (max-width: 767.98px) { [data-pw-navbar] { flex-wrap: wrap; } [data-pw-nav-wide] { display: none !important; } }')
    expect(html).toContain('[data-pw-navbar][data-pw-nav-collapsed] [data-pw-nav-wide] { display: none !important; }')
  })

  it('a bar with no links still draws a named child in the wide form, and gets a menu for the phone', () => {
    const { container } = render(tree({ ...base, links: [], menuChildren: ['lang'] }))
    const row = container.querySelector('[data-pw-nav-menu-place="row"]') as HTMLElement
    expect(row.hasAttribute('data-pw-nav-wide')).toBe(true)
    expect(langSwitches(row)).toHaveLength(1)
    expect(menuButton(container)).not.toBeNull()
  })
})

describe('navbar menuChildren: the drawer (narrow form)', () => {
  it('opening the menu moves the child into the drawer, after the links, under a rule; one instance at a time', () => {
    phoneViewport()
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    fireEvent.click(menuButton(container))
    expect(langSwitches(container)).toHaveLength(1)
    const drawer = container.querySelector('#nav-menu') as HTMLElement
    const slot = drawer.querySelector('[data-pw-nav-menu-place="drawer"]') as HTMLElement
    expect(slot).not.toBeNull()
    expect(langSwitches(slot)).toHaveLength(1)
    expect(container.querySelector('[data-pw-nav-menu-place="row"]')).toBeNull()
    // After the links: every drawer link comes before the slot.
    const anchors = Array.from(drawer.querySelectorAll('a'))
    const about = anchors.find((a) => a.textContent === 'About') as HTMLElement
    expect(about.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(slot.style.borderTop).toContain('1px solid')
    // 44px touch targets.
    expect(slot.style.minHeight).toBe('44px')
    expect(slot.querySelector('style')?.textContent).toContain(':is(a, button) { min-height: 44px; }')
    // The theme toggle was not named: it stays in the bar.
    expect(drawer.querySelector('[data-testid="theme"]')).toBeNull()
  })

  it('the drawer keeps the current-page mark and the switch keeps hreflang, lang and aria-current', () => {
    phoneViewport()
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    fireEvent.click(menuButton(container))
    const drawer = container.querySelector('#nav-menu') as HTMLElement
    const about = Array.from(drawer.querySelectorAll('a')).find((a) => a.textContent === 'About') as HTMLElement
    expect(about.getAttribute('aria-current')).toBe('page')
    const slot = drawer.querySelector('[data-pw-nav-menu-place="drawer"]') as HTMLElement
    const en = slot.querySelector('a[hreflang="en"]') as HTMLAnchorElement
    const tr = slot.querySelector('a[hreflang="tr"]') as HTMLAnchorElement
    expect(en.getAttribute('lang')).toBe('en')
    expect(en.getAttribute('aria-current')).toBe('page')
    expect(tr.getAttribute('href')).toBe('/tr/hakkinda')
    expect(tr.hasAttribute('aria-current')).toBe(false)
  })

  it('Escape closes the drawer, hands focus back to the button and the child returns to the row', () => {
    phoneViewport()
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    const button = menuButton(container)
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.activeElement).toBe(button)
    expect(container.querySelector('[data-pw-nav-menu-place="drawer"]')).toBeNull()
    expect(langSwitches(container.querySelector('[data-pw-nav-menu-place="row"]') as HTMLElement)).toHaveLength(1)
    expect(langSwitches(container)).toHaveLength(1)
  })

  it('without links the drawer draws the child with no rule above it', () => {
    phoneViewport()
    const { container } = render(tree({ ...base, links: [], menuChildren: ['lang'] }))
    fireEvent.click(menuButton(container))
    const slot = container.querySelector('[data-pw-nav-menu-place="drawer"]') as HTMLElement
    expect(slot.style.borderTop).toBe('')
    expect(langSwitches(container)).toHaveLength(1)
  })

  it('an open drawer is closed when the bar widens to its row form, and the child comes back to the row', () => {
    let listener: (() => void) | undefined
    const mq = { matches: false, addEventListener: (_: string, fn: () => void) => { listener = fn }, removeEventListener: () => { listener = undefined } }
    vi.stubGlobal('matchMedia', () => mq)
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    fireEvent.click(menuButton(container))
    expect(container.querySelector('[data-pw-nav-menu-place="drawer"]')).not.toBeNull()
    mq.matches = true
    act(() => listener?.())
    expect(container.querySelector('[data-pw-nav-menu-place="drawer"]')).toBeNull()
    expect(langSwitches(container.querySelector('[data-pw-nav-menu-place="row"]') as HTMLElement)).toHaveLength(1)
  })

  it('collapsed at any width (too many links for the row): the child goes to the drawer there too', () => {
    // A 1440px bar whose row overflows: the bar draws its narrow form.
    vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb() } disconnect() {} })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440)
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(1600)
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    // Wide screen: an open drawer is not closed while the bar is collapsed.
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const { container } = render(tree({ ...base, menuChildren: ['lang'] }))
    const header = container.querySelector('header[data-pw-navbar]') as HTMLElement
    expect(header.hasAttribute('data-pw-nav-collapsed')).toBe(true)
    fireEvent.click(menuButton(container))
    const slot = container.querySelector('#nav-menu [data-pw-nav-menu-place="drawer"]') as HTMLElement
    expect(slot).not.toBeNull()
    expect(langSwitches(container)).toHaveLength(1)
  })
})

describe('navbar menuChildren: first frame', () => {
  it('server and client draw the same: hydration without a mismatch', async () => {
    const el = tree({ ...base, menuChildren: ['lang'] })
    const html = renderToString(el)
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.appendChild(host)
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...a) => errors.push(a))
    await act(async () => {
      hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) })
    })
    spy.mockRestore()
    expect(errors).toEqual([])
    expect(langSwitches(host)).toHaveLength(1)
    expect(host.querySelector('[data-pw-nav-menu-place="row"]')).not.toBeNull()
    host.remove()
  })
})

describe('navbar menuChildren: manifest', () => {
  it('declares the prop with its schema and teaches when to use it', () => {
    const m = JSON.parse(readFileSync(join(HERE, '..', 'atoms', 'blocks', 'layout', 'navbar', 'manifest.json'), 'utf8')) as {
      knowledge: { implementation: string; useCases: string[] }
      definition: { props: { name: string; description?: string; jsonSchema?: unknown; default?: unknown }[] }
    }
    const prop = m.definition.props.find((x) => x.name === 'menuChildren')
    expect(prop?.jsonSchema).toEqual({ type: 'array', items: { type: 'string' } })
    expect(prop?.default).toEqual([])
    expect(prop?.description).toMatch(/768px/)
    expect(m.knowledge.implementation).toContain('MENU CHILDREN')
    expect(m.knowledge.useCases.some((u) => u.includes('menuChildren'))).toBe(true)
  })
})

/** The marketing props left the navbar (5.0): a marketing header is a composition (pattern navbar-marketing). */
describe('navbar: a plain navigation block', () => {
  const REMOVED = ['showCTA', 'ctaLabel', 'ctaHref', 'narrowCta', 'secondaryCtaLabel', 'secondaryCtaHref', 'socialLinks', 'secondaryLogoText', 'logoTagline', 'rightInfo']

  it('the manifest declares none of the marketing props, says what replaces them and names no other pack', () => {
    const m = JSON.parse(readFileSync(join(HERE, '..', 'atoms', 'blocks', 'layout', 'navbar', 'manifest.json'), 'utf8')) as {
      knowledge: { purpose: string }
      definition: { props: { name: string }[]; defaultProps: Record<string, unknown> }
    }
    const names = m.definition.props.map((x) => x.name)
    for (const r of REMOVED) {
      expect(names, r).not.toContain(r)
      expect(Object.keys(m.definition.defaultProps), r).not.toContain(r)
    }
    expect(m.knowledge.purpose).toContain('this navbar with button and link children')
    expect(m.knowledge.purpose).not.toMatch(/@pwpack\/|PhiWebs/)
  })

  it('a receipt that still sets them draws none of them', () => {
    const old = { logoText: 'X', showCTA: true, ctaLabel: 'Go', ctaHref: '/go', secondaryCtaLabel: 'Log in', logoTagline: 'Docs', secondaryLogoText: 'Co', socialLinks: [{ icon: 'globe', href: '/g' }], rightInfo: [{ value: '24°C' }], narrowCta: 'menu' }
    const html = renderToString(tree(old, null))
    for (const word of ['Go', 'Log in', 'Docs', 'Co', '24°C']) expect(html).not.toContain(`>${word}<`)
    expect(html).not.toContain('href="/g"')
    // Nothing for the drawer: no menu button.
    expect(html).not.toContain('aria-controls="nav-menu"')
  })
})
