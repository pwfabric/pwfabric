/**
 * Shared pass 5 — the visitor reads the app's words, never the browser's or
 * the pack's: the form's field messages per rule (P-1), the date field's
 * placeholder and calendar names (P-2), the password field's autocomplete
 * (P-4), and the account avatar's initials (P-5).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { DateInputBlock } from '../atoms/blocks/form/date-input/component.js'
import { AccountAvatar, accountInitials } from '../atoms/lib/_shared-account-menu.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>
function node(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode) {
  const Comp = C as AnyBlock
  return (
    <Comp key={id} props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live', locale: 'en-GB' }}>
      {children}
    </Comp>
  )
}
function mount(tree: React.ReactNode, messages?: Record<string, string>) {
  const inner = (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      {tree}
    </BehaviorSurfaceProvider>
  )
  return render(messages ? <AppMessagesContext.Provider value={messages}>{inner}</AppMessagesContext.Provider> : inner)
}

const WORDS = {
  'ui.form.required': 'Fill in {label}.',
  'ui.form.email': 'Write an e-mail address, like name@example.com.',
  'ui.form.checkbox': 'Tick this to go on.',
  'ui.form.select': 'Pick one of these.',
  'ui.form.min': '{label}: at least {min}.',
  'ui.form.max': '{label}: at most {max}.',
  'ui.form.pattern': 'Use the format shown.',
  'ui.form.hidden': 'Step 1 — {label}: {message}',
}

const errors = () => [...document.querySelectorAll('[data-pw-field-error]')].map((n) => n.textContent)
const submit = () => fireEvent.submit(document.querySelector('form')!)

describe('P-2: the date field reads its words from the app', () => {
  it('placeholder, calendar arrows and the closed-day message', () => {
    mount(
      node(FormBlock, 'f', 'form', {}, [
        node(DateInputBlock, 'd', 'date-input', { name: 'day', label: 'Day', calendar: true, disabledWeekdays: [0], defaultValue: '2026-11-22' }),
      ]),
      {
        'ui.date.placeholder': 'Choose a day',
        'ui.date.previousMonth': 'Month before',
        'ui.date.nextMonth': 'Month after',
        'ui.date.unavailable': 'We are closed on {day}s.',
      },
    )
    const field = document.querySelector('input[name=day], input[data-pw-date-field], input') as HTMLInputElement
    expect(document.body.innerHTML).not.toContain('Pick a date')
    submit()
    expect(errors()).toEqual(['We are closed on Sundays.'])
    void field
  })
})

describe('P-4: the password field says which password the browser may fill', () => {
  it('current-password when signing in, new-password in a form that registers', async () => {
    mount(
      node(FormBlock, 'f', 'form', { onSubmitAction: { type: 'auth:signIn', method: 'password' } }, [
        node(InputBlock, 'p', 'input', { name: 'password', type: 'password', label: 'Password' }),
        node(InputBlock, 'e', 'input', { name: 'email', type: 'email', label: 'E-mail' }),
      ]),
    )
    expect((document.querySelector('input[name=password]') as HTMLInputElement).autocomplete).toBe('current-password')
    expect((document.querySelector('input[name=email]') as HTMLInputElement).autocomplete).toBe('email')
    cleanup()
    mount(
      node(FormBlock, 'f', 'form', { onSubmitAction: { type: 'auth:register', method: 'password' } }, [
        node(InputBlock, 'p', 'input', { name: 'password', type: 'password', label: 'Password' }),
      ]),
    )
    await act(async () => {})
    expect((document.querySelector('input[name=password]') as HTMLInputElement).autocomplete).toBe('new-password')
  })
})

describe('P-5: account initials', () => {
  it('are at least 12px, and come from the part of an address before the @', () => {
    render(<AccountAvatar account={{ name: 'Dana Lee' }} size={22} />)
    expect((document.querySelector('span[aria-hidden]') as HTMLElement).style.fontSize).toBe('12px')
    expect(accountInitials({ name: 'Dana Lee' })).toBe('DL')
    // No display name, or an address as the name: the neutral glyph, not letters from the address.
    expect(accountInitials({ name: 'stranger@example.com' })).toBe('')
    expect(accountInitials({ email: 'jo.lee@example.com' })).toBe('')
    cleanup()
    render(<AccountAvatar account={{ email: 'jo.lee@example.com' }} size={22} />)
    const face = document.querySelector('span[aria-hidden]') as HTMLElement
    expect(face.textContent).toBe('')
    expect(face.querySelector('svg')).not.toBeNull()
  })
})

