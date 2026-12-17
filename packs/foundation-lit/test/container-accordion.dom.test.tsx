/**
 * container.accordion (Lit) through the engine's renderer. Ported from
 * foundation's blocks-3-5 (openAll), shared2-overlays (accordion),
 * selection-states (motion) and wrong-type-props.
 *
 * Changed assertions:
 * - "less motion": the reduced-motion rule is a document stylesheet (head,
 *   once per page) and in the first frame inline; not a <style> inside the block.
 * - "motion": read from the drawn block element (the renderer's own <style>
 *   elements are in the render's container too).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, screen, fireEvent } from '@testing-library/react'
import { draw, rootOf } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

const items = [
  { id: 'a', title: 'Do you deliver?', content: 'Within the city.' },
  { id: 'b', title: 'Can I pay by card?', content: 'Yes.' },
]
const acc = (props: Record<string, unknown>) => draw({ id: 'acc', type: 'accordion', props })

describe('accordion openAll: a FAQ read top to bottom', () => {
  it('every item starts open, and closing one leaves the others', () => {
    acc({ items, openAll: true })
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'true'])
    expect(screen.getByText('Within the city.')).toBeTruthy()
    fireEvent.click(buttons[0]!)
    expect(buttons.map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    fireEvent.click(buttons[0]!)
    expect(buttons.map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'true'])
  })

  it('without it, defaultOpen still decides', () => {
    acc({ items, defaultOpen: ['b'] })
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
  })

  it('one open at a time unless allowMultiple', () => {
    acc({ items })
    const [a, b] = screen.getAllByRole('button')
    fireEvent.click(a!)
    fireEvent.click(b!)
    expect([a, b].map((x) => x!.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    cleanup()
    acc({ items, allowMultiple: true })
    const [c, d] = screen.getAllByRole('button')
    fireEvent.click(c!)
    fireEvent.click(d!)
    expect([c, d].map((x) => x!.getAttribute('aria-expanded'))).toEqual(['true', 'true'])
  })

  it('an open panel has no height cap: it opens to its content, a long answer is not clipped', () => {
    const long = 'A long answer. '.repeat(400)
    acc({ items: [{ id: 'a', title: 'Long', content: long }], openAll: true })
    const panel = document.getElementById('acc-panel-a') as HTMLElement
    expect(panel.style.maxHeight).toBe('')
    expect(panel.style.display).toBe('grid')
    expect(panel.style.gridTemplateRows).toBe('1fr')
    expect(panel.style.transition).toContain('grid-template-rows var(--pw-duration-slow')
    expect(panel.hasAttribute('inert')).toBe(false)
    expect(panel.textContent).toBe(long)
    expect([...panel.querySelectorAll<HTMLElement>('*')].every((n) => n.style.maxHeight === '')).toBe(true)
  })

  it('closed, the panel folds to 0fr and leaves the keyboard and the accessibility tree', () => {
    acc({ items })
    const panel = document.getElementById('acc-panel-a') as HTMLElement
    expect(panel.style.gridTemplateRows).toBe('0fr')
    expect(panel.style.visibility).toBe('hidden')
    expect(panel.hasAttribute('inert')).toBe(true)
    fireEvent.click(screen.getAllByRole('button')[0]!)
    expect(panel.style.gridTemplateRows).toBe('1fr')
    expect(panel.style.visibility).toBe('visible')
    expect(panel.hasAttribute('inert')).toBe(false)
  })

  it('a visitor who asks for less motion gets no transition', () => {
    acc({ items })
    expect(document.head.querySelector('style[data-pwl-css="container.accordion"]')?.textContent).toContain(
      '@media (prefers-reduced-motion: reduce) { [data-pw-accordion-panel] { transition: none !important; } }',
    )
    expect(firstFrameHtml([{ id: 'acc', type: 'accordion', props: { items } }])).toContain('[data-pw-accordion-panel] { transition: none !important; }')
  })

  it('a disabled item does not open', () => {
    acc({ items: [{ id: 'a', title: 'Off', content: 'x', disabled: true }] })
    const b = screen.getByRole('button', { name: 'Off' })
    expect(b.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(b)
    expect(b.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('accordion button and motion', () => {
  it('the button is named by its question only, at the body size', () => {
    acc({ items: [{ id: 'q', title: 'Can I cancel?', content: 'Yes.' }] })
    const btn = screen.getByRole('button', { name: 'Can I cancel?' })
    expect(btn.textContent).toBe('Can I cancel?')
    expect(btn.style.fontSize).toBe('var(--pw-font-size-base)')
    expect(btn.querySelector('svg')).not.toBeNull()
  })
  it('the panel opens at slow, the chevron springs', () => {
    const r = acc({ items: [{ id: 'q1', title: 'Question', content: 'Answer' }] })
    const html = rootOf(r.container, 'acc').innerHTML
    expect(html).toContain('var(--pw-duration-slow')
    expect(html).toContain('var(--pw-easing-bounce')
  })
  it('unset or wrong-typed items draw nothing and do not throw', () => {
    expect(rootOf(acc({}).container, 'acc').children).toHaveLength(0)
    cleanup()
    expect(() => acc({ items: '{{rows}}', defaultOpen: 'a', variant: 5 })).not.toThrow()
  })
  it('a hostile title is text, in the first frame too', () => {
    const evil = '<img src=x onerror=alert(1)>"&'
    acc({ items: [{ id: 'a', title: evil, content: evil }] })
    expect(screen.getByRole('button').textContent).toBe(evil)
    expect(document.querySelector('img')).toBeNull()
    cleanup()
    const html = firstFrameHtml([{ id: 'acc', type: 'accordion', props: { items: [{ id: 'a', title: evil, content: evil }] } }])
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;"&amp;')
  })
})
