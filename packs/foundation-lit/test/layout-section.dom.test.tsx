/**
 * layout.section (Lit) through the engine's renderer. Ported from
 * foundation's builder-findings (F9 band rhythm) and background-gradient
 * (section, and container beside it).
 *
 * Changed assertions:
 * - F9 rule text: the rhythm rule names the engine's mount host between the
 *   wrapper and the band (`> [data-pw-mount] > [data-pw-band=…]`).
 * - F9 "carries the rule": a document stylesheet (head, once per page), inline
 *   in the first frame; not a <style> inside the band.
 * - F9 in a page: two sections drawn through the renderer (each in its
 *   wrapper and host) instead of side by side without wrappers.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import * as React from 'react'
import { draw, rootOf } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'
import { SECTION_RHYTHM_CSS } from '../atoms/blocks/layout/section/component.js'

afterEach(cleanup)

const OBJECT = { from: 'primary', to: 'accent', direction: '90deg' }
const STRING = 'linear-gradient(135deg, var(--pw-color-primary), var(--pw-color-accent))'
const FROM_OBJECT = 'linear-gradient(90deg, var(--pw-color-primary), var(--pw-color-accent))'

describe.each(['section', 'container'])('%s backgroundGradient', (type) => {
  const painted = (v: unknown) => rootOf(draw({ id: 'b', type, props: { backgroundGradient: v } }).container, 'b')
  it('a string is painted as it is', () => expect(painted(STRING).style.backgroundImage).toBe(STRING))
  it('an object is painted with its roles as theme colours', () => expect(painted(OBJECT).style.backgroundImage).toBe(FROM_OBJECT))
})

describe('F9 band rhythm', () => {
  it('a plain section on the theme padding is a "flow" band and carries the rule', () => {
    const html = firstFrameHtml([{ id: 'b', type: 'section', props: {} }])
    expect(html).toContain('data-pw-band="flow"')
    expect(html).toContain('padding-block-start: 0 !important')
  })
  it('painted and own-padding sections are not flow bands', () => {
    expect(firstFrameHtml([{ id: 'b', type: 'section', props: { backgroundColor: 'var(--pw-color-secondary)' } }])).toContain('data-pw-band="painted"')
    expect(firstFrameHtml([{ id: 'b', type: 'section', props: { paddingY: 48 } }])).toContain('data-pw-band="plain"')
  })
  it('the rule: a flow band after a plain or flow band, through the wrappers and hosts too', () => {
    expect(SECTION_RHYTHM_CSS).toContain('[data-block-wrapper]:has(> [data-pw-band="flow"], > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-mount] > [data-pw-band="flow"]')
    expect(SECTION_RHYTHM_CSS).toContain('[data-block-wrapper]:has(> [data-pw-mount] > [data-pw-band="flow"], > [data-pw-mount] > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-mount] > [data-pw-band="flow"]')
    expect(SECTION_RHYTHM_CSS).not.toContain('painted')
  })
  it('in a page: the second of two plain bands drops its top padding', () => {
    const { container } = draw([
      { id: 's1', type: 'section', props: {} },
      { id: 's2', type: 'section', props: {} },
    ])
    expect(getComputedStyle(rootOf(container, 's2')).getPropertyValue('padding-block-start')).toBe('0px')
  })
})

describe('section look and children', () => {
  it('children are drawn in the inner column, which carries maxWidth and gap', () => {
    const Child = () => <p data-child="">inside</p>
    const r = draw({ id: 's', type: 'section', props: { maxWidth: 720, gap: 24 }, children: [{ id: 'k', type: 'kid' }] }, { extra: { kid: Child } })
    const inner = rootOf(r.container, 's').firstElementChild as HTMLElement
    expect(inner.style.maxWidth).toBe('720px')
    expect(inner.style.gap).toBe('24px')
    expect(inner.querySelector('[data-child]')?.textContent).toBe('inside')
  })
  it('a landmark section is that element; unset a <section>', () => {
    expect(rootOf(draw({ id: 's', type: 'section', props: { landmark: 'main' } }).container, 's').tagName).toBe('MAIN')
    cleanup()
    expect(rootOf(draw({ id: 's', type: 'section', props: {} }).container, 's').tagName).toBe('SECTION')
  })
  it('a painted band keeps its inset; a plain one reads the shell inset', () => {
    expect(rootOf(draw({ id: 's', type: 'section', props: { backgroundColor: 'red' } }).container, 's').style.paddingInline).toBe('var(--pw-space-section-x)')
    cleanup()
    expect(rootOf(draw({ id: 's', type: 'section', props: {} }).container, 's').style.paddingInline).toBe('var(--pw-section-inset, var(--pw-space-section-x))')
  })
  it('wrong-type props do not throw', () => {
    expect(() => draw({ id: 's', type: 'section', props: { gap: 'x', padding: {}, landmark: 3, backdropBlur: [] } })).not.toThrow()
  })
})
