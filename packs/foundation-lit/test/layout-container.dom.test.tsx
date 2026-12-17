/**
 * layout.container (Lit) through the engine's renderer: its children are drawn
 * inside its own box, its landmarks and look follow foundation's.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw, rootOf } from './support/draw.js'
import { expectParity } from './support/parity.js'
import { firstFrame } from './support/first-frame.js'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const kids = [
  { id: 'h', type: 'heading', props: { text: 'Hello', level: 'h2' } },
  { id: 'b', type: 'button', props: { label: 'Go' } },
]

describe('container', () => {
  it('draws its children inside its own box, and keeps them across updates', () => {
    const r = draw({ id: 'c', type: 'container', props: { direction: 'row', gap: 8 }, children: kids })
    const box = rootOf(r.container, 'c')
    expect(box.querySelector('button')?.textContent).toBe('Go')
    expect(box.style.flexDirection).toBe('row')
    expect(box.style.gap).toBe('8px')
    r.redraw([{ id: 'c', type: 'container', props: { direction: 'column', gap: 4 }, children: kids }])
    expect(rootOf(r.container, 'c')).toBe(box)
    expect(box.style.flexDirection).toBe('column')
    expect(box.querySelector('button')?.textContent).toBe('Go')
  })

  it('a landmark is that element, named by its label; a new landmark keeps the children', () => {
    const r = draw({ id: 'c', type: 'container', props: { landmark: 'nav', label: 'Steps' }, children: kids })
    expect(rootOf(r.container, 'c').tagName).toBe('NAV')
    expect(rootOf(r.container, 'c').getAttribute('aria-label')).toBe('Steps')
    r.redraw([{ id: 'c', type: 'container', props: { landmark: 'aside', label: 'Side' }, children: kids }])
    const aside = rootOf(r.container, 'c')
    expect(aside.tagName).toBe('ASIDE')
    expect(aside.querySelector('button')?.textContent).toBe('Go')
  })

  it('a painted container pads 16 by default, a bare one 0; a card ground re-points the text tokens', () => {
    const bare = draw({ id: 'c', type: 'container', props: {} })
    expect(rootOf(bare.container, 'c').style.padding).toBe('0px')
    cleanup()
    const card = draw({ id: 'c', type: 'container', props: { backgroundColor: 'var(--pw-color-card)' } })
    const el = rootOf(card.container, 'c')
    expect(el.style.padding).toBe('var(--pw-spacing-base)')
    expect(el.style.getPropertyValue('--pw-color-text')).toBe('var(--pw-color-text-on-card, var(--pw-color-text))')
  })

  it('current renders aria-current (step by default)', () => {
    expect(rootOf(draw({ id: 'c', type: 'container', props: { current: true } }).container, 'c').getAttribute('aria-current')).toBe('step')
  })

  it('parity with foundation (tree and tokens)', () => {
    expectParity([{ id: 'c', type: 'container', props: { landmark: 'main', label: 'Content', backgroundColor: 'var(--pw-color-card)', borderWidth: 1 }, children: kids }])
    expectParity([{ id: 'c', type: 'container', props: { direction: 'row', maxWidth: 600, current: true, currentKind: 'page' }, children: kids }])
  })

  // The engine moves the children's markup into the place on a server render
  // only (no document); under jsdom the place stays empty. The built page
  // (pwf build) carries them: checked in the browser smoke.
  it('first frame: the box is drawn from html(), escaped, and names the place of its children (<pw-children>)', () => {
    const host = firstFrame([{ id: 'c', type: 'container', props: { landmark: 'header', label: 'A "quoted" <label>' }, children: kids }])
    const header = host.querySelector('header')!
    expect(header.getAttribute('aria-label')).toBe('A "quoted" <label>')
    const place = header.querySelector(':scope > pw-children')!
    expect(place.getAttribute('data-pw-for')).toBe('c')
  })

  it('mounting replaces the first frame: the live children are drawn once, in the box', () => {
    const r = draw({ id: 'c', type: 'container', props: {}, children: kids })
    const box = rootOf(r.container, 'c')
    expect(box.querySelectorAll('button').length).toBe(1)
    expect(box.querySelector('pw-children')).toBeNull()
  })
})
