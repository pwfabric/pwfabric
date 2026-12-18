/**
 * WCAG 3.3.1 / 3.3.2 / 1.3.5 on every kind of field a form holds. On a refused
 * submit each visible invalid field — text, e-mail, long text, select,
 * checkbox, radio group — carries aria-invalid and aria-describedby
 * naming the message drawn under it; a personal field can say what the browser
 * may fill in (`autocomplete`), and the form's own patterns say it for theirs.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { SelectBlock } from '../atoms/blocks/form/select/component.js'
import { TextareaBlock } from '../atoms/blocks/form/textarea/component.js'
import { CheckboxBlock } from '../atoms/blocks/form/checkbox/component.js'
import { RadioBlock } from '../atoms/blocks/form/radio/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function el(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode) {
  const Comp = C as AnyBlock
  return (
    <div key={id} data-block-wrapper={id}>
      <Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live' }}>
        {children}
      </Comp>
    </div>
  )
}

function mountForm(fields: React.ReactNode[]) {
  render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      {el(FormBlock, 'f', 'form', { submitLabel: 'Send' }, fields)}
    </BehaviorSurfaceProvider>,
  )
}

describe('every invalid field names its visible message', () => {
  it('text, e-mail, textarea, select, checkbox and radio group', async () => {
    mountForm([
      el(InputBlock, 'name', 'input', { name: 'name', type: 'text', label: 'Name', required: true }),
      el(InputBlock, 'mail', 'input', { name: 'email', type: 'email', label: 'E-mail', required: true }),
      el(TextareaBlock, 'msg', 'textarea', { name: 'message', label: 'Message', required: true }),
      el(SelectBlock, 'topic', 'select', { name: 'topic', label: 'Topic', required: true, placeholder: 'Pick one', options: [{ label: 'A', value: 'a' }] }),
      el(CheckboxBlock, 'ok', 'checkbox', { name: 'consent', label: 'I agree', required: true }),
      el(RadioBlock, 'size', 'radio', { name: 'size', label: 'Size', required: true, options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }] }),
    ])
    fireEvent.change(document.querySelector('input[name="email"]')!, { target: { value: 'not-an-address' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    const invalid = Array.from(document.querySelectorAll('[aria-invalid="true"]')) as HTMLElement[]
    // By the block that drew the field (a checkbox posts through a hidden twin, so its box has no name).
    const blocks = new Set(invalid.map((f) => f.closest('[data-block-wrapper]')?.getAttribute('data-block-wrapper')))
    for (const n of ['name', 'mail', 'msg', 'topic', 'ok', 'size']) expect(blocks, n).toContain(n)
    for (const f of invalid) {
      const note = document.getElementById(f.getAttribute('aria-describedby') ?? '')
      expect(note, f.getAttribute('name') ?? '').not.toBeNull()
      expect(note!.hasAttribute('data-pw-field-error')).toBe(true)
      expect(note!.textContent!.trim()).not.toBe('')
    }
  })
})

describe('personal fields say what the browser may fill in', () => {
  it('input, textarea and select carry autocomplete', () => {
    mountForm([
      el(InputBlock, 'name', 'input', { name: 'name', type: 'text', label: 'Name', autocomplete: 'name' }),
      el(TextareaBlock, 'addr', 'textarea', { name: 'address', label: 'Address', autocomplete: 'street-address' }),
      el(SelectBlock, 'country', 'select', { name: 'country', label: 'Country', autocomplete: 'country', options: [{ label: 'Türkiye', value: 'TR' }] }),
    ])
    expect(document.querySelector('input[name="name"]')!.getAttribute('autocomplete')).toBe('name')
    expect(document.querySelector('textarea')!.getAttribute('autocomplete')).toBe('street-address')
    expect(document.querySelector('select')!.getAttribute('autocomplete')).toBe('country')
  })

})
