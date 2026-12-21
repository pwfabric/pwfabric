/**
 * form.input (Lit), drawn by the engine's renderer. Ported from foundation's
 * form-controls (step/min/max, no placeholder, focus ring), shared2-forms
 * (hidden carry field, patternMessage), touch-date-labels (44px, hideLabel,
 * names without a label), input-chip-repeater-fixes (the label names the
 * field; value follows its state key) and forms (the textarea-typed input
 * writes page state).
 *
 * Changed / dropped:
 * - shared2-forms "style.display none hides the label with the field": not
 *   ported — a mount block gets no `block.style` (ENGINE GAP), so the input
 *   cannot see the older `style.display: none` hide. (The engine wrapper
 *   still carries the style; the label is hidden with it when the wrapper is.)
 * - input-chip "inside the runtime wrapper": the engine's own wrapper here.
 * - "value follows its state key": the React test re-rendered the block with
 *   new props; here the page is redrawn with them (the same update path a
 *   state write takes).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, fireEvent, act, screen } from '@testing-library/react'
import { draw, type Placed } from './support/draw.js'
import { STANDINS, phoneRule } from './forms-standins.js'

afterEach(cleanup)
type Ev = { type: string; blockId?: string; payload?: Record<string, unknown> }
const input = (id: string, props: Record<string, unknown>): Placed => ({ id, type: 'input', props })
const page = (blocks: Placed[] | Placed) => draw(blocks as Placed[], { extra: STANDINS }) as unknown as { events: Ev[]; container: HTMLElement; redraw(b: Placed[]): void }

describe('input step, min, max; no outline:none', () => {
  it('passes step, min and max to the native input', () => {
    page(input('price', { name: 'price', type: 'number', step: 0.01, min: 0, max: 1000, required: true }))
    const el = document.getElementById('price-field') as HTMLInputElement
    expect(el.getAttribute('step')).toBe('0.01')
    expect(el.getAttribute('min')).toBe('0')
    expect(el.getAttribute('max')).toBe('1000')
    expect(el.required).toBe(true)
    expect(el.getAttribute('inputmode')).toBe('decimal')
  })
  it('a date input takes ISO min/max strings', () => {
    page(input('d', { name: 'd', type: 'date', min: '2026-01-01', step: 'any' }))
    expect((document.getElementById('d-field') as HTMLInputElement).getAttribute('min')).toBe('2026-01-01')
  })
  it('keeps the focus ring (no inline outline) and draws the control edge', () => {
    page(input('x', { name: 'x' }))
    const el = document.getElementById('x-field') as HTMLInputElement
    expect(el.style.outline).toBe('')
    expect(el.getAttribute('style')).toContain('--pw-color-control-border')
  })
  it('shows no placeholder unless one is written', () => {
    page(input('i', { name: 'i' }))
    expect((document.getElementById('i-field') as HTMLInputElement).hasAttribute('placeholder')).toBe(false)
    expect(document.body.textContent).not.toMatch(/Enter value|Enter text/)
  })
})

describe('shared2-forms: input', () => {
  it('type hidden is a carry field: no label on screen, its value submitted', async () => {
    const { events } = page({ id: 'f', type: 'form', props: { submitLabel: 'Book' }, children: [input('carry', { type: 'hidden', name: 'treatment', label: 'Treatment', defaultValue: 'cut' })] })
    expect(document.body.textContent).not.toContain('Treatment')
    // Not by role: jsdom's selector engine trips over an earlier :has() rule and then takes the form's own wrapper for the hidden one. A browser hides the field's wrapper only.
    const book = document.querySelector('form button') as HTMLButtonElement
    expect(book.textContent).toContain('Book')
    await act(async () => { fireEvent.click(book) })
    const submit = events.find((e) => e.type === 'form:submit')
    expect((submit?.payload?.values as Record<string, unknown>).treatment).toBe('cut')
  })

  it('patternMessage replaces the browser message under the field', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Send' }, children: [input('pc', { name: 'postcode', label: 'Postcode', pattern: '[A-Z]{2}[0-9] [0-9][A-Z]{2}', patternMessage: 'Enter a postcode like XX1 2AB' })] })
    const field = screen.getByLabelText('Postcode') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'nope' } })
    expect(field.validationMessage).toBe('Enter a postcode like XX1 2AB')
    fireEvent.change(field, { target: { value: 'XX1 2AB' } })
    expect(field.validationMessage).toBe('')
  })
})

describe('touch-date-labels: input', () => {
  it('a real 44px box on a phone', () => {
    page(input('i', { label: 'Name', name: 'n' }))
    expect(screen.getByLabelText('Name').hasAttribute('data-pw-input-touch')).toBe(true)
    expect(phoneRule('data-pw-input-touch')).toBe(true)
  })
  it('hideLabel keeps the label as the accessible name, off screen', () => {
    page(input('i', { label: 'Search', hideLabel: true }))
    const el = screen.getByLabelText('Search')
    const label = document.querySelector(`label[for="${el.id}"]`) as HTMLElement
    expect(label.style.position).toBe('absolute')
    expect(label.style.overflow).toBe('hidden')
  })
  it('no label: named by the placeholder, else by name', () => {
    page([input('i1', { placeholder: 'Search people' }), input('i2', { name: 'email' })])
    expect(screen.getByRole('textbox', { name: 'Search people' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'email' })).toBeTruthy()
  })
})

describe('input-chip-repeater: the label names the field', () => {
  it("the visible label is the input's accessible name, inside the engine wrapper", () => {
    page(input('email', { name: 'email', type: 'email', label: 'Work email' }))
    const field = screen.getByLabelText('Work email')
    expect(field.tagName).toBe('INPUT')
    expect(field.id).not.toBe('email')
  })
  it('a textarea-typed input is named by its label too', () => {
    page(input('note', { name: 'note', type: 'textarea', label: 'Note' }))
    expect(screen.getByLabelText('Note').tagName).toBe('TEXTAREA')
  })
  it('repeated copies (runtime-suffixed ids) each get their own label target', () => {
    page([input('qty--0', { name: 'qty', label: 'Quantity A' }), input('qty--1', { name: 'qty', label: 'Quantity B' })])
    const a = screen.getByLabelText('Quantity A')
    const b = screen.getByLabelText('Quantity B')
    expect(a).not.toBe(b)
    expect(a.id).not.toBe(b.id)
  })
})

describe('input-chip-repeater: value follows its state key', () => {
  const q = (value: string) => [input('q', { name: 'q', type: 'search', label: 'Search', stateKey: 'q', value })]

  it('shows a value set from outside (a suggestion chip writes q)', () => {
    const r = page(q(''))
    const field = screen.getByLabelText('Search') as HTMLInputElement
    expect(field.value).toBe('')
    r.redraw(q('noise'))
    expect(screen.getByLabelText('Search')).toBe(field)
    expect(field.value).toBe('noise')
  })

  it('typing is not undone by its own echo, nor by a stale one, and the field is not remounted', () => {
    const r = page(q(''))
    const field = screen.getByLabelText('Search') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'b' } })
    fireEvent.change(field, { target: { value: 'bu' } })
    r.redraw(q('b'))
    expect(field.value).toBe('bu')
    r.redraw(q('bu'))
    expect(screen.getByLabelText('Search')).toBe(field)
    expect(field.value).toBe('bu')
    const actions = r.events.map((e) => e.payload?.action).filter(Boolean)
    expect(actions.at(-1)).toEqual({ type: 'setState', key: 'q', value: 'bu' })
    r.redraw(q(''))
    expect(field.value).toBe('')
  })

  it('an unresolved binding is not a value', () => {
    page(q('{{state.q}}'))
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('')
  })
})

describe('input:change payload and words', () => {
  it('sends value, inputId, name and the setState action; typing (input) and change are one report', () => {
    const r = page(input('note', { name: 'note', type: 'textarea', stateKey: 'note' }))
    const area = document.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.input(area, { target: { value: 'We are coming\nTwo people' } })
    fireEvent.change(area)
    const changes = r.events.filter((e) => e.type === 'input:change')
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ blockId: 'note', payload: { value: 'We are coming\nTwo people', inputId: 'note', name: 'note', action: { type: 'setState', key: 'note', value: 'We are coming\nTwo people' } } })
  })
  it('without a stateKey nothing is written', () => {
    const r = page(input('note', { name: 'note' }))
    fireEvent.change(document.getElementById('note-field')!, { target: { value: 'x' } })
    expect(r.events.map((e) => e.payload?.action).filter(Boolean)).toEqual([])
  })
  it('a required field marks its label with *', () => {
    page(input('n', { name: 'n', label: 'Name', required: true }))
    expect(document.querySelector('label')!.textContent).toBe('Name *')
  })
  it('a new defaultValue starts the field again from it', () => {
    const r = page(input('n', { name: 'n', label: 'Name', defaultValue: 'a' }))
    const field = document.getElementById('n-field') as HTMLInputElement
    expect(field.value).toBe('a')
    r.redraw([input('n', { name: 'n', label: 'Name', defaultValue: 'b' })])
    expect((document.getElementById('n-field') as HTMLInputElement).value).toBe('b')
  })
  it('a pack affix icon is drawn, decorative', () => {
    page(input('s', { name: 's', label: 'S', leadingIcon: 'search' }))
    const affix = document.querySelector('[data-affix="leading"]') as HTMLElement
    expect(affix.getAttribute('aria-hidden')).toBe('true')
    expect(affix.querySelector('svg')!.innerHTML).toContain('circle')
    expect((document.getElementById('s-field') as HTMLInputElement).style.paddingLeft).toBe('36px')
  })
})
