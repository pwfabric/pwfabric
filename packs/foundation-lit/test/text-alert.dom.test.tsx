/**
 * text.alert (Lit) through the engine's renderer. Ported from foundation's
 * shared4-a (focusOnShow), target-size (alert close), form-controls (tint,
 * non-submit buttons, unset text).
 *
 * Changed:
 * - shared4-a "focusOnShow takes focus": awaits one microtask (the focus
 *   moves once Lit's draw is on the page, not inside React's act()).
 * - target-size "alert close": reads the first frame (html()); its style is
 *   written "min-width: 24px; min-height: 24px" (React's server render writes
 *   no spaces).
 * - form-controls "keep … block.style after the tint": INVERTED for the
 *   block.style half (engine gap: no block.style in ctx); the balanced
 *   color-mix half is kept.
 * - "accordion and alert buttons are type=button" inside a form: only the
 *   alert here (the Lit accordion and form are another port's).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

/** What a visitor reads in the block's wrapper (no <style>). */
function visibleText(c: HTMLElement, id: string): string {
  const w = c.querySelector(`[data-block-wrapper="${id}"]`)
  if (!w) return ''
  const copy = w.cloneNode(true) as HTMLElement
  copy.querySelectorAll('style').forEach((s) => s.remove())
  return copy.textContent ?? ''
}

const alert = (props: Record<string, unknown>, inert = false) => draw({ id: 'a', type: 'alert', props }, { inert })
const balanced = (s: string) => (s.match(/\(/g) ?? []).length === (s.match(/\)/g) ?? []).length

describe('focus — a result alert', () => {
  it('focusOnShow takes focus when it appears', async () => {
    alert({ title: 'Your message did not arrive', variant: 'error', focusOnShow: true })
    await Promise.resolve()
    expect(document.activeElement).toBe(screen.getByRole('alert'))
  })
  it('without focusOnShow it leaves focus alone; an editor preview never moves it', async () => {
    alert({ title: 'Sent', variant: 'success' })
    await Promise.resolve()
    expect(document.activeElement).toBe(document.body)
    cleanup()
    alert({ title: 'Sent', variant: 'success', focusOnShow: true }, true)
    await Promise.resolve()
    expect(document.activeElement).toBe(document.body)
  })
  it('an alert that gets its words later takes focus then', async () => {
    const r = draw({ id: 'a', type: 'alert', props: { message: '', focusOnShow: true } })
    await Promise.resolve()
    expect(screen.queryByRole('alert')).toBeNull()
    r.redraw([{ id: 'a', type: 'alert', props: { message: 'Failed', focusOnShow: true } }])
    await Promise.resolve()
    expect(document.activeElement).toBe(screen.getByRole('alert'))
  })
})

describe('close', () => {
  it('a 24px target', () => {
    const out = firstFrameHtml([{ id: 'a', type: 'alert', props: { message: 'Saved', closeable: true } }])
    expect(out).toMatch(/<button[^>]*data-pw-hit=""[^>]*min-width: 24px; min-height: 24px/)
  })
  it('is a type=button named by the app word ui.dismiss; pressing it hides the alert', () => {
    const r = alert({ message: 'Note', closeable: true })
    const b = r.container.querySelector('button')!
    expect(b.getAttribute('type')).toBe('button')
    expect(b.getAttribute('aria-label')).toBe('Dismiss')
    fireEvent.click(b)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('look', () => {
  it('the tint stays balanced; block.style does NOT reach the Lit alert (engine gap)', () => {
    const { container } = draw({ id: 'al', type: 'alert', props: { message: 'Saved', variant: 'success' }, style: { marginTop: '7px' } })
    const el = container.querySelector('[id="al"]') as HTMLElement
    expect(balanced(el.getAttribute('style') ?? '')).toBe(true)
    expect(el.style.marginTop).toBe('')
  })
  it('unset text shows nothing to a visitor', () => {
    expect(visibleText(alert({}).container, 'a')).toBe('')
  })
  it('role alert, the variant icon, title and message', () => {
    const r = alert({ title: 'Heads up', message: 'Read this', variant: 'warning', showIcon: true })
    const a = screen.getByRole('alert')
    expect(a.textContent).toBe('⚠Heads upRead this')
    expect(r.container.querySelector('[id="a"]')).toBe(a)
  })
})
