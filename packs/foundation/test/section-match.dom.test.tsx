/**
 * A navigation item with `match: "prefix"` marks its SECTION on every page
 * below it ("/guides" on "/guides/records"), so one shared layout marks where
 * the visitor is on nested pages. aria-current="page" stays on the exact page;
 * the section has its own, lighter mark (`data-pw-current="section"`).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { routeState } from '../atoms/lib/_shared-account-menu.js'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { SidebarBlock } from '../atoms/blocks/layout/sidebar/component.js'
import { applied } from '../../test-support/applied-props.js'
import { phoneViewport } from '../../test-support/viewport.js'

afterEach(() => cleanup())

function mount(C: unknown, id: string, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}): void {
  const Comp = C as React.FC<Record<string, unknown>>
  render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live', ...context }} />
    </BehaviorSurfaceProvider>,
  )
}

describe('routeState', () => {
  it('exact by default; prefix marks pages below, never siblings or the root', () => {
    expect(routeState('/guides', '/guides')).toBe('page')
    expect(routeState('/guides', '/guides/records')).toBeNull()
    expect(routeState('/guides', '/guides/records', 'prefix')).toBe('section')
    expect(routeState('/guides/', '#/guides/records/x', 'prefix')).toBe('section')
    expect(routeState('/guides', '/guidesextra', 'prefix')).toBeNull()
    expect(routeState('/', '/guides', 'prefix')).toBeNull()
    expect(routeState('/guides', '/guides', 'prefix')).toBe('page')
  })
})

const LINKS = [
  { label: 'Home', href: '/' },
  { label: 'Guides', href: '/guides', match: 'prefix' },
  { label: 'Blog', href: '/blog' },
]

describe('navbar', () => {
  it('a prefix link marks its section, without aria-current, in the bar and the drawer', () => {
    phoneViewport()
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS, activeHref: '/guides/records' })
    const marked = [...document.querySelectorAll('[data-pw-current]')]
    expect(marked.length).toBeGreaterThan(0)
    expect(marked.every((a) => a.textContent === 'Guides' && a.getAttribute('data-pw-current') === 'section')).toBe(true)
    expect(document.querySelector('[aria-current="page"]')).toBeNull()
    const bar = document.querySelector('nav[data-pw-nav-wide] [data-pw-current="section"]') as HTMLElement
    expect(bar.style.textDecorationThickness).toBe('1px')
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(document.querySelector('#nav-menu [data-pw-current="section"]')?.textContent).toBe('Guides')
  })

  it('on its own page the link is the page: aria-current and the full mark', () => {
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS, activeHref: '/guides' })
    const page = document.querySelector('nav[data-pw-nav-wide] [aria-current="page"]') as HTMLElement
    expect(page.textContent).toBe('Guides')
    expect(page.style.textDecorationThickness).toBe('2px')
  })

  it('an exact link (the default) marks nothing on a nested page', () => {
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS, activeHref: '/blog/launch' })
    expect(document.querySelector('[data-pw-current]')).toBeNull()
  })
})

describe('app-rail and bottom-bar', () => {
  const items = [
    { label: 'Home', href: '/', icon: 'home' },
    { label: 'Records', href: '/records', icon: 'file', match: 'prefix' },
  ]
  it.each([
    ['app-rail', AppRailBlock],
    ['bottom-bar', BottomBarBlock],
  ])('%s marks the section of a nested page, aria-current only on the exact page', (type, C) => {
    mount(C, type, type, { items, activeHref: '/records/42' })
    const records = screen.getAllByRole('link', { name: 'Records' })[0]!
    expect(records.getAttribute('data-pw-current')).toBe('section')
    expect(records.getAttribute('aria-current')).toBeNull()
    expect(records.style.fontWeight).toBe('500')
    cleanup()
    mount(C, type, type, { items, activeHref: '/records' })
    const exact = screen.getAllByRole('link', { name: 'Records' })[0]!
    expect(exact.getAttribute('aria-current')).toBe('page')
    expect(exact.style.fontWeight).toBe('600')
  })
})

describe('sidebar', () => {
  it('a prefix entry marks its section and opens its group; the exact page keeps aria-current', () => {
    const items = [{ label: 'Guides', children: [{ label: 'Records', href: '/guides/records', match: 'prefix' }] }]
    mount(SidebarBlock, 'sb', 'sidebar', { navLabel: 'Docs', items, activeHref: '/guides/records/import' })
    const records = screen.getByRole('link', { name: 'Records' })
    expect(records.getAttribute('data-pw-current')).toBe('section')
    expect(records.getAttribute('aria-current')).toBeNull()
    expect(screen.getByRole('button', { name: 'Guides' }).getAttribute('aria-expanded')).toBe('true')
  })
})

/**
 * The root link marks only the root page. With no base path `/` already was
 * never a prefix; under a base path the host writes it `/shop/`, which as a
 * prefix link marked every page of the app (a builder saw it underlined on
 * /product). The navbar reads the app's root from context.appHref('/').
 */
describe('navbar: the root is active only on the root page', () => {
  const shop = { appHref: (path: string) => `/shop${path}` }
  const LINKS_UNDER_BASE = [
    { label: 'Home', href: '/shop/', match: 'prefix' },
    { label: 'Guides', href: '/shop/guides', match: 'prefix' },
  ]
  const marked = (): string[] => [...document.querySelectorAll('nav[data-pw-nav-wide] [data-pw-current], nav[data-pw-nav-wide] [aria-current="page"]')].map((a) => a.textContent ?? '')

  it('"/" is not marked on /product, as exact or as prefix', () => {
    mount(NavbarBlock, 'nav', 'navbar', { links: [{ label: 'Home', href: '/' }, { label: 'Product', href: '/product' }], activeHref: '/product' })
    expect(marked()).toEqual(['Product'])
    cleanup()
    mount(NavbarBlock, 'nav', 'navbar', { links: [{ label: 'Home', href: '/', match: 'prefix' }], activeHref: '/product' })
    expect(marked()).toEqual([])
  })

  it('under a base path the root link is not a prefix of every page; other prefix links still are', () => {
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS_UNDER_BASE, activeHref: '/shop/guides/sizes' }, shop)
    expect(marked()).toEqual(['Guides'])
    cleanup()
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS_UNDER_BASE, activeHref: '/shop/product' }, shop)
    expect(marked()).toEqual([])
  })

  it('on the root page the root link is the page', () => {
    mount(NavbarBlock, 'nav', 'navbar', { links: LINKS_UNDER_BASE, activeHref: '/shop/' }, shop)
    expect(marked()).toEqual(['Home'])
  })

  it('routeState takes the root as never-a-prefix', () => {
    expect(routeState('/shop/', '/shop/product', 'prefix', '/shop')).toBeNull()
    expect(routeState('/shop/guides', '/shop/guides/x', 'prefix', '/shop')).toBe('section')
    expect(routeState('/shop/', '/shop/', 'prefix', '/shop')).toBe('page')
  })
})

/** The same root rule in the rail, the bottom bar (and the rail drawn as one) and the sidebar. */
describe('rail, bottom bar and sidebar: the root under a base path is active only on the root page', () => {
  const shop = { appHref: (path: string) => `/shop${path}` }
  const items = [
    { label: 'Home', href: '/shop/', icon: 'home', match: 'prefix' },
    { label: 'Records', href: '/shop/records', icon: 'file', match: 'prefix' },
  ]
  const markedLinks = (): string[] =>
    [...document.querySelectorAll('[data-pw-current], [aria-current="page"]')].map((a) => (a.textContent ?? '').trim())

  it.each([
    ['app-rail', AppRailBlock, {}],
    ['app-rail as a bottom bar (xs)', AppRailBlock, { viewport: 'xs' }],
    ['bottom-bar', BottomBarBlock, {}],
  ] as const)('%s', (_name, C, extra) => {
    const type = C === AppRailBlock ? 'app-rail' : 'bottom-bar'
    mount(C, type, type, { items, activeHref: '/shop/product' }, { ...shop, ...extra })
    expect(markedLinks()).toEqual([])
    cleanup()
    mount(C, type, type, { items, activeHref: '/shop/records/42' }, { ...shop, ...extra })
    expect(new Set(markedLinks())).toEqual(new Set(['Records']))
    cleanup()
    mount(C, type, type, { items, activeHref: '/shop/' }, { ...shop, ...extra })
    expect(new Set(markedLinks())).toEqual(new Set(['Home']))
  })

  it('sidebar', () => {
    const tree = [
      { label: 'Home', href: '/shop/', match: 'prefix' },
      { label: 'Guides', href: '/shop/guides', match: 'prefix' },
    ]
    mount(SidebarBlock, 'side', 'sidebar', { items: tree, activeHref: '/shop/product' }, shop)
    expect(markedLinks()).toEqual([])
    cleanup()
    mount(SidebarBlock, 'side', 'sidebar', { items: tree, activeHref: '/shop/guides/deploy' }, shop)
    expect(markedLinks()).toEqual(['Guides'])
  })
})
