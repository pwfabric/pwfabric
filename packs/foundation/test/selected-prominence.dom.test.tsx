/**
 * THE SELECTED ITEM IS THE MOST PROMINENT ONE, IN BOTH MODES.
 *
 * A selection drawn as text alone (the current tab of a bottom bar, an app
 * rail, a tab strip) used the brand ink for its label beside muted labels. In a
 * dark theme the brand ink is no brighter than the muted text: base dark 7.53:1
 * against 7.54:1 on the ground, ember dark 8.93:1 against 9.06:1 — the current
 * tab looked dimmer than its neighbours. Its label is now the full text ink
 * (heavier), and the brand is on its indicator (a tinted pill, an underline).
 * Measured here against the tokens the cascade emits for every preset, light
 * and dark: the selected label's contrast with the ground beats the idle one's.
 * The filled selections (segmented control, chip, pagination, theme toggle)
 * take the brand fill and are measured in theme-contrast.test.ts.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { TabsBlock } from '../atoms/blocks/container/tabs/component.js'
import { applied } from '../../test-support/applied-props.js'
import { contrast, evalColor, paint, presetTokenSets, resolveVars } from './_contrast.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>
const ITEMS = [
  { label: 'Home', href: '/', icon: 'home' },
  { label: 'Menu', href: '/menu', icon: 'list' },
]

function mount(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const Comp = C as AnyBlock
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'x', type, props, layout: {} }} context={{ interactionMode: 'live', ...context }} />
    </BehaviorSurfaceProvider>,
  ).container
}

/** The colour expression an element's inline style writes. */
const colorOf = (el: Element): string => (el as HTMLElement).style.getPropertyValue('color')

function pairs(): Array<{ name: string; selected: string; idle: string }> {
  const out: Array<{ name: string; selected: string; idle: string }> = []
  const bar = mount(BottomBarBlock, 'bottom-bar', { items: ITEMS, activeHref: '/' })
  const [a, b] = Array.from(bar.querySelectorAll('nav a'))
  out.push({ name: 'bottom-bar', selected: colorOf(a!), idle: colorOf(b!) })
  cleanup()
  for (const viewport of ['lg', 'xs']) {
    const rail = mount(AppRailBlock, 'app-rail', { items: ITEMS, activeHref: '/' }, { viewport })
    const [ra, rb] = Array.from(rail.querySelectorAll('nav a'))
    out.push({ name: `app-rail ${viewport}`, selected: colorOf(ra!), idle: colorOf(rb!) })
    cleanup()
  }
  const tabs = mount(TabsBlock, 'tabs', { tabs: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }], defaultTab: 'a' })
  const [ta, tb] = Array.from(tabs.querySelectorAll('[role="tab"]'))
  out.push({ name: 'tabs', selected: colorOf(ta!), idle: colorOf(tb!) })
  cleanup()
  return out
}

describe('a text-only selection is brighter (more contrast) than its neighbours, every preset, light and dark', () => {
  const measured = pairs()
  it('found the selected and idle labels', () => {
    for (const p of measured) {
      expect(p.selected, p.name).not.toBe('')
      expect(p.selected, p.name).not.toBe(p.idle)
    }
  })
  for (const { preset, mode, vars } of presetTokenSets()) {
    it(`${preset}/${mode}`, () => {
      const card = evalColor(resolveVars('var(--pw-color-card)', vars))
      for (const p of measured) {
        const sel = contrast(paint(p.selected, vars, card), card)
        const idle = contrast(paint(p.idle, vars, card), card)
        expect(sel, `${p.name}: selected ${sel.toFixed(2)} vs idle ${idle.toFixed(2)}`).toBeGreaterThan(idle * 1.1)
        expect(sel).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
