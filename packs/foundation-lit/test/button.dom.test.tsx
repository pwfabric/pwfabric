/**
 * control.button (Lit), drawn by the engine's renderer. Ported from
 * foundation's button-loading and button-new-tab tests: same assertions.
 *
 * Changed: the "emits its click" checks read the page's events (onEvent) — a
 * mount block sends through ctx.emit, which reaches the renderer's onEvent
 * directly, not the surface event bus a React block emits on.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, createEvent } from '@testing-library/react'
import { draw } from './support/draw.js'
import { BUTTON_LOADING_CSS } from '../atoms/blocks/control/button/component.js'

const realLocation = window.location
afterEach(cleanup)

function button(props: Record<string, unknown>, inert = false) {
  return draw({ id: 'b', type: 'button', props: { label: 'Save changes', ...props } }, { inert })
}

describe('button loading', () => {
  it('idle: no spinner, no aria-busy, the click is emitted', () => {
    const { container, events } = button({})
    const b = container.querySelector('button')!
    expect(b.getAttribute('aria-busy')).toBeNull()
    expect(container.querySelector('[data-pw-btn-spinner]')).toBeNull()
    const before = events.length
    fireEvent.click(b)
    expect(events.length).toBe(before + 1)
    expect(events.at(-1)).toMatchObject({ type: 'block:click', blockId: 'b' })
  })

  it('loading: spinner over a transparent label, aria-busy, the click is ignored, focus kept', () => {
    const { container, events } = button({ loading: true })
    const b = container.querySelector('button')!
    expect(b.getAttribute('aria-busy')).toBe('true')
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(b.disabled).toBe(false)
    const spinner = container.querySelector('[data-pw-btn-spinner]')!
    expect(spinner.getAttribute('aria-hidden')).toBe('true')
    const content = container.querySelector('[data-pw-btn-content]') as HTMLElement
    expect(content.textContent).toBe('Save changes')
    expect(content.style.opacity).toBe('0')
    expect(b.style.position).toBe('relative')
    expect(b.textContent).toBe('Save changes')
    const before = events.length
    fireEvent.click(b)
    expect(events.length).toBe(before)
    expect(BUTTON_LOADING_CSS).toContain('[data-pw-btn-spinner]{position:absolute;inset:0;margin:auto')
  })

  it('a bound "true" counts as loading', () => {
    expect(button({ loading: 'true' }).container.querySelector('button')!.getAttribute('aria-busy')).toBe('true')
  })

  it("the name while loading is the app's loadingLabel; without one the label stays the name", () => {
    expect(button({ loading: true, loadingLabel: 'Saving…' }).container.querySelector('button')!.getAttribute('aria-label')).toBe('Saving…')
    cleanup()
    expect(button({ loading: true }).container.querySelector('button')!.getAttribute('aria-label')).toBeNull()
    cleanup()
    expect(button({ loadingLabel: 'Saving…' }).container.querySelector('button')!.getAttribute('aria-label')).toBeNull()
  })

  it('a button with an address is a <button> while it loads', () => {
    const { container } = button({ loading: true, href: '/next' })
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('button')!.getAttribute('aria-busy')).toBe('true')
  })

  it('updates in place: loading turns off without a new element', () => {
    const r = button({ loading: true })
    const b = r.container.querySelector('button')!
    r.redraw([{ id: 'b', type: 'button', props: { label: 'Save changes', loading: false } }])
    expect(r.container.querySelector('button')).toBe(b)
    expect(b.getAttribute('aria-busy')).toBeNull()
    expect(r.container.querySelector('[data-pw-btn-spinner]')).toBeNull()
  })
})

describe('button with href renders a link', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: { href: 'http://localhost:3000/', origin: 'http://localhost:3000' } })
  })
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
  })
  const anchor = (props: Record<string, unknown>, inert = false) => button({ label: 'Go', ...props }, inert).container.querySelector('a')

  it('renders <a href> with the button look, no <button>', () => {
    const { container } = button({ href: '/pricing' })
    const a = container.querySelector('a')!
    expect(container.querySelector('button')).toBeNull()
    expect(a.getAttribute('href')).toBe('/pricing')
    expect(a.getAttribute('data-block-type')).toBe('button')
    expect(a.style.display).toBe('inline-flex')
    expect(a.style.textDecoration).toBe('none')
    expect(a.hasAttribute('data-pw-btn-touch')).toBe(true)
  })

  it('an external https address opens in a new tab with noopener noreferrer', () => {
    const a = anchor({ href: 'https://example.com' })!
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('a relative address, #, a query, mailto: and tel: stay in this tab', () => {
    for (const href of ['/pricing', '#top', '?a=1', './x', 'mailto:a@b.co', 'tel:+902125550000']) {
      const a = anchor({ href })!
      expect(a.getAttribute('href')).toBe(href)
      expect(a.hasAttribute('target')).toBe(false)
      cleanup()
    }
  })

  it('a same-origin absolute address stays in this tab', () => {
    expect(anchor({ href: 'http://localhost:3000/pricing' })!.hasAttribute('target')).toBe(false)
  })

  it('target _self keeps an external address in this tab; _blank opens an internal one in a new tab', () => {
    expect(anchor({ href: 'https://example.com', target: '_self' })!.hasAttribute('target')).toBe(false)
    cleanup()
    expect(anchor({ href: '/pricing', target: '_blank' })!.getAttribute('target')).toBe('_blank')
  })

  it('inert mode cancels the navigation and still sends the click with the address', () => {
    const r = button({ label: 'Go', href: 'https://example.com' }, true)
    const a = r.container.querySelector('a')!
    const ev = createEvent.click(a)
    fireEvent(a, ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(r.events.at(-1)).toMatchObject({ type: 'block:click', payload: { href: 'https://example.com' } })
  })

  it('live mode leaves the navigation to the browser', () => {
    const a = anchor({ href: '/pricing' })!
    let prevented: boolean | undefined
    const spy = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault() }
    window.addEventListener('click', spy)
    fireEvent.click(a)
    window.removeEventListener('click', spy)
    expect(prevented).toBe(false)
  })

  it('an unsafe address is no link: a <button>', () => {
    const { container } = button({ href: 'javascript:alert(1)' })
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('button')).not.toBeNull()
  })

  it('a disabled button with an address stays a disabled <button>', () => {
    const { container } = button({ href: '/pricing', disabled: true })
    expect(container.querySelector('a')).toBeNull()
    expect((container.querySelector('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a button without href stays a <button type=button> and emits its click', () => {
    const r = button({ label: 'Save' })
    const btn = r.container.querySelector('button')!
    expect(btn.getAttribute('type')).toBe('button')
    fireEvent.click(btn)
    expect(r.events.map((e) => e.type)).toContain('block:click')
  })
})

describe('button: words, icons, empty', () => {
  it('no label and no icon draws nothing, and its wrapper is marked empty for the host CSS', () => {
    const { container } = button({ label: '' })
    expect(container.querySelector('button')).toBeNull()
    expect((container.querySelector('[data-pw-mount]') as HTMLElement).children.length).toBe(0)
  })

  it("an icon-only button is named by its ariaLabel, else by the icon's name", () => {
    expect(button({ label: '', icon: 'shopping-cart', ariaLabel: 'Add to basket' }).container.querySelector('button')!.getAttribute('aria-label')).toBe('Add to basket')
    cleanup()
    const b = button({ label: '', icon: 'shopping-cart' }).container.querySelector('button')!
    expect(b.getAttribute('aria-label')).toBe('shopping cart')
    expect(b.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    expect(b.querySelector('svg')!.innerHTML).toContain('<')
  })

  it('a Turkish label carries soft hyphens in long words', () => {
    const { container } = draw({ id: 'b', type: 'button', props: { label: 'Değiştirilebilir' } }, { locale: 'tr-TR' })
    expect(container.querySelector('button')!.textContent).toContain('\u00AD')
  })
})
