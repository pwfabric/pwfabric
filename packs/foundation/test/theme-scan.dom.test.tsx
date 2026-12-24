/**
 * Look faults found by placing the blocks in forty themes (large small text,
 * wide fonts, near-black edges, round corners) and at 200% text. jsdom lays
 * nothing out, so each test holds the rule that the browser then applies.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { render, cleanup, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { SegmentedControlBlock } from '../atoms/blocks/form/segmented-control/component.js'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { SkeletonBlock } from '../atoms/blocks/data/skeleton/component.js'
import { ProgressBlock } from '../atoms/blocks/data/progress/component.js'
import { TableOfContentsBlock } from '../atoms/blocks/layout/table-of-contents/component.js'
import { ContainerBlock } from '../atoms/blocks/layout/container/component.js'
import { ToggleBlock } from '../atoms/blocks/form/toggle/component.js'
import { AvatarBlock } from '../atoms/blocks/control/avatar/component.js'
import { barLabelStyle, CONTROL_BORDER, QUIET_GROUND } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function element(C: unknown, type: string, props: Record<string, unknown>, style?: React.CSSProperties): React.ReactElement {
  const Comp = C as React.FC<Record<string, unknown>>
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {}, ...(style ? { style } : {}) }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}
function mount(C: unknown, type: string, props: Record<string, unknown>, style?: React.CSSProperties): HTMLElement {
  return render(element(C, type, props, style)).container
}
const css = (c: HTMLElement): string => [...c.querySelectorAll('style')].map((s) => s.textContent).join('\n')
const items = ['Dashboard', 'Programme', 'Reference'].map((label) => ({ label, href: `/${label}`, icon: 'home' }))

describe('app-rail: a label never splits inside a word', () => {
  it('width is the least; the longest word (min-content) widens the rail', () => {
    const c = mount(AppRailBlock, 'app-rail', { items })
    const rail = c.querySelector<HTMLElement>('#b')!
    expect(rail.style.width).toBe('88px')
    expect(rail.style.minWidth).toBe('min-content')
    // `anywhere` and hyphenation would lower min-content to a letter or a syllable.
    expect(css(c)).toMatch(/\[data-pw-rail-label\] \{[^}]*overflow-wrap: break-word; hyphens: manual;/)
    expect(c.querySelector('[data-pw-rail-label]')!.textContent).toBe('Dashboard')
  })
  it('a width the app sets is kept, and the rail is as wide on every page', () => {
    const c = mount(AppRailBlock, 'app-rail', { items, width: 104 })
    expect(c.querySelector<HTMLElement>('#b')!.style.width).toBe('104px')
    expect(css(c)).toMatch(/\[data-pw-rail-label\]::after \{ content: attr\(data-pw-rail-label\);[^}]*font-weight: 600/)
  })
})

describe('bottom bar: labels fit in wide fonts and are never cut', () => {
  const em = (label: string): number => Number(/100cqi \/ ([\d.]+)/.exec(String(barLabelStyle(label).fontSize))![1])
  it('leaves a word the width it takes in a wide font', () => {
    // Widths at weight 600, in em, measured in the widest UI fonts of the scan.
    expect(em('Programme')).toBeGreaterThanOrEqual(6.01)
    expect(em('Dashboard')).toBeGreaterThanOrEqual(5.65)
    // …and leaves a 12px label at 12px in a fifth of a 390px screen (74px).
    expect(74 / em('Programme')).toBeGreaterThan(12)
  })
  it('leaves the same room for the fallback a serif theme shows before its web font', () => {
    // Georgia at weight 600, in em.
    expect(em('Programme')).toBeGreaterThanOrEqual(6.15)
    expect(em('Community')).toBeGreaterThanOrEqual(6.06)
    expect(em('Öğretmenler')).toBeGreaterThanOrEqual(6.6)
  })
  it('never counts a letter under 0.6em, for monospaced fonts', () => {
    expect(em('illicit')).toBeCloseTo(7 * 0.6)
  })
  it('the bar grows with its labels instead of clamping them', () => {
    expect(barLabelStyle('Programme')).not.toHaveProperty('WebkitLineClamp')
    expect(barLabelStyle('Programme')).not.toHaveProperty('overflow')
    const nav = mount(BottomBarBlock, 'bottom-bar', { items, position: 'static' }).querySelector('nav')!
    expect(nav.style.height).toBe('')
    expect(nav.style.minHeight).toBe('60px')
  })
  it('a height in style still wins', () => {
    const nav = mount(BottomBarBlock, 'bottom-bar', { items, position: 'static' }, { height: 48 }).querySelector('nav')!
    expect(nav.style.height).toBe('48px')
    expect(nav.style.minHeight).toBe('')
  })
  it('publishes and reserves the height it really has', () => {
    let measure = (): void => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { measure = cb }
      observe(): void {}
      disconnect(): void {}
    })
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ height: 98.2 }) as DOMRect)
    const c = mount(BottomBarBlock, 'bottom-bar', { items })
    const published = () => document.documentElement.style.getPropertyValue('--pw-bottom-bar-height')
    expect(published()).toBe('60px')
    act(() => measure())
    expect(published()).toBe('98px')
    expect(c.querySelector('#b')!.getAttribute('style')).toContain('98px')
  })
})

describe('segmented-control wrap: false scrolls its row', () => {
  const props = { label: 'Period', value: 'a', options: [{ label: 'This week', value: 'a' }, { label: 'Last twelve months', value: 'b' }] }
  it('the pills keep their width and one line; the row scrolls, not the label', () => {
    const c = mount(SegmentedControlBlock, 'segmented-control', { ...props, wrap: false })
    const row = c.querySelector<HTMLElement>('[role=radiogroup]')!
    expect(row.style.overflowX).toBe('auto')
    for (const pill of row.querySelectorAll('button')) {
      expect(pill.style.flexShrink).toBe('0')
      expect(pill.style.whiteSpace).toBe('nowrap')
    }
    const root = c.querySelector<HTMLElement>('#b')!
    expect(root.style.overflowX).toBe('')
    // The row asks for no width of its own, so it cannot widen the page.
    expect(root.style.gridTemplateColumns).toBe('minmax(0px, max-content)')
  })
  it('by default the pills still wrap', () => {
    const row = mount(SegmentedControlBlock, 'segmented-control', props).querySelector<HTMLElement>('[role=radiogroup]')!
    expect(row.style.flexWrap).toBe('wrap')
    expect(row.style.overflowX).toBe('')
    expect(row.querySelector('button')!.style.whiteSpace).toBe('normal')
  })
})

it('form: the submit button takes the theme button shadow', () => {
  const c = mount(FormBlock, 'form', { action: '/x', submitLabel: 'Send' })
  expect(c.querySelector('[type=submit]')!.getAttribute('style')).toContain('box-shadow: var(--pw-shadow-button, none)')
})

describe('loading bars and tracks lie on a quiet ground, never the border colour', () => {
  it.each([
    ['skeleton', SkeletonBlock, { animated: true }],
    ['skeleton', SkeletonBlock, { animated: false }],
    ['progress', ProgressBlock, { value: 40 }],
    ['progress', ProgressBlock, { value: 40, shape: 'ring' }],
  ] as const)('%s %#', (type, C, props) => {
    // The static markup, as written: the CSSOM has no text for a shorthand with var() once one of its longhands is set too.
    const html = renderToStaticMarkup(element(C, type, props))
    expect(html).toContain(QUIET_GROUND)
    expect(html).not.toContain('--pw-color-border')
  })
})

describe('toggle: off is hollow, on is filled', () => {
  const track = (checked: boolean): HTMLElement =>
    mount(ToggleBlock, 'toggle', { label: 'Digest', checked }).querySelector<HTMLElement>('[data-pw-switch-track]')!
  it('off: a quiet ground, the 3:1 control edge and a knob in the muted ink', () => {
    const t = track(false)
    expect(t.getAttribute('style')).toContain(`background-color: ${QUIET_GROUND}`)
    expect(t.getAttribute('style')).toContain(`inset 0 0 0 1px ${CONTROL_BORDER}`)
    expect((t.firstElementChild as HTMLElement).style.backgroundColor).toBe('var(--pw-color-text-muted)')
  })
  it('on: the brand, with the card-coloured knob', () => {
    const t = track(true)
    expect(t.style.backgroundColor).toBe('var(--pw-color-primary)')
    expect(t.style.boxShadow).toBe('')
    expect((t.firstElementChild as HTMLElement).style.backgroundColor).toBe('var(--pw-color-card)')
  })
})

it('avatar: with no name the figure lies on the quiet ground, drawn once', () => {
  const html = mount(AvatarBlock, 'avatar', {}).innerHTML
  expect(html).not.toContain('--pw-color-border')
  expect(html.split(QUIET_GROUND)).toHaveLength(2)
})

it('table-of-contents: the line height grows with the text', () => {
  const c = mount(TableOfContentsBlock, 'table-of-contents', { title: 'On this page', items: [{ label: 'A', href: '#a' }] })
  expect(css(c)).toContain('line-height: var(--pw-table-of-contents-line-height, max(20px, 1.4em))')
})

describe('container: a rule has square ends, a box the theme corners', () => {
  const radius = (props: Record<string, unknown>, style?: React.CSSProperties): string =>
    mount(ContainerBlock, 'container', props, style).querySelector<HTMLElement>('#b')!.style.borderRadius
  const theme = 'var(--pw-border-radius)'
  const line = '1px solid red'
  it.each([
    ['one edge', {}, { borderTop: line }, '0px'],
    ['two edges', {}, { borderTop: line, borderBottom: line }, '0px'],
    ['a logical edge', {}, { borderInlineStart: line }, '0px'],
    ['no edge', {}, undefined, theme],
    ['an edge that draws nothing', {}, { borderTop: 'none' }, theme],
    ['all four edges', {}, { borderTop: line, borderBottom: line, borderLeft: line, borderRight: line }, theme],
    ['an edge on a painted box', { backgroundColor: 'red' }, { borderLeft: line }, theme],
    ['an edge on a box painted in style', {}, { borderLeft: line, background: 'red' }, theme],
    ['the author’s own radius (prop)', { borderRadius: 12 }, { borderTop: line }, '12px'],
    ['the author’s own radius (style)', {}, { borderTop: line, borderRadius: 4 }, '4px'],
  ] as const)('%s', (_name, props, style, expected) => {
    expect(radius(props, style)).toBe(expected)
  })
})
