/**
 * container.card (Lit) through the engine's renderer. Ported from
 * foundation's blocks-3-5 (card href), uiux-round2 (hover ring), uiux-round3
 * (12 card selected), selection-states (corner, motion) and wrong-type-props.
 *
 * Changed assertions:
 * - The card's children are child blocks (a stand-in React block drawing the
 *   <h3>), not React nodes handed to the component.
 * - "named by its first heading" waits for the card to see the heading the
 *   engine drew after it (MutationObserver → redraw), where React read it in
 *   an effect: `findByRole` instead of `getByRole`.
 * - The link CSS is a document stylesheet (head, once per page), in the first
 *   frame inline; not a <style> inside the card.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import * as React from 'react'
import { draw, rootOf } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

const Title = () => <h3 id="card-title">Seasonal menu</h3>
const Save = () => <button type="button">Save</button>
const extra = { title: Title, save: Save }
const title = [{ id: 't', type: 'title' }]

describe('card href: the whole card is one link', () => {
  it('a cover link fills the card, named by its first heading, its href as the host wrote it', async () => {
    draw({ id: 'c', type: 'card', props: { href: '/app/menu' }, children: title }, { extra })
    const card = document.getElementById('c') as HTMLElement
    expect(card.style.position).toBe('relative')
    const links = card.querySelectorAll('a')
    expect(links).toHaveLength(1)
    const cover = links[0] as HTMLAnchorElement
    expect(cover.getAttribute('href')).toBe('/app/menu')
    expect(cover.style.position).toBe('absolute')
    expect(cover.style.inset).toMatch(/^0(px)?$/)
    expect(await screen.findByRole('link', { name: 'Seasonal menu' })).toBe(cover)
  })

  it('hrefLabel names it; a control inside is lifted above the cover', () => {
    draw({ id: 'c', type: 'card', props: { href: 'https://example.com', hrefLabel: 'Open the menu' }, children: [{ id: 's', type: 'save' }] }, { extra })
    expect(screen.getByRole('link', { name: 'Open the menu' }).getAttribute('href')).toBe('https://example.com')
    const css = [...document.head.querySelectorAll('style[data-pwl-css="container.card"]')].map((s) => s.textContent).join('')
    expect(css).toContain(':not([data-pw-card-cover]) { position: relative; z-index: 1; }')
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it('no href (or a bare #, or an unsafe one) draws no link', () => {
    for (const href of [undefined, '#', 'javascript:alert(1)']) {
      draw({ id: 'c', type: 'card', props: href === undefined ? {} : { href }, children: title }, { extra })
      expect(document.querySelector('#c a')).toBeNull()
      expect((document.getElementById('c') as HTMLElement).style.position).toBe('')
      cleanup()
    }
  })

  it('in the editor a click reports the destination and stays', () => {
    const { events } = draw({ id: 'c', type: 'card', props: { href: '/menu' }, children: title }, { extra, inert: true })
    const cover = document.querySelector('#c a') as HTMLAnchorElement
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    cover.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(events).toContainEqual(expect.objectContaining({ type: 'block:click', blockId: 'c', payload: { href: '/menu' } }))
  })

  it('the children stay drawn when the card gains and loses its link', () => {
    const r = draw({ id: 'c', type: 'card', props: {}, children: title }, { extra })
    r.redraw([{ id: 'c', type: 'card', props: { href: '/x' }, children: title }])
    expect(document.querySelector('#c a')).not.toBeNull()
    expect(document.querySelector('#c h3')?.textContent).toBe('Seasonal menu')
    r.redraw([{ id: 'c', type: 'card', props: {}, children: title }])
    expect(document.querySelector('#c a')).toBeNull()
    expect(document.querySelector('#c h3')?.textContent).toBe('Seasonal menu')
  })
})

describe('card look', () => {
  it('a linked card shows a wash and a ring on hover', () => {
    const out = firstFrameHtml([{ id: 'card', type: 'card', props: { href: '/transfer/' } }])
    expect(out).toContain('@media (hover: hover) { [data-pw-card-cover]:hover {')
    expect(out).toContain('box-shadow: inset 0 0 0 2px')
  })
  it('a bound selected draws a brand edge and tint and keeps the card size', () => {
    const out = firstFrameHtml([{ id: 'card', type: 'card', props: { selected: true, shadow: 'none' } }])
    expect(out).toContain('box-shadow: inset 0 0 0 2px var(--pw-color-primary-ink, var(--pw-color-primary))')
    expect(out).toContain('data-pw-selected=""')
    expect(out).toContain('background-color: color-mix(in srgb, var(--pw-color-primary) 8%, var(--pw-color-card))')
    expect(firstFrameHtml([{ id: 'card', type: 'card', props: {} }])).not.toContain('data-pw-selected')
  })
  it('a linked card that is selected says aria-current', () => {
    expect(firstFrameHtml([{ id: 'card', type: 'card', props: { selected: true, href: '/plan/pro' } }])).toMatch(/<a [^>]*aria-current="true"/)
  })
  it('card corner is the theme large radius; motion is normal + bounce', () => {
    const card = rootOf(draw({ id: 'c', type: 'card', props: {} }).container, 'c')
    expect(card.style.borderRadius).toBe('var(--pw-border-radius-lg, 8px)')
    expect(card.style.transition).toContain('var(--pw-duration-normal')
    expect(card.style.transition).toContain('var(--pw-easing-bounce')
  })
  it('wrong-type props do not throw', () => {
    expect(() => draw({ id: 'c', type: 'card', props: { padding: 'x', shadow: 3, glass: {}, href: 42, selected: [] } })).not.toThrow()
  })
})
