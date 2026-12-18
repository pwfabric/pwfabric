/**
 * control.link (Lit) through the engine's renderer. Ported from foundation's
 * link-icon and control-states (link part), plus the inert/live behaviour.
 *
 * Changed:
 * - control-states "the other underlines keep theirs": foundation checks the
 *   server HTML does not contain `data-pw-ul="none"`; the Lit link's first
 *   frame carries ONE sheet with all three underline rules (keyed by the
 *   attribute, so one sheet serves every link), so the check reads the
 *   element's own attribute instead.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, createEvent, fireEvent } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

const mount = (props: Record<string, unknown>, inert = false) => draw({ id: 'b', type: 'link', props }, { inert }).container

describe('link icon beside the text', () => {
  it('a tel: link with an icon shows the icon AND the number', () => {
    const a = mount({ href: 'tel:+902125550000', text: '+90 212 555 00 00', icon: 'phone' }).querySelector('a')!
    expect(a.querySelector('svg')).not.toBeNull()
    expect(a.textContent).toBe('+90 212 555 00 00')
    expect(a.firstElementChild?.nodeName.toLowerCase()).toBe('svg')
    expect(a.style.display).toBe('inline-flex')
    expect(a.style.gap).not.toBe('')
  })

  it('the icon is decoration; the accessible name is the text', () => {
    const a = mount({ href: 'tel:+902125550000', text: '+90 212 555 00 00', icon: 'phone' }).querySelector('a')!
    expect(a.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    expect(a.getAttribute('aria-label')).toBeNull()
  })

  it('ariaLabel wins when the author gives one', () => {
    expect(mount({ href: 'tel:+902125550000', text: '+90 212 555 00 00', icon: 'phone', ariaLabel: 'Call us' }).querySelector('a')!.getAttribute('aria-label')).toBe('Call us')
  })

  it('icon-only link (no text) is still named', () => {
    const a = mount({ href: 'tel:+902125550000', icon: 'phone' }).querySelector('a')!
    expect(a.querySelector('svg')).not.toBeNull()
    expect(a.getAttribute('aria-label')).toBe('phone')
  })

  it('a target-less link with an icon is a label that also keeps both', () => {
    const span = mount({ text: 'Support', icon: 'phone' }).querySelector('span[data-block-type="link"]')!
    expect(span.querySelector('svg')).not.toBeNull()
    expect(span.textContent).toBe('Support')
  })

  it('without an icon the link draws its text as before (guard)', () => {
    const a = mount({ href: '/help', text: 'Help' }).querySelector('a')!
    expect(a.textContent).toBe('Help')
    expect(a.querySelector('svg')).toBeNull()
    expect(a.style.display).toBe('')
  })

  it('no text and no icon renders nothing (guard)', () => {
    expect(mount({ href: '/help' }).querySelector('a')).toBeNull()
  })
})

describe('link fontWeight', () => {
  it('each weight name is drawn as its CSS number (semibold is not CSS)', () => {
    const weights: Record<string, string> = { normal: '400', medium: '500', semibold: '600', bold: '700' }
    for (const [name, value] of Object.entries(weights)) {
      expect((mount({ href: '/x', text: name, fontWeight: name }).querySelector('a') as HTMLAnchorElement).style.fontWeight).toBe(value)
      cleanup()
    }
    expect((mount({ href: '/x', text: 'plain' }).querySelector('a') as HTMLAnchorElement).style.fontWeight).toBe('')
  })
})

describe('a plain link answers the pointer', () => {
  it('underline "none" gets the hover tint; the other underlines keep theirs', () => {
    const plain = firstFrameHtml([{ id: 'b', type: 'link', props: { text: 'Kits', href: '/plans', underline: 'none' } }])
    expect(plain).toContain('data-pw-ul="none"')
    expect(plain).toMatch(/\[data-pw-ul="none"\]:hover \{ background-image/)
    expect(mount({ text: 'Kits', href: '/plans', underline: 'always' }).querySelector('a')!.getAttribute('data-pw-ul')).toBe('always')
  })
})

describe('link navigation', () => {
  it('a link without a target is a label: a <span>, not underlined', () => {
    const c = mount({ text: 'Just text' })
    expect(c.querySelector('a')).toBeNull()
    expect((c.querySelector('span[data-block-type="link"]') as HTMLElement).style.textDecoration).toBe('none')
  })

  it('an unsafe address is a label', () => {
    expect(mount({ text: 'x', href: 'javascript:alert(1)' }).querySelector('a')).toBeNull()
  })

  it('external opens a new tab with noopener noreferrer; current says page', () => {
    const a = mount({ text: 'GH', href: 'https://github.com', external: true, current: true }).querySelector('a')!
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    expect(a.getAttribute('aria-current')).toBe('page')
  })

  it('inert cancels the navigation and sends block:click with the address', () => {
    const r = draw({ id: 'b', type: 'link', props: { text: 'Go', href: '/x' } }, { inert: true })
    const a = r.container.querySelector('a')!
    const ev = createEvent.click(a)
    fireEvent(a, ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(r.events.at(-1)).toMatchObject({ type: 'block:click', blockId: 'b', payload: { href: '/x' } })
  })

  it('live leaves the navigation to the browser and sends nothing', () => {
    const r = draw({ id: 'b', type: 'link', props: { text: 'Go', href: '#here' } })
    const a = r.container.querySelector('a')!
    let prevented: boolean | undefined
    const spy = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault() }
    window.addEventListener('click', spy)
    fireEvent.click(a)
    window.removeEventListener('click', spy)
    expect(prevented).toBe(false)
    expect(r.events.filter((e) => e.type === 'block:click')).toHaveLength(0)
  })
})
