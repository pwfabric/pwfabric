/**
 * The form on an admin screen: the fields a server refused (a write's
 * `statusKeys.fields`, or a map of messages) are marked as the form's own
 * checks mark them, and a record can be shown read-only (`disabledWhen`)
 * until the visitor chooses to edit it. With neither prop the form draws as
 * before.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { SelectBlock } from '../atoms/blocks/form/select/component.js'
import { CheckboxBlock } from '../atoms/blocks/form/checkbox/component.js'
import { applied } from '../../test-support/applied-props.js'
import { TEST_APP_WORDS } from '../../test-support/app-words.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>
type Ev = { type: string; payload?: Record<string, unknown> }

const WORDS = { ...TEST_APP_WORDS, 'ui.form.refused': '{label} was not accepted.' }

function el(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode) {
  const Comp = C as AnyBlock
  return (
    <div key={id} data-block-wrapper={id}>
      <Comp props={{ ...applied(type, props), ...props }} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live' }}>
        {children}
      </Comp>
    </div>
  )
}

const fields = (): React.ReactNode[] => [
  el(InputBlock, 'title', 'input', { name: 'title', label: 'Title', defaultValue: 'Report' }),
  el(SelectBlock, 'status', 'select', { name: 'status', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }], defaultValue: 'open' }),
  el(CheckboxBlock, 'urgent', 'checkbox', { name: 'urgent', label: 'Urgent' }),
]

function mount(formProps: Record<string, unknown>, words: Record<string, string> = WORDS) {
  const events: Ev[] = []
  const tree = (p: Record<string, unknown>) => (
    <AppMessagesContext.Provider value={words}>
      <BehaviorSurfaceProvider surfaceId="t" onEvent={(e: unknown) => void events.push(e as Ev)}>
        {el(FormBlock, 'f', 'form', { submitLabel: 'Save', ...p }, fields())}
      </BehaviorSurfaceProvider>
    </AppMessagesContext.Provider>
  )
  const r = render(tree(formProps))
  return { events, rerender: (p: Record<string, unknown>) => r.rerender(tree(p)) }
}

const note = (name: string): string | null => {
  const f = document.querySelector(`[name="${name}"]:not([type="hidden"])`) as HTMLElement
  const id = f.getAttribute('aria-describedby')
  return id ? (document.getElementById(id)?.textContent ?? null) : null
}

describe('fieldErrors: what the server refused, under each field', () => {
  it('a list of names (statusKeys.fields) marks each field with the app word ui.form.refused', () => {
    mount({ fieldErrors: ['title', 'status'] })
    const title = document.querySelector('input[name="title"]')!
    expect(title.getAttribute('aria-invalid')).toBe('true')
    expect(note('title')).toBe('Title was not accepted.')
    expect(document.querySelector('select[name="status"]')!.getAttribute('aria-invalid')).toBe('true')
    expect(note('status')).toBe('Status was not accepted.')
    // The first refused field takes focus.
    expect(document.activeElement).toBe(title)
  })

  it('a map of name → message shows each message as written', () => {
    mount({ fieldErrors: { title: 'A record with this title exists.' } })
    expect(note('title')).toBe('A record with this title exists.')
    expect(document.querySelector('select[name="status"]')!.hasAttribute('aria-invalid')).toBe(false)
  })

  it('a field that posts through a hidden twin (a checkbox) marks the box the visitor sees', () => {
    mount({ fieldErrors: { urgent: 'Tick or untick this.' } })
    const box = document.querySelector('[data-block-wrapper="urgent"] input[type="checkbox"]')!
    expect(box.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toBe('Tick or untick this.')
  })

  it('the marks go when the list empties, and from a field as soon as it is changed', () => {
    const { rerender } = mount({ fieldErrors: ['title', 'status'] })
    const title = document.querySelector('input[name="title"]') as HTMLInputElement
    fireEvent.input(title, { target: { value: 'Report 2' } })
    expect(title.hasAttribute('aria-invalid')).toBe(false)
    expect(document.querySelector('select[name="status"]')!.getAttribute('aria-invalid')).toBe('true')
    rerender({ fieldErrors: [] })
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-pw-field-error]')).toHaveLength(0)
  })

  it('a name no field carries is ignored', () => {
    mount({ fieldErrors: ['nope'] })
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
  })
})

describe('disabledWhen: a record shown read-only', () => {
  it('every field is disabled and the submit is not drawn; the secondary control stays', () => {
    mount({ disabledWhen: true, secondaryLabel: 'Edit', secondaryAction: { type: 'setState', key: 'editing', value: true } })
    expect((document.querySelector('input[name="title"]') as HTMLInputElement).matches(':disabled')).toBe(true)
    expect((document.querySelector('select[name="status"]') as HTMLSelectElement).matches(':disabled')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('turning it off keeps what the fields hold and submits them', async () => {
    const { events, rerender } = mount({ disabledWhen: true })
    rerender({ disabledWhen: false })
    const title = document.querySelector('input[name="title"]') as HTMLInputElement
    expect(title.matches(':disabled')).toBe(false)
    fireEvent.change(title, { target: { value: 'Changed' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    const submit = events.find((e) => e.type === 'form:submit')!
    expect(submit.payload!.values).toMatchObject({ title: 'Changed', status: 'open', urgent: false })
  })

  it('the string "true" from a binding counts', () => {
    mount({ disabledWhen: 'true' })
    expect((document.querySelector('input[name="title"]') as HTMLInputElement).matches(':disabled')).toBe(true)
  })
})

describe('without the new props the form is as before', () => {
  it('no fieldset is drawn and nothing is marked', () => {
    mount({})
    expect(document.querySelector('fieldset')).toBeNull()
    expect(document.querySelectorAll('[aria-invalid]')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })
})
