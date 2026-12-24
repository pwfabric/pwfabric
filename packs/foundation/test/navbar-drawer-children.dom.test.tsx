/**
 * Foundation 5.0: a call to action is a child of the bar.
 *
 * The navbar's own call to action (showCTA, ctaLabel, ctaHref, narrowCta) is
 * gone. A control.button (trait nav-action) placed as a child does what it
 * did: unnamed, it stays in the bar at every width, beside the menu button on
 * a phone (narrowCta "bar"); named in `drawerChildren`, it sits in the wide
 * bar's right cluster and, in the narrow form, at the END of the drawer, full
 * width, a 44px target (narrowCta "menu"). Drawn once.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { ButtonBlock } from '../atoms/blocks/control/button/component.js'
import { applied } from '../../test-support/applied-props.js'
import { phoneViewport } from '../../test-support/viewport.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

afterEach(cleanup)

type AnyBlock = React.FC<Record<string, unknown>>
const context = { interactionMode: 'live', locale: 'en' }
const MANIFEST = (rel: string) => JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', rel, 'manifest.json'), 'utf8'))

function cta(): React.ReactElement {
  const B = ButtonBlock as unknown as AnyBlock
  const bp = { label: 'Get started', href: '/signup', variant: 'primary', size: 'small' }
  return <B key="cta" props={applied('button', bp)} block={{ id: 'cta', type: 'button', props: bp, layout: {} }} context={context} />
}

const base = { logoText: 'Studio', logoHref: '/', links: [{ label: 'Home', href: '/' }, { label: 'Pricing', href: '/pricing' }] }

function tree(props: Record<string, unknown>): React.ReactElement {
  const Comp = NavbarBlock as unknown as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('navbar', props)} block={{ id: 'nav', type: 'navbar', props, layout: {} }} context={context}>
        {[cta()]}
      </Comp>
    </BehaviorSurfaceProvider>
  )
}
const menuButton = (c: HTMLElement) => c.querySelector('button[aria-controls="nav-menu"]') as HTMLElement
const ctas = (c: Element) => [...c.querySelectorAll('a, button')].filter((e) => e.textContent === 'Get started')

describe('navbar: a call to action is a child button', () => {
  it('the navbar takes button and link children (nav-action), and declares drawerChildren', () => {
    const nav = MANIFEST('layout/navbar')
    expect(nav.definition.allowedChildTraits).toEqual(['nav-utility', 'nav-action'])
    expect(MANIFEST('control/button').definition.traits).toContain('nav-action')
    expect(MANIFEST('control/link').definition.traits).toContain('nav-action')
    expect(nav.definition.props.find((x: { name: string }) => x.name === 'drawerChildren').jsonSchema).toEqual({ type: 'array', items: { type: 'string' } })
  })

  it('unnamed (narrowCta "bar"): in the bar at every width, in the trailing group beside the menu button, once', () => {
    const { container } = render(tree(base))
    const slot = container.querySelector('[data-pw-nav-children]') as HTMLElement
    expect(ctas(slot)).toHaveLength(1)
    expect(slot.closest('[data-pw-nav-wide]')).toBeNull()
    expect(ctas(container)).toHaveLength(1)
    fireEvent.click(menuButton(container))
    expect(ctas(container)).toHaveLength(1)
  })

  it('drawerChildren (narrowCta "menu"): the wide right cluster, then the end of the open drawer, full width; drawn once', () => {
    phoneViewport()
    const { container } = render(tree({ ...base, drawerChildren: ['cta'] }))
    expect(container.querySelector('[data-pw-nav-children]')).toBeNull()
    const wide = ctas(container)
    expect(wide).toHaveLength(1)
    expect(wide[0]!.closest('div[data-pw-nav-wide]')).not.toBeNull()
    fireEvent.click(menuButton(container))
    const drawn = ctas(container)
    expect(drawn).toHaveLength(1)
    const end = drawn[0]!.closest('[data-pw-nav-drawer-end]') as HTMLElement
    expect(end).not.toBeNull()
    expect(end.parentElement!.lastElementChild).toBe(end)
    expect(end.innerHTML).toContain('min-height: 44px')
    expect(end.innerHTML).toContain('width: 100%')
  })

  it('a bar with only a drawer child still has a menu button (the child needs a way in on a phone)', () => {
    const { container } = render(tree({ logoText: 'Studio', drawerChildren: ['cta'] }))
    expect(menuButton(container)).not.toBeNull()
  })
})
