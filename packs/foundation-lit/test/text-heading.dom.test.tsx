/**
 * text.heading (Lit) through the engine's renderer. Ported from foundation's
 * text-wrapping (heading), shared-pass-controls (level fallback), shared4-a
 * (focusOn), blocks-3-5 (href and lang), form-controls (no empty heading).
 *
 * Changed:
 * - shared4-a "focusOn … focus when the value changes": the check awaits one
 *   microtask after the redraw. A React effect runs inside act(); a mount
 *   block moves focus once Lit's draw is on the page (queueMicrotask).
 * - text-wrapping "the heading font size …": reads the first frame (html())
 *   instead of React's renderToString; same strings.
 * - blocks-3-5 "href … as the host wrote it": the stand-in `appHref` context
 *   is gone (the engine rewrites href props before any block; a mount block
 *   has no appHref, which it does not need for a prop href).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

const heading = (props: Record<string, unknown>, inert = false) => draw({ id: 'h', type: 'heading', props }, { inert })
const byId = (c: HTMLElement, id = 'h') => c.querySelector(`[id="${id}"]`) as HTMLElement

describe('a long single word breaks instead of overflowing', () => {
  it('heading h1–h6 carry overflow-wrap: anywhere and min-width: 0', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const s = byId(heading({ text: 'Neighbourhoods', level }).container).style
      expect(s.overflowWrap).toBe('anywhere')
      expect(s.minWidth).toBe('0px')
      cleanup()
    }
  })
  it('the heading font size is still the theme h1 / 4xl token (capped on a phone)', () => {
    const out = firstFrameHtml([{ id: 'h', type: 'heading', props: { text: 'Neighbourhoods', level: 1 } }])
    expect(out).toContain('min(var(--pw-font-size-h1, var(--pw-font-size-4xl, 36px)), ')
    expect(out).toContain('max(18px, calc((100vw - 2rem) / 8.68))')
  })
  it('the accent-bar box is in the heading’s type, so a maxWidth in ch counts its characters', () => {
    const out = firstFrameHtml([{ id: 'h', type: 'heading', props: { text: 'Neighbourhoods', level: 1, accentBar: true } }])
    const box = /<div[^>]*data-block-type="heading"[^>]*style="([^"]*)"/.exec(out)?.[1]
    expect(box).toMatch(/font-family: ?var\(--pw-font-family-heading\)/)
    expect(box).toContain('min(min(var(--pw-font-size-h1')
    expect(box).toMatch(/font-weight: ?var\(--pw-font-weight-h1/)
    expect(/<h1[^>]*style="([^"]*)"/.exec(out)?.[1]).toMatch(/font-size: ?inherit/)
  })
  it('the accent-bar heading (a flex child) carries the same rule', () => {
    const h1 = heading({ text: 'Neighbourhoods', level: 1, accentBar: true }).container.querySelector('h1') as HTMLElement
    expect(h1.style.overflowWrap).toBe('anywhere')
    expect(h1.style.minWidth).toBe('0px')
  })
})

describe('heading level fallback', () => {
  it('"" and an unknown level render an h2', () => {
    heading({ text: 'Your details', level: '' })
    expect(screen.getByRole('heading', { level: 2, name: 'Your details' })).toBeTruthy()
    cleanup()
    heading({ text: 'Card', level: 'h3' })
    expect(screen.getByRole('heading', { level: 3 })).toBeTruthy()
  })
  it('heading without text renders no empty heading element', () => {
    expect(heading({}).container.querySelector('h1,h2,h3,h4,h5,h6')).toBeNull()
  })
})

describe('focus — a step heading', () => {
  it('focusOn: no focus on the first render, focus when the value changes', async () => {
    const at = (step: number) => [{ id: 'h', type: 'heading', props: { text: `Step ${step}`, level: 'h2', focusOn: step } }]
    const r = draw(at(1))
    const h = screen.getByRole('heading')
    expect(h.getAttribute('tabindex')).toBe('-1')
    await Promise.resolve()
    expect(document.activeElement).not.toBe(h)
    r.redraw(at(2))
    await Promise.resolve()
    expect(document.activeElement).toBe(screen.getByRole('heading'))
  })
  it('heading without focusOn is not focusable', () => {
    heading({ text: 'Title', level: 'h2' })
    expect(screen.getByRole('heading').hasAttribute('tabindex')).toBe(false)
  })
})

describe('heading href and lang', () => {
  it('the heading holds a link to the page', () => {
    const c = heading({ text: 'Launch notes', level: 'h2', href: '/app/blog/launch' }).container
    const h = byId(c)
    expect(h.tagName).toBe('H2')
    const a = h.querySelector('a') as HTMLAnchorElement
    expect(a.getAttribute('href')).toBe('/app/blog/launch')
    expect(a.textContent).toBe('Launch notes')
    expect(screen.getByRole('heading', { name: 'Launch notes' })).toBe(h)
    expect(h.querySelector('style')).toBeNull()
  })
  it('an editor click reports the destination', () => {
    const r = heading({ text: 'Launch', href: '/blog' }, true)
    fireEvent.click(screen.getByRole('link', { name: 'Launch' }))
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'block:click', payload: { href: '/blog' } }))
  })
  it('lang is set on the heading element so uppercase follows it', () => {
    const h = byId(heading({ text: 'Discover', uppercase: true, lang: 'en' }).container)
    expect(h.getAttribute('lang')).toBe('en')
    expect(h.style.textTransform).toBe('uppercase')
    cleanup()
    expect(byId(heading({ text: 'Discover', lang: '<x>' }).container).hasAttribute('lang')).toBe(false)
  })
})

describe('rich text and srOnly', () => {
  it('rich: **bold**, *italic*, ~~strike~~, ==mark== as elements; no HTML accepted', () => {
    const h = byId(heading({ text: '**B** *I* ~~S~~ ==M== <b>x</b>', rich: true }).container)
    expect(h.querySelector('strong')!.textContent).toBe('B')
    expect(h.querySelector('em')!.textContent).toBe('I')
    expect(h.querySelector('mark')!.textContent).toBe('M')
    expect(h.querySelector('b')).toBeNull()
    expect(h.textContent).toContain('<b>x</b>')
  })
  it('srOnly is visually hidden, still a heading', () => {
    const h = byId(heading({ text: 'Cover', level: 'h1', srOnly: true }).container)
    expect(h.style.position).toBe('absolute')
    expect(h.style.width).toBe('1px')
    expect(screen.getByRole('heading', { level: 1, name: 'Cover' })).toBe(h)
  })
})
