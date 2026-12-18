/**
 * container.tabs (Lit) through the engine's renderer. Ported from
 * foundation's navbar-tabs-corners (tabs corners, pills), shared2-forms
 * (tabs share a state key, 44px tabs), selected-prominence (the active tab's
 * ink) and wrong-type-props.
 *
 * Changed assertions:
 * - Panels are child blocks (a stand-in React block per panel), not React
 *   nodes. Every panel is drawn into the one child slot and the inactive ones
 *   are hidden by a rule (display:none): "shows the curl panel" is checked by
 *   what is displayed (computed style), not by the panel's textContent, which
 *   holds every panel's text (engine gap: one place for children).
 * - The bound-value case redraws the page with new props (the Lit block
 *   updates in place) instead of React's rerender of the component.
 * - selected-prominence's contrast sweep over every theme preset is not
 *   ported; the active/idle ink tokens it measures are checked directly.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, screen, fireEvent } from '@testing-library/react'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { draw, rootOf } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'

afterEach(cleanup)

const Panel = ({ props }: { props: Record<string, unknown> }) => <p data-panel="">{String(props['text'] ?? '')}</p>
const extra = { panel: Panel }
const panels = (...texts: string[]) => texts.map((text, i) => ({ id: `p${i}`, type: 'panel', props: { text } }))
const tabs2 = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]
const tabs3 = [...tabs2, { id: 'c', label: 'C' }]
const drawTabs = (props: Record<string, unknown>, kids = panels('a', 'b', 'c')) => draw({ id: 'tabs', type: 'tabs', props, children: kids }, { extra })
const tabButtons = (): HTMLElement[] => screen.getAllByRole('tab')
const shownPanels = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-panel]')].filter((p) => getComputedStyle(p.closest('[data-block-wrapper]') as HTMLElement).display !== 'none').map((p) => p.textContent ?? '')
const declared = (token: string): string | undefined => {
  const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'container', 'tabs', 'manifest.json'), 'utf8')) as { definition: { tokens?: { name: string; default: string }[] } }
  return m.definition.tokens?.find((t) => t.name === token)?.default
}

describe('tabs corners', () => {
  it('a pill reads radius, then the theme corner', () => {
    expect(declared('radius')).toBe('var(--pw-border-radius)')
    drawTabs({ tabs: tabs2, variant: 'pills' })
    expect(tabButtons()).toHaveLength(2)
    for (const b of tabButtons()) expect(b.style.borderRadius).toBe('var(--pw-tabs-radius, var(--pw-border-radius))')
  })
  it('a vertical tab rounds its open side with verticalRadius, then the small corner', () => {
    const d = declared('verticalRadius')
    expect(d).toBe('var(--pw-border-radius-sm)')
    const v = `var(--pw-tabs-vertical-radius, ${d})`
    drawTabs({ tabs: tabs2, orientation: 'vertical' })
    for (const b of tabButtons()) expect(b.style.borderRadius).toBe(`0 ${v} ${v} 0`)
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical')
  })
  it('the underline style has no corner to set (guard)', () => {
    drawTabs({ tabs: tabs2, variant: 'underline' })
    for (const b of tabButtons()) expect(b.style.borderRadius).toBe('')
  })
})

describe('pill tabs wrap and have an edge', () => {
  const list = () => screen.getByRole('tablist')
  it('the pill list wraps instead of scrolling', () => {
    drawTabs({ tabs: tabs3, variant: 'pills' })
    expect(list().style.flexWrap).toBe('wrap')
    expect(list().style.overflowX).toBe('')
  })
  it('an inactive pill has the control edge; the active one the same width in the primary', () => {
    drawTabs({ tabs: tabs3, variant: 'pills' })
    const [active, ...idle] = tabButtons()
    for (const b of idle) {
      expect(b.style.borderWidth).toBe('1px')
      expect(b.style.borderStyle).toBe('solid')
      expect(b.style.borderColor).toContain('--pw-color-control-border')
    }
    expect(active!.style.borderWidth).toBe('1px')
    expect(active!.style.borderColor).toBe('var(--pw-color-primary)')
  })
  it('the underlined strip still scrolls (its rule cannot wrap)', () => {
    for (const variant of ['default', 'underline']) {
      drawTabs({ tabs: tabs3, variant })
      expect(list().style.overflowX).toBe('auto')
      expect(list().style.flexWrap).toBe('')
      cleanup()
    }
  })
})

describe('tabs share a state key', () => {
  it('follows its bound value when the key changes from outside', () => {
    const tabs = [{ id: 'node', label: 'Node' }, { id: 'curl', label: 'curl' }]
    const kids = panels('node code', 'curl code')
    const at = (value: string) => [{ id: 't', type: 'tabs', props: { tabs, stateKey: 'lang', value }, children: kids }]
    const r = draw(at('{{state.lang}}'), { extra })
    expect(screen.getByRole('tab', { name: 'Node' }).getAttribute('aria-selected')).toBe('true')
    r.redraw(at('curl'))
    expect(screen.getByRole('tab', { name: 'curl' }).getAttribute('aria-selected')).toBe('true')
    expect(shownPanels()).toEqual(['curl code'])
    r.redraw(at('nonsense'))
    expect(screen.getByRole('tab', { name: 'curl' }).getAttribute('aria-selected')).toBe('true')
  })
  it('a click sends tabChange and, with a stateKey, the setState action', () => {
    const r = drawTabs({ tabs: tabs2, stateKey: 'view' })
    fireEvent.click(screen.getByRole('tab', { name: 'B' }))
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'block:click', blockId: 'tabs', payload: { action: 'tabChange', tabId: 'b' } }))
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'input:change', blockId: 'tabs', payload: { value: 'b', inputId: 'tabs', action: { type: 'setState', key: 'view', value: 'b' } } }))
    expect(shownPanels()).toEqual(['b'])
  })
})

describe('tabs keyboard and panel', () => {
  it('roving tabindex; arrows, Home and End move the selection and the focus, skipping a disabled tab', () => {
    drawTabs({ tabs: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', disabled: true }, { id: 'c', label: 'C' }] })
    const [a, b, c] = tabButtons()
    expect([a, b, c].map((t) => t!.getAttribute('tabindex'))).toEqual(['0', '-1', '-1'])
    a!.focus()
    fireEvent.keyDown(a!, { key: 'ArrowRight' })
    expect(c!.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(c)
    expect(shownPanels()).toEqual(['c'])
    fireEvent.keyDown(c!, { key: 'Home' })
    expect(document.activeElement).toBe(a)
    fireEvent.keyDown(a!, { key: 'End' })
    expect(document.activeElement).toBe(c)
    fireEvent.keyDown(c!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(a)
  })
  it('the panel is labelled by its tab and only the active tab points at it', () => {
    drawTabs({ tabs: tabs2, defaultTab: 'b' })
    const panel = screen.getByRole('tabpanel')
    expect(panel.id).toBe('tabs-panel-b')
    expect(panel.getAttribute('aria-labelledby')).toBe('tabs-tab-b')
    const [a, b] = tabButtons()
    expect(a!.hasAttribute('aria-controls')).toBe(false)
    expect(b!.getAttribute('aria-controls')).toBe('tabs-panel-b')
    expect(shownPanels()).toEqual(['b'])
  })
  it('tabs get a 44px minimum on a phone', () => {
    drawTabs({ tabs: [{ id: 'a', label: 'A' }] }, panels('a'))
    expect(document.querySelector('[data-pw-tab]')).toBeTruthy()
    expect(document.head.querySelector('style[data-pwl-css="container.tabs"]')?.textContent).toContain('[data-pw-tab] { min-height: 44px; }')
  })
  it('the active tab reads the text ink, idle tabs the muted ink', () => {
    drawTabs({ tabs: tabs2 })
    const [a, b] = tabButtons()
    expect(a!.style.color).toBe('var(--pw-color-text)')
    expect(b!.style.color).toBe('var(--pw-color-text-muted)')
  })
  it('wrong-type props draw no tab and do not throw; a first frame escapes labels', () => {
    expect(() => drawTabs({ tabs: 'x', variant: 3, value: {} })).not.toThrow()
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    cleanup()
    const html = firstFrameHtml([{ id: 't', type: 'tabs', props: { tabs: [{ id: 'a', label: '<b>"x"</b>' }] } }])
    expect(html).toContain('&lt;b&gt;"x"&lt;/b&gt;')
  })
})
