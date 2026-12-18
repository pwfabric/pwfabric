/**
 * form.checkbox and form.select (Lit), drawn by the engine's renderer.
 * Ported from foundation's form-controls (select; checkbox drawn, forced
 * colours), pass4-checkbox-target, select-options-and-table-headers (select
 * part), shared2-forms / touch-date-labels (touch targets, hideLabel, names)
 * and shared4-a (the empty option).
 *
 * Changed assertions:
 * - every "the CSS contains …" check reads all of the document's style
 *   elements, as before; a Lit block's CSS is among them (in the head) rather
 *   than inside the block.
 * - select-options "a bound value that arrives before its options": the React
 *   test re-rendered the block; here the page is redrawn with the new props.
 * - the manifest-order checks are not repeated (the manifests are foundation's,
 *   copied unchanged; foundation's own tests cover them).
 * - the radio halves of "checkbox and radio are drawn" are dropped (radio is
 *   not ported).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, fireEvent, act, screen } from '@testing-library/react'
import { draw, type Placed } from './support/draw.js'
import { STANDINS, allCss, phoneRule } from './forms-standins.js'
import { CONTROL_BORDER } from '../atoms/lib/_shared-utils.js'
import { normaliseOptions } from '../atoms/blocks/form/select/component.js'

afterEach(cleanup)
type Ev = { type: string; blockId?: string; payload?: Record<string, unknown> }
const page = (blocks: Placed[] | Placed) => draw(blocks as Placed[], { extra: STANDINS }) as unknown as { events: Ev[]; container: HTMLElement; redraw(b: Placed[]): void }
const select = (id: string, props: Record<string, unknown>): Placed => ({ id, type: 'select', props })
const checkbox = (id: string, props: Record<string, unknown>): Placed => ({ id, type: 'checkbox', props })

describe('checkbox is drawn, not left to the browser', () => {
  it('an unticked checkbox: control edge on the card, no mark', () => {
    page(checkbox('c', { name: 'c', label: 'News' }))
    const st = document.getElementById('c-box')!.getAttribute('style') ?? ''
    expect(st).toContain('appearance: none')
    expect(st).toContain(CONTROL_BORDER)
    expect(st).toContain('var(--pw-color-card)')
    expect(document.querySelector('[data-pw-check-mark]')).toBeNull()
  })

  it('a ticked checkbox: primary fill and an on-primary mark, driven by its state', () => {
    const r = page(checkbox('c', { name: 'c', label: 'News', stateKey: 'news' }))
    const box = document.getElementById('c-box') as HTMLInputElement
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    expect(box.getAttribute('style')).toContain('background-color: var(--pw-color-primary)')
    const mark = document.querySelector('[data-pw-check-mark]') as SVGElement
    expect(mark.getAttribute('aria-hidden')).toBe('true')
    expect(mark.getAttribute('stroke')).toBe('var(--pw-color-text-on-primary)')
    expect(r.events.at(-1)).toMatchObject({ type: 'input:change', blockId: 'c', payload: { value: true, inputId: 'c', checked: true, name: 'c', action: { type: 'setState', key: 'news', value: true } } })
    fireEvent.click(box)
    expect(document.querySelector('[data-pw-check-mark]')).toBeNull()
    expect((document.querySelector('input[type=hidden][name=c]') as HTMLInputElement).value).toBe('false')
  })

  it('a group member sends its controlValue and posts no hidden twin', () => {
    const r = page(checkbox('a', { name: 'tags', value: 'a', label: 'A' }))
    expect(document.querySelector('input[type=hidden]')).toBeNull()
    fireEvent.click(document.getElementById('a-box')!)
    expect(r.events.at(-1)?.payload).toMatchObject({ value: true, controlValue: 'a' })
  })

  it('a new checked prop wins over the last click', () => {
    const r = page(checkbox('c', { name: 'c', label: 'News', checked: false }))
    fireEvent.click(document.getElementById('c-box')!)
    r.redraw([checkbox('c', { name: 'c', label: 'News', checked: true })])
    r.redraw([checkbox('c', { name: 'c', label: 'News', checked: false })])
    expect((document.getElementById('c-box') as HTMLInputElement).checked).toBe(false)
  })

  it('forced colours hand it back to the system control', () => {
    page(checkbox('c', { name: 'c', label: 'News' }))
    expect(allCss()).toMatch(/@media \(forced-colors: active\) \{[^}]*\[data-pw-check-box\][^}]*appearance: auto !important/)
  })
})

describe('pass4: checkbox in a form', () => {
  it('two refused boxes get two different message ids, each naming its own box', async () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Join' }, children: [
      checkbox('terms', { name: 'terms', label: 'I agree to the terms', required: true }),
      checkbox('age', { name: 'age', label: 'I am over 16', required: true }),
    ] })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Join' })) })
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map((b) => b.getAttribute('aria-describedby'))).toEqual(['terms-box-error', 'age-box-error'])
    expect(document.getElementById('terms-box-error')?.hasAttribute('data-pw-field-error')).toBe(true)
    expect(document.getElementById('terms-box-error')?.textContent).toBe('Tick this box to go on.')
  })

  it('the phone rule grows the box to 24px', () => {
    page(checkbox('c', { name: 'c', label: 'News' }))
    expect(allCss()).toContain('[data-pw-check-box] { width: 24px !important; height: 24px !important; }')
  })

  it('the drawn box keeps the 44px row, and its mark grows with the box', () => {
    page(checkbox('c', { name: 'c', label: 'News', checked: true }))
    expect(allCss()).toContain('[data-pw-row-hit] { min-height: 44px !important; }')
    const row = document.querySelector('[data-pw-row-hit]') as HTMLElement
    expect(row.tagName).toBe('LABEL')
    const mark = row.querySelector('[data-pw-check-mark]') as SVGElement
    expect(mark.getAttribute('width')).toBe('100%')
    expect(mark.parentElement?.contains(document.getElementById('c-box'))).toBe(true)
    expect(mark.style.position).toBe('absolute')
    expect(mark.parentElement?.style.position).toBe('relative')
  })

  it('shared2-forms: checkbox rows are 44px on a phone', () => {
    page(checkbox('c', { label: 'Agree', name: 'agree' }))
    expect(document.querySelectorAll('[data-pw-row-hit]').length).toBe(1)
    expect(allCss()).toContain('min-height: 44px')
  })
})

describe('select', () => {
  it('accepts plain strings and data records as options', () => {
    expect(normaliseOptions(['A', 'B'])).toEqual([{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }])
    expect(normaliseOptions([{ id: 'lon', name: 'London' }], 'id', 'name')).toEqual([{ value: 'lon', label: 'London' }])
  })

  it('selects its bound defaultValue and draws a chevron', () => {
    page(select('sort', { name: 'sort', options: ['new', 'old'], defaultValue: 'old' }))
    const sel = document.getElementById('sort-select') as HTMLSelectElement
    expect(sel.value).toBe('old')
    expect(sel.style.borderRadius).toBe('var(--pw-border-radius)')
    expect(document.querySelector('#sort svg polyline')).not.toBeNull()
  })

  it('a multi-select takes a comma list and emits the whole set', () => {
    const { events } = page(select('m', { name: 'm', multiple: true, options: ['a', 'b', 'c'], defaultValue: 'a,c', stateKey: 'm' }))
    const sel = document.getElementById('m-select') as HTMLSelectElement
    expect(Array.from(sel.selectedOptions, (o) => o.value)).toEqual(['a', 'c'])
    fireEvent.change(sel)
    const change = events.find((e) => e.type === 'input:change')
    expect(change?.payload?.value).toEqual(['a', 'c'])
    expect(change?.payload?.action).toEqual({ type: 'setState', key: 'm', value: ['a', 'c'] })
  })

  it('no placeholder unless one is written', () => {
    page(select('s', { name: 's', options: ['A'] }))
    expect(document.body.textContent).not.toMatch(/Select an option/)
  })
})

describe('select: a bound value that arrives before its options', () => {
  it('is kept until the options contain it, then shown', () => {
    const r = page(select('s', { name: 'clinic', defaultValue: '', options: [] }))
    r.redraw([select('s', { name: 'clinic', defaultValue: 'north', options: [] })])
    r.redraw([select('s', { name: 'clinic', defaultValue: 'north', options: [{ value: 'south', label: 'South' }, { value: 'north', label: 'North' }] })])
    expect((document.getElementById('s-select') as HTMLSelectElement).value).toBe('north')
  })
  it('a multi-select keeps its bound set the same way', () => {
    const r = page(select('m', { name: 'm', multiple: true, defaultValue: 'a,c', options: [] }))
    r.redraw([select('m', { name: 'm', multiple: true, defaultValue: 'a,c', options: ['a', 'b', 'c'] })])
    const sel = document.getElementById('m-select') as HTMLSelectElement
    expect(Array.from(sel.selectedOptions, (o) => o.value)).toEqual(['a', 'c'])
  })
  it("the visitor's own choice survives options that re-arrive unchanged", () => {
    const opts = ['a', 'b', 'c']
    const r = page(select('s', { name: 's', defaultValue: 'a', options: opts }))
    fireEvent.change(document.getElementById('s-select') as HTMLSelectElement, { target: { value: 'c' } })
    r.redraw([select('s', { name: 's', defaultValue: 'a', options: [...opts] })])
    expect((document.getElementById('s-select') as HTMLSelectElement).value).toBe('c')
  })
})

describe('select disabledKey / enabledKey / disabledSuffix', () => {
  const rows = [{ id: 's', name: 'S', soldOut: false }, { id: 'm', name: 'M', soldOut: true }, { id: 'l', name: 'L', stock: { out: 1 } }]
  const opts = (props: Record<string, unknown>, options: unknown[] = rows): HTMLOptionElement[] => {
    const { container } = page(select('size', { label: 'Size', options, valueKey: 'id', labelKey: 'name', ...props }))
    const out = [...container.querySelectorAll('option')].filter((o) => o.value !== '')
    return out
  }
  it('a truthy field disables its option; the others stay choosable', () => {
    expect(opts({ disabledKey: 'soldOut' }).map((o) => [o.value, o.disabled])).toEqual([['s', false], ['m', true], ['l', false]])
  })
  it('a dotted path reaches a nested field', () => {
    expect(opts({ disabledKey: 'stock.out' }).map((o) => o.disabled)).toEqual([false, false, true])
  })
  it('unset, no option is disabled', () => {
    expect(opts({}).some((o) => o.disabled)).toBe(false)
  })
  const stock = [{ id: 's', name: 'S', stock: 3, inv: { n: 0 } }, { id: 'm', name: 'M', stock: 0, inv: { n: 2 } }, { id: 'l', name: 'L', stock: null, inv: { n: 1 } }, { id: 'xl', name: 'XL' }]
  it('enabledKey: stock 3 is enabled; stock 0, null or missing is disabled', () => {
    expect(opts({ enabledKey: 'stock' }, stock).map((o) => [o.value, o.disabled])).toEqual([['s', false], ['m', true], ['l', true], ['xl', true]])
  })
  it('enabledKey: a dotted path reaches a nested field', () => {
    expect(opts({ enabledKey: 'inv.n' }, stock).map((o) => [o.value, o.disabled])).toEqual([['s', true], ['m', false], ['l', false], ['xl', true]])
  })
  it('with disabledKey too, either one disables', () => {
    const both = [{ id: 'a', name: 'A', stock: 2, hidden: true }, { id: 'b', name: 'B', stock: 0 }, { id: 'c', name: 'C', stock: 1 }]
    expect(opts({ enabledKey: 'stock', disabledKey: 'hidden' }, both).map((o) => [o.value, o.disabled])).toEqual([['a', true], ['b', true], ['c', false]])
  })
  const two = [{ id: 's', name: 'S', stock: 3 }, { id: 'm', name: 'M', stock: 0 }]
  it('disabledSuffix is appended to every disabled option, and only to them', () => {
    expect(opts({ enabledKey: 'stock', disabledSuffix: ' — Tükendi' }, two).map((o) => o.textContent)).toEqual(['S', 'M — Tükendi'])
  })
  it('disabledSuffix unset, no word is added', () => {
    expect(opts({ enabledKey: 'stock' }, two).map((o) => o.textContent)).toEqual(['S', 'M'])
  })
})

describe('shared4-a: the empty option only when it means something', () => {
  const o = [{ label: 'Home', value: 'home' }, { label: 'Studio', value: 'studio' }]
  const values = (c: HTMLElement) => [...c.querySelectorAll('option')].map((x) => x.value)
  it('a chosen value and no placeholder: only the options', () => {
    const { container } = page(select('s', { label: 'Kit', options: o, defaultValue: 'studio' }))
    expect(values(container)).toEqual(['home', 'studio'])
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('studio')
  })
  it('a placeholder: the empty option leads, with its text', () => {
    const { container } = page(select('s', { label: 'Kit', options: o, placeholder: 'Choose a kit' }))
    expect(values(container)).toEqual(['', 'home', 'studio'])
    expect(container.querySelector('option')?.textContent).toBe('Choose a kit')
  })
  it('nothing chosen and no placeholder: an empty option, so nothing is picked silently', () => {
    const { container } = page(select('s', { label: 'Kit', options: o }))
    expect(values(container)).toEqual(['', 'home', 'studio'])
    expect((container.querySelector('select') as HTMLSelectElement).value).toBe('')
  })
})

describe('touch-date-labels: select', () => {
  it('a real 44px box on a phone', () => {
    page(select('s', { label: 'Sort', options: ['A', 'B'] }))
    expect(screen.getByLabelText('Sort').hasAttribute('data-pw-select-touch')).toBe(true)
    expect(phoneRule('data-pw-select-touch')).toBe(true)
  })
  it('hideLabel keeps the label as the accessible name, off screen', () => {
    page(select('s', { label: 'Sort by', hideLabel: true, options: ['A'] }))
    const sel = screen.getByLabelText('Sort by')
    const label = document.querySelector(`label[for="${sel.id}"]`) as HTMLElement
    expect(label.style.position).toBe('absolute')
    expect(label.style.overflow).toBe('hidden')
  })
  it('no label: named by the placeholder, else by name', () => {
    page([select('s1', { placeholder: 'Any department', options: ['A'] }), select('s2', { name: 'region', options: ['A'] })])
    expect(screen.getByRole('combobox', { name: 'Any department' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'region' })).toBeTruthy()
  })
  it('a label wins over the fallback (no aria-label)', () => {
    page(select('s', { label: 'Sort', placeholder: 'Pick', options: ['A'] }))
    expect(screen.getByLabelText('Sort').getAttribute('aria-label')).toBeNull()
  })
})
