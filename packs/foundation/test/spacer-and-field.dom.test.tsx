/**
 * spacer: an empty block that holds space on the theme's spacing scale.
 * field: a label, hint and error for a control that has none of its own — any
 * control, found by its element, not by its block type.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { SpacerBlock } from '../atoms/blocks/layout/spacer/component.js'
import { FieldBlock } from '../atoms/blocks/form/field/component.js'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function el(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode, style?: Record<string, unknown>) {
  const Comp = C as AnyBlock
  return (
    <Comp key={id} props={applied(type, props)} block={{ id, type, props, layout: {}, style }} context={{ interactionMode: 'live' }}>
      {children}
    </Comp>
  )
}

/** A control from a pack Field does not know: a combobox drawn as a div with a role, no label of its own. */
function ForeignCombobox({ late = false }: { late?: boolean }) {
  const [shown, setShown] = React.useState(!late)
  React.useEffect(() => {
    if (late) setShown(true)
  }, [late])
  return <div data-foreign="">{shown ? <div role="combobox" aria-expanded="false" tabIndex={0} /> : null}</div>
}

describe('spacer', () => {
  const spacer = (props: Record<string, unknown>, style?: Record<string, unknown>) => {
    const { container } = render(el(SpacerBlock, 's', 'spacer', props, undefined, style))
    return container.querySelector('[data-block-type="spacer"]') as HTMLElement
  }
  it('holds the md token vertically by default, hidden from assistive technology, with no words', () => {
    const s = spacer({})
    expect(s.getAttribute('aria-hidden')).toBe('true')
    expect(s.textContent).toBe('')
    expect(s.style.height).toBe('var(--pw-space-md, 1rem)')
    expect(s.style.width).toBe('100%')
    expect(s.style.flex).toBe('0 0 auto')
  })
  it('reads every theme token, base, pixels and CSS lengths', () => {
    expect(spacer({ size: 'xxl' }).style.height).toBe('var(--pw-space-xxl, 3rem)')
    expect(spacer({ size: 'xs' }).style.height).toBe('var(--pw-space-xs, 0.25rem)')
    expect(spacer({ size: 'base' }).style.height).toBe('var(--pw-spacing-base, 1rem)')
    expect(spacer({ size: 24 }).style.height).toBe('24px')
    expect(spacer({ size: '40' }).style.height).toBe('40px')
    expect(spacer({ size: '2.5rem' }).style.height).toBe('2.5rem')
  })
  it('horizontal holds width, and 0 height, so it adds no line', () => {
    const s = spacer({ axis: 'horizontal', size: 'lg' })
    expect(s.style.width).toBe('var(--pw-space-lg, 1.5rem)')
    expect(s.style.minWidth).toBe('var(--pw-space-lg, 1.5rem)')
    expect(['0', '0px']).toContain(s.style.height)
    expect(s.getAttribute('data-axis')).toBe('horizontal')
  })
  it('declares fill sizing when vertical and intrinsic when horizontal', () => {
    const sizing = (SpacerBlock as unknown as { sizing: (p: Record<string, unknown>) => string }).sizing
    expect(sizing({})).toBe('fill')
    expect(sizing({ axis: 'vertical' })).toBe('fill')
    expect(sizing({ axis: 'horizontal' })).toBe('intrinsic')
  })
  it('a page style still wins', () => {
    expect(spacer({ size: 'md' }, { height: '7px' }).style.height).toBe('7px')
  })
})

describe('field', () => {
  it('names a native control: <label for>, aria-labelledby, and the control gets an id when it has none', () => {
    render(el(FieldBlock, 'f1', 'field', { label: 'Nickname' }, <input data-plain="" />))
    const input = document.querySelector('[data-plain]') as HTMLInputElement
    expect(input.id).toBe('f1-control')
    const label = document.getElementById('f1-label') as HTMLLabelElement
    expect(label.htmlFor).toBe('f1-control')
    expect(input.getAttribute('aria-labelledby')).toBe('f1-label')
    expect(screen.getByRole('textbox', { name: 'Nickname' })).toBe(input)
  })
  it('keeps a control id it already has', () => {
    render(el(FieldBlock, 'f2', 'field', { label: 'Code' }, <input id="own" />))
    expect((document.getElementById('f2-label') as HTMLLabelElement).htmlFor).toBe('own')
  })
  it('names a control it does not know by its role (aria-labelledby, no for), and a label click focuses it', () => {
    render(el(FieldBlock, 'f3', 'field', { label: 'City' }, <ForeignCombobox />))
    const box = screen.getByRole('combobox', { name: 'City' })
    expect(box.id).toBe('f3-control')
    const label = document.getElementById('f3-label') as HTMLLabelElement
    expect(label.hasAttribute('for')).toBe(false)
    fireEvent.click(label)
    expect(document.activeElement).toBe(box)
  })
  it('wires a control the child draws later', async () => {
    render(el(FieldBlock, 'f4', 'field', { label: 'Later', hint: 'Pick one' }, <ForeignCombobox late />))
    await act(async () => {})
    const box = screen.getByRole('combobox', { name: 'Later' })
    expect(box.getAttribute('aria-describedby')).toBe('f4-hint')
  })
  it('hint and error: aria-describedby, aria-invalid while the error shows, removed when it goes', () => {
    const { rerender } = render(el(FieldBlock, 'f5', 'field', { label: 'E-mail', hint: 'We reply here', error: 'That is not an address' }, <input />))
    const input = screen.getByRole('textbox', { name: 'E-mail' })
    expect(input.getAttribute('aria-describedby')).toBe('f5-hint f5-error')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById('f5-hint')!.textContent).toBe('We reply here')
    expect(document.getElementById('f5-error')!.textContent).toBe('That is not an address')
    rerender(el(FieldBlock, 'f5', 'field', { label: 'E-mail', hint: 'We reply here', error: '' }, <input />))
    expect(input.getAttribute('aria-describedby')).toBe('f5-hint')
    expect(input.hasAttribute('aria-invalid')).toBe(false)
    expect(document.getElementById('f5-error')).toBeNull()
  })
  it('an unresolved binding is no word', () => {
    render(el(FieldBlock, 'f6', 'field', { label: 'Name', error: '{{state.err}}' }, <input />))
    expect(document.getElementById('f6-error')).toBeNull()
    expect(screen.getByRole('textbox').hasAttribute('aria-invalid')).toBe(false)
  })
  it('required: a marker hidden from assistive technology and aria-required, not a submit rule', () => {
    render(el(FieldBlock, 'f7', 'field', { label: 'Name', required: true }, <input />))
    const input = screen.getByRole('textbox', { name: 'Name' })
    expect(input.getAttribute('aria-required')).toBe('true')
    expect(input.required).toBe(false)
    const star = document.querySelector('#f7-label [aria-hidden="true"]') as HTMLElement
    expect(star.textContent).toBe(' *')
  })
  it('hideLabel keeps the name but does not draw it', () => {
    render(el(FieldBlock, 'f8', 'field', { label: 'Search', hideLabel: true }, <input />))
    expect(screen.getByRole('textbox', { name: 'Search' })).toBeTruthy()
    expect((document.getElementById('f8-label') as HTMLElement).style.position).toBe('absolute')
  })
  it('draws no word of its own', () => {
    const { container } = render(el(FieldBlock, 'f9', 'field', {}, <input />))
    expect(container.textContent).toBe('')
    expect(container.querySelector('label')).toBeNull()
  })
  it('the label wins over a placeholder name the control gives itself (foundation input with no label)', () => {
    render(el(FieldBlock, 'f10', 'field', { label: 'Town' }, el(InputBlock, 'town', 'input', { name: 'town', placeholder: 'e.g. Izmir' })))
    expect(screen.getByRole('textbox', { name: 'Town' })).toBeTruthy()
  })
  it('the label looks like the input label, and the notes sit under the control', () => {
    render(el(FieldBlock, 'f11', 'field', { label: 'A', hint: 'h', error: 'e' }, <input />))
    const label = document.getElementById('f11-label') as HTMLElement
    const own = render(el(InputBlock, 'in', 'input', { label: 'B' })).container.querySelector('label') as HTMLElement
    for (const k of ['fontSize', 'fontWeight', 'lineHeight', 'marginBottom', 'color', 'display'] as const) expect(label.style[k]).toBe(own.style[k])
    const order = Array.from(document.querySelector('[data-block-id="f11"]')!.children).map((c) => c.id || c.getAttribute('data-pw-field-control') !== null && 'control')
    expect(order).toEqual(['f11-label', 'control', 'f11-hint', 'f11-error'])
  })
  it('form.form refuses an empty required control: its own note joins the hint, and the hint stays when it goes', async () => {
    render(
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        {el(FormBlock, 'form', 'form', { submitLabel: 'Send' }, [
          el(FieldBlock, 'f12', 'field', { label: 'Topic', hint: 'One word' }, el(InputBlock, 'topic', 'input', { name: 'topic', required: true })),
        ])}
      </BehaviorSurfaceProvider>,
    )
    const input = screen.getByRole('textbox', { name: 'Topic' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ')
    expect(ids).toContain('f12-hint')
    expect(ids.length).toBe(2)
    await act(async () => {
      fireEvent.change(input, { target: { value: 'tea' } })
    })
    await act(async () => {})
    expect(input.getAttribute('aria-describedby')).toBe('f12-hint')
  })
  it('first paint (server render): label, hint and error are drawn with their ids, and nothing names a child element yet', () => {
    const html = renderToString(
      el(FieldBlock, 'f13', 'field', { label: 'City', hint: 'Where you live', error: 'Pick a city', required: true }, <ForeignCombobox />),
    )
    expect(html).toContain('id="f13-label"')
    expect(html).toContain('id="f13-hint"')
    expect(html).toContain('id="f13-error"')
    expect(html).not.toContain(' for=')
  })
  it('declares form-field children and the words it shows as copy props without defaults', async () => {
    const { propsOf } = await import('../../test-support/applied-props.js')
    const props = propsOf('field')
    for (const n of ['label', 'hint', 'error']) {
      const d = props.find((x) => x.name === n) as { copy?: boolean; default?: unknown }
      expect(d.copy).toBe(true)
      expect(d.default).toBeUndefined()
    }
  })
})
