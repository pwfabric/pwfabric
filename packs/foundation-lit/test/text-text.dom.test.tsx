/**
 * text.text (Lit) through the engine's renderer. Ported from foundation's
 * text-logo-brand (hideWhenSet), text-wrapping (text), shared-pass-controls
 * (srOnly), form-controls (unset text shows nothing).
 *
 * Also selection-states ("text follows the theme body size").
 *
 * Changed:
 * - "textContent is ''": reads the text of the block's wrapper, without the
 *   renderer's own <style> elements (a page drawn by the engine carries its
 *   base CSS as text; foundation's tests render the bare component).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import { draw } from './support/draw.js'

afterEach(cleanup)

/** What a visitor reads in the block's wrapper (no <style>). */
function visibleText(c: HTMLElement, id: string): string {
  const w = c.querySelector(`[data-block-wrapper="${id}"]`)
  if (!w) return ''
  const copy = w.cloneNode(true) as HTMLElement
  copy.querySelectorAll('style').forEach((s) => s.remove())
  return copy.textContent ?? ''
}
const text = (props: Record<string, unknown>, o: { locale?: string } = {}) => draw({ id: 't', type: 'text', props }, o).container

describe('text hideWhenSet', () => {
  it('a name beside a logo is not drawn', () => {
    expect(visibleText(text({ content: 'QuickCargo', hideWhenSet: '/media/logo.svg' }), 't')).toBe('')
  })
  it('no logo: the name is drawn (guard)', () => {
    expect(visibleText(text({ content: 'QuickCargo', hideWhenSet: '' }), 't')).toBe('QuickCargo')
  })
  it('an unfilled {{LOGO}} slot counts as no logo', () => {
    expect(visibleText(text({ content: 'QuickCargo', hideWhenSet: '{{LOGO}}' }), 't')).toBe('QuickCargo')
  })
  it('without the prop the text draws as before (guard)', () => {
    expect(visibleText(text({ content: 'Hello' }), 't')).toBe('Hello')
  })
})

describe('wrapping, hiding, quoting', () => {
  it('text carries overflow-wrap: anywhere and keeps pre-line', () => {
    const s = (text({ content: 'https://example.com/a-very-long-unbroken-address' }).querySelector('[id="t"]') as HTMLElement).style
    expect(s.overflowWrap).toBe('anywhere')
    expect(s.minWidth).toBe('0px')
    expect(s.whiteSpace).toBe('pre-line')
  })
  it('text srOnly is in the DOM but visually hidden', () => {
    text({ content: 'Step 2 of 4', srOnly: true })
    const p = screen.getByText('Step 2 of 4')
    expect(p.style.position).toBe('absolute')
    expect(p.style.width).toBe('1px')
    expect(p.style.overflow).toBe('hidden')
  })
  it('quote draws a blockquote', () => {
    expect(text({ content: 'Said so', quote: true }).querySelector('blockquote')!.textContent).toBe('Said so')
  })
  it('a date is printed in the app locale; a non-date as written', () => {
    const en = visibleText(text({ content: '2026-10-01', format: 'date' }, { locale: 'en-GB' }), 't')
    expect(en).toContain('2026')
    expect(en).not.toBe('2026-10-01')
    cleanup()
    expect(visibleText(text({ content: 'soon', format: 'date' }), 't')).toBe('soon')
  })
  it('fontWeight names become numbers; maxLines clamps', () => {
    const s = (text({ content: 'x', fontWeight: 'semibold', maxLines: 2 }).querySelector('[id="t"]') as HTMLElement).style
    expect(s.fontWeight).toBe('600')
    expect(s.overflow).toBe('hidden')
  })
  it('unset text shows nothing to a visitor', () => {
    expect(visibleText(text({}), 't')).toBe('')
  })
  it('text follows the theme body size; an explicit fontSize still wins', () => {
    expect((text({ content: 'Body' }).querySelector('[id="t"]') as HTMLElement).style.fontSize).toBe('var(--pw-font-size-base)')
    cleanup()
    expect((text({ content: 'Body', fontSize: 20 }).querySelector('[id="t"]') as HTMLElement).style.fontSize).toBe('20px')
  })
  it('updates in place', () => {
    const r = draw({ id: 't', type: 'text', props: { content: 'A' } })
    const p = r.container.querySelector('[id="t"]')
    r.redraw([{ id: 't', type: 'text', props: { content: 'B' } }])
    expect(r.container.querySelector('[id="t"]')).toBe(p)
    expect(p!.textContent).toBe('B')
  })
})
