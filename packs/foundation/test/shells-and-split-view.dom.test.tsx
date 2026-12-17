/**
 * Two defects. Each describe block fails against a build without its fix.
 * (The brand-slot checks moved with the shells to the PhiWebs patterns pack.)
 *
 * split-view — the detail body scrolled alone and the action area sat
 *   below it in an `overflow: hidden` box: 2713px of app in a 619px window
 *   (topbar-split-doc). On a phone only the list was shown, and with an
 *   empty list nothing could open the detail — an empty sidebar and no app.
 * segmented-control — a required yes/no answer failed with "Required".
 *   The hidden input carried a value no pill showed (the label written as the
 *   value, a boolean option), or kept its first value after the bound `value`
 *   changed.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { SegmentedControlBlock } from '../atoms/blocks/form/segmented-control/component.js'
import { SplitViewBlock } from '../atoms/blocks/layout/split-view/component.js'
import { applied } from '../../test-support/applied-props.js'


afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  // split-view projects its selection onto the URL; one test's choice must not
  // become the next test's selection.
  window.history.replaceState(null, '', '/')
})

type AnyBlock = React.FC<Record<string, unknown>>
type Ev = { type: string; payload?: Record<string, unknown> }

function el(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode, context?: Record<string, unknown>) {
  const Comp = C as AnyBlock
  return (
    <Comp key={id} props={applied(type, props)} block={{ id, type, props, layout: {} }} context={context}>
      {children}
    </Comp>
  )
}

function mount(tree: React.ReactNode): { events: Ev[]; rerender: (t: React.ReactNode) => void } {
  const events: Ev[] = []
  const wrapIn = (t: React.ReactNode) => (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={(e) => events.push(e as Ev)}>
      {t}
    </BehaviorSurfaceProvider>
  )
  const r = render(wrapIn(tree))
  return { events, rerender: (t) => r.rerender(wrapIn(t)) }
}

// ── split-view on a phone and with scroll ─────────────────────────────────────

/** A ResizeObserver that reports the block's box as `width` px wide. */
function boxWidth(width: number): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: (entries: Array<{ contentRect: { width: number } }>) => void) {}
      observe(): void {
        this.cb([{ contentRect: { width } }])
      }
      disconnect(): void {}
      unobserve(): void {}
    }
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width, height: 800, top: 0, left: 0, right: width, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)
}

const records = [
  { id: 'a', title: 'Alice Brown', meta: 'Accounting', body: 'Ext. 204' },
  { id: 'b', title: 'Mark Jones', meta: 'Sales', body: 'Ext. 311' },
]
const root = () => document.querySelector('[data-block-type="split-view"]') as HTMLElement

describe('split-view stacks on a narrow box and nothing in it is out of reach', () => {
  beforeEach(() => boxWidth(375))

  it('with an EMPTY list the action area is on the page (its "add" button was invisible)', () => {
    mount(el(SplitViewBlock, 'directory', 'split-view', { items: [], listTitle: 'Sections' }, <button type="button">Add section</button>))
    expect(screen.getByRole('button', { name: 'Add section' })).toBeTruthy()
    // and no empty sidebar in its place
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('list and detail are BOTH on the page, stacked, and the box takes its content height', () => {
    mount(el(SplitViewBlock, 'directory', 'split-view', { items: records, listTitle: 'People', height: '619px' }, <button type="button">Add person</button>))
    expect(root().getAttribute('data-pw-split')).toBe('stack')
    expect(root().style.flexDirection).toBe('column')
    expect(root().style.height).toBe('auto')
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Alice Brown' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add person' })).toBeTruthy()
  })

  it('choosing a record shows it in the detail below the list', async () => {
    mount(el(SplitViewBlock, 'directory', 'split-view', { items: records }))
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: /Mark Jones/ }))
    })
    expect(screen.getByRole('heading', { level: 2, name: 'Mark Jones' })).toBeTruthy()
    expect(screen.getByRole('listbox')).toBeTruthy()
  })
})

describe('split-view side by side: a document detail grows with the page', () => {
  beforeEach(() => boxWidth(1200))

  it('no fixed box and no inner scroller: the detail and its action area take their height, the page scrolls', () => {
    mount(el(SplitViewBlock, 'directory', 'split-view', { items: records, height: '619px' }, <button type="button">Add person</button>))
    expect(root().getAttribute('data-pw-split')).toBe('both')
    expect(root().style.height).toBe('auto')
    const action = screen.getByRole('button', { name: 'Add person' })
    const detail = action.closest('[data-pw-split-detail]') as HTMLElement
    expect(detail.contains(screen.getByRole('heading', { level: 2, name: 'Alice Brown' }))).toBe(true)
    for (let n: HTMLElement | null = action; n && n !== root(); n = n.parentElement) expect(n.style.overflowY).not.toBe('auto')
  })

  it('stream mode keeps the composer pinned: the thread scrolls, the composer is the last child', () => {
    mount(
      el(
        SplitViewBlock,
        'chat',
        'split-view',
        { detailMode: 'stream', items: [{ id: 'k', title: 'General', entries: [{ from: 'Sam', text: 'Hello' }] }] },
        <textarea aria-label="Message" />
      )
    )
    const composer = screen.getByRole('textbox', { name: 'Message' })
    const actions = composer.closest('[data-pw-split-actions]') as HTMLElement
    expect(actions.parentElement!.lastElementChild).toBe(actions)
    expect(actions.style.overflowY).toBe('auto')
  })
})

// ── segmented-control always submits the value it shows ──────────────────────

const hidden = (name: string) => document.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement | null
const checkedPill = () => screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')?.textContent

const yesNo = [
  { label: 'Yes', value: 'true' },
  { label: 'No', value: 'false' },
]

describe('segmented-control carries a named hidden input with the value it shows', () => {
  it('the label written as the value selects that option and submits its VALUE', () => {
    mount(el(SegmentedControlBlock, 'k', 'segmented-control', { name: 'attending', value: 'No', options: yesNo }))
    expect(checkedPill()).toBe('No')
    expect(hidden('attending')?.value).toBe('false')
  })

  it('boolean option values are compared and submitted as text', () => {
    mount(
      el(SegmentedControlBlock, 'k', 'segmented-control', {
        name: 'declared',
        value: false,
        options: [
          { label: 'Yes', value: true },
          { label: 'No', value: false },
        ],
      })
    )
    expect(checkedPill()).toBe('No')
    expect(hidden('declared')?.value).toBe('false')
  })

  it('a value that matches no option falls back to the option on screen, never an invisible value', () => {
    mount(el(SegmentedControlBlock, 'k', 'segmented-control', { name: 'attending', value: 'maybe', options: yesNo }))
    expect(checkedPill()).toBe('Yes')
    expect(hidden('attending')?.value).toBe('true')
  })

  it('a bound value that changes after the first render re-selects', () => {
    const props = (value: string) => ({ name: 'attending', value, options: yesNo })
    const { rerender } = mount(el(SegmentedControlBlock, 'k', 'segmented-control', props('true')))
    expect(hidden('attending')?.value).toBe('true')
    rerender(el(SegmentedControlBlock, 'k', 'segmented-control', props('false')))
    expect(checkedPill()).toBe('No')
    expect(hidden('attending')?.value).toBe('false')
  })

  const form = () =>
    el(FormBlock, 'f', 'form', { submitLabel: 'Send' }, [
      el(SegmentedControlBlock, 'k', 'segmented-control', { name: 'attending', value: 'Yes', options: yesNo, stateKey: 'attending' }),
    ])
  const submitted = async (events: Ev[]) => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    return events.filter((e) => e.type === 'form:submit').map((e) => e.payload?.values)
  }

  it('in a form, the named value is submitted when the visitor never touched it', async () => {
    const { events } = mount(form())
    expect(await submitted(events)).toEqual([{ attending: 'true' }])
  })

  it('in a form, the named value is submitted after a click', async () => {
    const { events } = mount(form())
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'No' }))
    })
    expect(await submitted(events)).toEqual([{ attending: 'false' }])
  })
})
