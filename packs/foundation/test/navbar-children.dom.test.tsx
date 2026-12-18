/**
 * A language switch (or a theme toggle) placed in the navbar sits inside the
 * bar's band, at every width: the bar draws its children in the band, once,
 * after its own cluster. Placed beside the bar, the row drew as a band of its
 * own under it.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

const HERE = dirname(fileURLToPath(import.meta.url))

const manifest = (path: string): { definition: { canHaveChildren: boolean; traits?: string[]; allowedChildTraits?: string[] } } =>
  JSON.parse(readFileSync(join(HERE, '..', 'atoms', 'blocks', ...path.split('/'), 'manifest.json'), 'utf8'))

function bar(children?: React.ReactNode): React.ReactElement {
  const Comp = NavbarBlock as unknown as React.FC<Record<string, unknown>>
  const p = { logoText: 'Studio', links: [{ label: 'Work', href: '/work' }] }
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', p)} block={{ id: 'nav', type: 'navbar', props: p, layout: {} }} context={{ interactionMode: 'live' }}>
        {children}
      </Comp>
    </BehaviorSurfaceProvider>
  )
}

describe('navbar: children sit in the band', () => {
  it('draws a child inside the header, once, beside the bar’s own controls', () => {
    const { container } = render(bar(<nav data-testid="langs" aria-label="Language"><a href="/de/">Deutsch</a></nav>))
    const header = container.querySelector('header[data-pw-navbar]') as HTMLElement
    const placed = container.querySelectorAll('[data-testid="langs"]')
    expect(placed).toHaveLength(1)
    expect(header.contains(placed[0] as Node)).toBe(true)
    // Not in a form the other width hides: shown on a phone and on a wide screen.
    const slot = (placed[0] as HTMLElement).parentElement as HTMLElement
    expect(slot.hasAttribute('data-pw-nav-wide')).toBe(false)
    expect(slot.hasAttribute('data-pw-nav-narrow')).toBe(false)
    expect(slot.style.display).toBe('flex')
    expect(slot.style.alignItems).toBe('center')
    // A gap from the bar's own call to action: without it the button touched the first language.
    expect(slot.style.marginInlineStart).toBe('16px')
  })

  it('draws no slot when nothing is placed in it', () => {
    const { container } = render(bar())
    expect(container.querySelector('[data-pw-nav-children]')).toBeNull()
  })

  it('takes the language switch and the theme toggle (nav-utility), and a button or link (nav-action: a call to action, a social link) as children, and nothing else', () => {
    const nav = manifest('layout/navbar').definition
    expect(nav.canHaveChildren).toBe(true)
    expect(nav.allowedChildTraits).toEqual(['nav-utility', 'nav-action'])
    expect(manifest('control/button').definition.traits).toContain('nav-action')
    expect(manifest('control/language-switch').definition.traits).toContain('nav-utility')
    expect(manifest('control/theme-toggle').definition.traits).toContain('nav-utility')
  })
})

describe('navbar: contentMaxWidth takes the widths a page states', () => {
  const html = (contentMaxWidth: unknown): string => {
    const Comp = NavbarBlock as unknown as React.FC<Record<string, unknown>>
    const p = { logoText: 'Studio', contentMaxWidth }
    return renderToString(
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        <Comp props={applied('navbar', p)} block={{ id: 'nav', type: 'navbar', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
      </BehaviorSurfaceProvider>,
    )
  }
  const centred = (w: string) => `calc((100% - ${w}) / 2 + var(--pw-navbar-padding-inline, max(16px, var(--pw-layout-surface-padding, 24px))))`

  it.each([
    '1280px',
    '90rem',
    '72ch',
    '100dvw',
    '80vh',
    'var(--pw-layout-container-max-width)',
    'var(--pw-layout-container-max-width, 1280px)',
    'calc(100% - 2rem)',
    'min(1280px, 100% - 2rem)',
    'max(60ch, 40rem)',
    'clamp(40rem, 90vw, 80rem)',
    'min(var(--pw-layout-container-max-width, 1280px), 96vw)',
  ])('accepts %s', (w) => {
    expect(html(w)).toContain(centred(w))
  })

  it.each([
    '1px; color: red',
    '1px } body { color: red',
    'url(https://x.test/a.png)',
    'var(--x, url(a))',
    'red',
    'calc(100% - 2rem',
    'expression(alert(1))',
    '10pxx',
    '',
  ])('ignores %s', (w) => {
    const out = html(w)
    expect(out).not.toContain('calc((100%')
    expect(out).toContain('padding-inline:var(--pw-navbar-padding-inline, max(16px, var(--pw-layout-surface-padding, 24px)))')
  })

  it('the manifest names what it takes', () => {
    const m = JSON.parse(readFileSync(join(HERE, '..', 'atoms', 'blocks', 'layout', 'navbar', 'manifest.json'), 'utf8')) as { definition: { props: { name: string; description?: string }[] } }
    const d = m.definition.props.find((x) => x.name === 'contentMaxWidth')?.description ?? ''
    expect(d).toContain('var(--pw-layout-container-max-width, 1280px)')
    expect(d).toMatch(/calc\(\)/)
  })
})

/**
 * B24: the logo picture's height is the app's. It was fixed at 28px, so a
 * lock-up logo drew small, and a site's override only arrived after hydration:
 * the first frame drew 28px and then jumped.
 */
describe('navbar: logoHeight', () => {
  const html = (extra: Record<string, unknown>): string => {
    const Comp = NavbarBlock as unknown as React.FC<Record<string, unknown>>
    const p = { logoText: 'Studio', logoSrc: '/logo.svg', ...extra }
    return renderToString(
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        <Comp props={applied('navbar', p)} block={{ id: 'nav', type: 'navbar', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
      </BehaviorSurfaceProvider>,
    )
  }
  const img = (out: string): string => out.match(/<img[^>]*>/)?.[0] ?? ''

  it('a number sets the picture’s height in the first frame, attribute and style', () => {
    const tag = img(html({ logoHeight: 40 }))
    expect(tag).toContain('height="40"')
    expect(tag).toContain('height:40px')
  })

  it('a CSS length sets the style; a px length also the attribute', () => {
    expect(img(html({ logoHeight: '2.5rem' }))).toContain('height:2.5rem')
    expect(img(html({ logoHeight: '2.5rem' }))).not.toMatch(/ height="/)
    expect(img(html({ logoHeight: '36px' }))).toContain('height="36"')
  })

  it('unset, or not a length, keeps 28px', () => {
    for (const v of [undefined, 'red; x', -4]) {
      const tag = img(html(v === undefined ? {} : { logoHeight: v }))
      expect(tag).toContain('height="28"')
      expect(tag).toContain('height:28px')
    }
  })
})
