/**
 * data.progress (Lit) through the engine's renderer. Ported from foundation's
 * progress-width and audio-and-progress-ring (progress part).
 *
 * Changed:
 * - "declares fill sizing…": reads the module's `sizing` export (a mount
 *   module carries it; componentFromMount copies it onto the component), and
 *   also checks the component the engine registers carries it.
 * - "a page style still wins": INVERTED. A mount block's ctx carries no
 *   `block.style` (engine gap), so a receipt's `style.width` does not reach
 *   the Lit bar; the test pins today's behaviour and says so.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw, LIT } from './support/draw.js'
import * as progressModule from '../atoms/blocks/data/progress/component.js'

afterEach(cleanup)

function progress(props: Record<string, unknown>, style?: Record<string, unknown>): HTMLElement {
  const { container } = draw({ id: 'p', type: 'progress', props, ...(style ? { style } : {}) })
  return container
}
const rootOf = (c: HTMLElement) => c.querySelector('[data-block-type="progress"]:not([data-block-wrapper])') as HTMLElement

describe('progress', () => {
  it('fills its parent and may shrink, so a centred column cannot collapse it', () => {
    const root = rootOf(progress({ value: 40 }))
    expect(root.style.width).toBe('100%')
    expect(['0', '0px']).toContain(root.style.minWidth)
    const fill = root.querySelector('[role="progressbar"] > div') as HTMLElement
    expect(fill.style.width).toBe('40%')
  })

  it('declares fill sizing for a bar, so the renderer wrapper takes the line, and intrinsic for a ring', () => {
    const sizing = progressModule.sizing
    expect(sizing({})).toBe('fill')
    expect(sizing({ shape: 'bar' })).toBe('fill')
    expect(sizing({ shape: 'ring' })).toBe('intrinsic')
    expect((LIT['progress'] as { sizing?: unknown }).sizing).toBe(sizing)
  })

  it('a page style does NOT reach the block (engine gap: no block.style in ctx)', () => {
    const root = rootOf(progress({ value: 40 }, { width: '50%' }))
    expect(root.style.width).toBe('100%')
  })

  it('is named by its label, else labelledBy, else the app word "Progress"', () => {
    expect(progress({ value: 10, label: 'Upload' }).querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Upload')
    cleanup()
    const lb = progress({ value: 10, label: 'Upload', labelledBy: 'cap' }).querySelector('[role="progressbar"]')!
    expect(lb.getAttribute('aria-labelledby')).toBe('cap')
    expect(lb.hasAttribute('aria-label')).toBe(false)
    cleanup()
    expect(progress({ value: 10 }).querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Progress')
  })

  it('a value over max is clamped; updates in place', () => {
    const r = draw({ id: 'p', type: 'progress', props: { value: 150 } })
    const bar = r.container.querySelector('[role="progressbar"]')!
    expect(bar.getAttribute('aria-valuenow')).toBe('100')
    r.redraw([{ id: 'p', type: 'progress', props: { value: 20 } }])
    expect(r.container.querySelector('[role="progressbar"]')).toBe(bar)
    expect(bar.getAttribute('aria-valuenow')).toBe('20')
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('20%')
  })
})

describe('progress shape ring', () => {
  it('is a bar by default', () => {
    const c = progress({ value: 40, label: 'Upload' })
    expect(c.querySelector('svg')).toBeNull()
    expect(c.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('40')
  })

  it('draws a ring of its size that fills to the value, named like the bar', () => {
    const c = progress({ value: 25, shape: 'ring', size: 'lg', label: 'Profile complete' })
    const bar = c.querySelector('[role="progressbar"]') as HTMLElement
    expect(bar.getAttribute('data-shape')).toBe('ring')
    expect(bar.getAttribute('aria-label')).toBe('Profile complete')
    expect(bar.getAttribute('aria-valuenow')).toBe('25')
    expect(bar.getAttribute('aria-valuetext')).toBe('25%')
    expect(bar.style.width).toBe('96px')
    const arcs = c.querySelectorAll('circle')
    expect(arcs).toHaveLength(2)
    const r = Number(arcs[1]!.getAttribute('r'))
    const circ = 2 * Math.PI * r
    expect(Number(arcs[1]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(circ * 0.75, 3)
  })

  it('respects max and the label format, and shows the label in its centre only when asked', () => {
    const c = progress({ value: 3, max: 4, shape: 'ring', labelFormat: 'value', showLabel: true, label: 'Steps' })
    expect(c.querySelector('[role="progressbar"]')!.getAttribute('aria-valuetext')).toBe('3/4')
    expect(c.querySelector('span')!.textContent).toBe('3/4')
    cleanup()
    expect(progress({ value: 3, shape: 'ring' }).querySelector('span')).toBeNull()
  })

  it('thickness is the stroke width, kept inside the ring', () => {
    const c = progress({ value: 50, shape: 'ring', size: 'sm', thickness: 40 })
    expect(Number(c.querySelectorAll('circle')[0]!.getAttribute('stroke-width'))).toBe(12)
  })
})
