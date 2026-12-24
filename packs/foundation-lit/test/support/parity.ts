/**
 * What a visitor's assistive technology and the theme see of a drawn page, so
 * the React block and the Lit block can be compared:
 *
 * - `accessibleTree`: every element in the accessibility tree that has a role
 *   (explicit or implicit), with its accessible name and the states a screen
 *   reader announces (checked, selected, expanded, disabled, value…), in
 *   document order. Elements hidden from it (aria-hidden, display:none,
 *   hidden) are left out, as a screen reader leaves them out.
 * - `cssVariables`: every `var(--pw-…)` the drawn elements' inline styles read,
 *   with its fallback, as a sorted set: the look tokens the block follows.
 */
import { computeAccessibleName, getRole, isInaccessible } from 'dom-accessibility-api'

export interface AxNode {
  readonly role: string
  readonly name: string
  readonly states: Readonly<Record<string, string>>
}

const STATE_ATTRS = ['aria-checked', 'aria-selected', 'aria-expanded', 'aria-pressed', 'aria-current', 'aria-disabled', 'aria-busy', 'aria-invalid', 'aria-required', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax', 'aria-level', 'aria-modal', 'aria-orientation', 'aria-haspopup', 'aria-live']

/** Roles that only group or decorate: listed by tests too noisy to compare. */
const SKIP = new Set(['generic', 'none', 'presentation'])

export function accessibleTree(root: Element): AxNode[] {
  const out: AxNode[] = []
  const walk = (el: Element): void => {
    if (isInaccessible(el)) return
    const role = getRole(el)
    if (role && !SKIP.has(role)) {
      const states: Record<string, string> = {}
      for (const a of STATE_ATTRS) {
        const v = el.getAttribute(a)
        if (v !== null) states[a] = v
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || el instanceof HTMLButtonElement) {
        if (el.disabled) states['disabled'] = 'true'
        if ('required' in el && (el as HTMLInputElement).required) states['required'] = 'true'
      }
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) states['checked'] = String(el.checked)
      if (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio') states['value'] = el.value
      if (el instanceof HTMLSelectElement) states['value'] = el.value
      if (/^h[1-6]$/i.test(el.tagName)) states['level'] = el.tagName.slice(1)
      out.push({ role, name: computeAccessibleName(el).replace(/\s+/g, ' ').trim(), states })
    }
    for (const c of Array.from(el.children)) walk(c)
  }
  walk(root)
  return out
}

/** The `var(--pw-*)` references of the inline styles under `root` (fallbacks included), sorted. */
export function cssVariables(root: Element): string[] {
  const found = new Set<string>()
  const read = (text: string): void => {
    for (const m of text.matchAll(/var\((--pw-[\w-]+)/g)) found.add(m[1] as string)
  }
  // Both through the CSSOM (`style.cssText`) and as written: React writes styles
  // property by property, Lit writes the attribute, and the CSSOM drops a
  // `gap: var(…)` from its text when a longhand (`row-gap`) follows it.
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    read((el as HTMLElement).style?.cssText ?? '')
    read(el.getAttribute('style') ?? '')
  }
  return [...found].sort()
}

import { expect } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw, type DrawOptions, type Placed } from './draw.js'

/** What the page shows a visitor's assistive technology and the theme tokens it reads. */
export function snapshotOf(blocks: readonly Placed[], o: DrawOptions = {}): { tree: AxNode[]; vars: string[] } {
  const { container } = draw(blocks, o)
  const snap = { tree: accessibleTree(container), vars: cssVariables(container) }
  cleanup()
  return snap
}

/** The same receipt drawn with foundation's React blocks and with the Lit blocks: same accessible tree, same look tokens. */
export function expectParity(blocks: readonly Placed[], o: DrawOptions = {}): { tree: AxNode[]; vars: string[] } {
  const react = snapshotOf(blocks, { ...o, react: true })
  const lit = snapshotOf(blocks, o)
  expect(lit.tree).toEqual(react.tree)
  expect(lit.vars).toEqual(react.vars)
  return lit
}
