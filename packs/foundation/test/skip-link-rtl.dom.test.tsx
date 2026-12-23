/**
 * The skip link is hidden by the clip pattern, not by moving it off screen.
 * At `left: -9999px` a right-to-left page counted the link as scroll width
 * (about 11000px at a 1280px window), so the navbar measured itself too
 * narrow and folded into its burger menu on a wide screen. A 1px clipped box
 * at the inline start stays inside the bar in either direction.
 *
 * jsdom has no layout: what is tested here is the rules (and that jsdom's
 * cascade applies them); that the bar no longer folds in a right-to-left page
 * is a browser check (scrollWidth equals clientWidth at 1280px, dir="rtl").
 */
import { describe, it, expect, afterEach } from 'vitest'
import { SKIP_LINK_CSS as FOUNDATION } from '../atoms/lib/_shared-utils.js'
import { SKIP_LINK_CSS as FOUNDATION_LIT } from '../../foundation-lit/atoms/lib/_shared-utils.js'

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('dir')
})

describe.each([
  ['foundation', FOUNDATION],
  ['foundation-lit', FOUNDATION_LIT],
])('%s: the skip link hides without leaving the page', (_pack, css) => {
  it('moves nothing off screen and names no physical side', () => {
    expect(css).not.toMatch(/-9999px/)
    expect(css).not.toMatch(/(^|[\s;{])(left|right)\s*:/)
  })

  it('is a 1px clipped box until focused, then shown at the inline start', () => {
    document.documentElement.setAttribute('dir', 'rtl')
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    const a = document.createElement('a')
    a.setAttribute('data-pw-skip-link', '')
    a.href = '#main'
    a.textContent = 'Skip'
    document.body.appendChild(a)

    const hidden = getComputedStyle(a)
    expect(hidden.position).toBe('absolute')
    expect(hidden.width).toBe('1px')
    expect(hidden.height).toBe('1px')
    expect(hidden.overflow).toBe('hidden')
    expect(hidden.whiteSpace).toBe('nowrap')
    expect(hidden.getPropertyValue('clip-path')).toBe('inset(50%)')

    // jsdom's computed style does not follow :focus, so the focus rule is read from the sheet.
    a.focus()
    expect(a.matches('[data-pw-skip-link]:focus')).toBe(true)
    const rules = Array.from(style.sheet!.cssRules) as CSSStyleRule[]
    const shown = rules.find((r) => r.selectorText === '[data-pw-skip-link]:focus')!.style
    expect(shown.width).toBe('auto')
    expect(shown.height).toBe('auto')
    expect(shown.overflow).toBe('visible')
    expect(shown.getPropertyValue('clip-path')).toBe('none')
    expect(shown.getPropertyValue('padding')).toBe('8px 12px')
  })
})
