/**
 * Foundation 3.6.0:
 * - navbar `look`: `stacked` and `centered` give the brand a row of its own on a
 *   wide screen (the links under it); a phone keeps the one narrow form.
 * - the icon set carries status icons: info, alert-circle, alert-triangle, x-circle.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { ICON_PATHS } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function tree(props: Record<string, unknown>) {
  const Comp = NavbarBlock as unknown as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', props)} block={{ id: 'b', type: 'navbar', props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}
const base = { logoText: 'Kırık Fincan', logoHref: '/', links: [{ label: 'Menü', href: '/menu' }, { label: 'Etkinlikler', href: '/etkinlikler' }] }

describe('navbar look', () => {
  it('bar (the default) carries no look attribute: the one-row bar is unchanged', () => {
    const { container } = render(tree(base))
    expect(container.querySelector('header')!.hasAttribute('data-pw-nav-look')).toBe(false)
  })

  for (const look of ['stacked', 'centered'] as const) {
    it(`${look} marks the bar and gives the brand a row of its own on a wide screen`, () => {
      const { container } = render(tree({ ...base, look }))
      const header = container.querySelector('header')!
      expect(header.getAttribute('data-pw-nav-look')).toBe(look)
      expect(header.querySelector(':scope > [data-pw-nav-brand]')).not.toBeNull()
      const html = renderToString(tree({ ...base, look })).replace(/&gt;/g, '>')
      expect(html).toContain('[data-pw-navbar][data-pw-nav-look]:not([data-pw-nav-collapsed]) > [data-pw-nav-brand] { flex: 1 0 100%;')
      expect(html).toContain('var(--pw-navbar-logo-size-large,')
    })
  }

  it('centered centres the brand and the links', () => {
    const html = renderToString(tree({ ...base, look: 'centered' })).replace(/&gt;/g, '>')
    expect(html).toContain('[data-pw-nav-look=centered]:not([data-pw-nav-collapsed]) > nav[data-pw-nav-wide] { justify-content: center !important; }')
  })

  it('the look rules apply only from 768px: a phone keeps the narrow form', () => {
    const html = renderToString(tree({ ...base, look: 'stacked' })).replace(/&gt;/g, '>')
    const at = html.indexOf('[data-pw-nav-look]:not([data-pw-nav-collapsed]) { flex-wrap: wrap;')
    expect(at).toBeGreaterThan(-1)
    expect(html.lastIndexOf('@media (min-width: 768px) {', at)).toBeGreaterThan(-1)
  })

  it('an unknown look falls back to the bar', () => {
    const { container } = render(tree({ ...base, look: 'floating' }))
    expect(container.querySelector('header')!.hasAttribute('data-pw-nav-look')).toBe(false)
  })

  it('a brand with no link is marked too, so the look reaches it', () => {
    const { container } = render(tree({ logoText: 'Kırık Fincan', look: 'stacked', links: [{ label: 'Menü', href: '/menu' }] }))
    expect(container.querySelector('header > span[data-pw-nav-brand]')).not.toBeNull()
  })

  it('the manifest declares look and its token', () => {
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'layout', 'navbar', 'manifest.json'), 'utf8'))
    const look = m.definition.props.find((p: { name: string }) => p.name === 'look')
    expect(look.jsonSchema.enum).toEqual(['bar', 'stacked', 'centered'])
    expect(m.definition.tokens.some((t: { name: string }) => t.name === 'logoSizeLarge')).toBe(true)
  })
})

describe('status icons', () => {
  it('the set draws info, alert-circle, alert-triangle and x-circle', () => {
    for (const name of ['info', 'alert-circle', 'alert-triangle', 'x-circle']) {
      expect(ICON_PATHS[name]?.length ?? 0).toBeGreaterThan(0)
    }
  })
})
