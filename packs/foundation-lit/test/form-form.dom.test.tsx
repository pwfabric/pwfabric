/**
 * form.form (Lit), with the Lit input, select and checkbox inside, drawn by
 * the engine's renderer. Ported from foundation's forms, form-field-errors,
 * form-controls (payload, no English defaults), shared4-a (secondary
 * control), shared5 (password autocomplete), touch-date-labels (form
 * buttons), button-corners and control-states (form parts).
 *
 * Blocks foundation-lit does not port (segmented-control, textarea, radio,
 * text) are foundation's React blocks in the same page (forms-standins.tsx);
 * a hidden wizard step is a stand-in box with `display: none`; a bare control
 * the React tests put into the form is a stand-in `raw` block.
 *
 * Changed assertions:
 * - shared4-a "draws Back … and emits its action": foundation's press came
 *   from blockId `f-secondary`; a mount block's ctx.emit always sends its own
 *   id, so the Lit form sends it from `f` (ENGINE GAP, asserted as such). The
 *   payload (`{ action }`) is the same, and the runtime still runs it (next test).
 * - control-states "the press rule is drawn with the buttons": foundation
 *   read it in the block's static markup; a Lit block's CSS is in the
 *   document head, read there.
 * - field-errors: React wrapped each field in a hand-made `data-block-wrapper`;
 *   the engine's own wrapper carries the same attribute here.
 * - forms "the submitted event": values are read from the page's onEvent
 *   (ctx.emit), not the surface event bus.
 * - the form-entity bridge test documents an ENGINE GAP (see below).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'
import { AppMessagesContext, BlockSurfaceRenderer, DataBoundSurfaceRenderer } from '@pwfabric/runtime'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { PRESS_CSS } from '../atoms/lib/_shared-utils.js'
import { collectFormValues } from '../atoms/blocks/form/form/component.js'
import { draw, LIT, REACT, type Placed } from './support/draw.js'
import { TEST_APP_WORDS } from '../../test-support/app-words.js'
import { applied } from '../../test-support/applied-props.js'
import { STANDINS, allCss } from './forms-standins.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Ev = { type: string; blockId?: string; payload?: Record<string, unknown> }
const extra = STANDINS
const submits = (events: Ev[]) => events.filter((e) => e.type === 'form:submit')
const page = (blocks: Placed[] | Placed) => draw(blocks as Placed[], { extra }) as unknown as { events: Ev[]; container: HTMLElement; redraw(b: Placed[]): void }
const clickSubmit = async (label = 'Confirm my attendance') => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }))
  })
}

const attending = {
  name: 'attending', size: 'md', label: 'Are you coming?', value: 'true',
  options: [{ label: 'Yes', value: 'true' }, { label: 'No', value: '' }], stateKey: 'attending',
}

function rsvp(opts: { step: 1 | 2 | 3; noteRequired?: boolean }): Placed {
  const { step } = opts
  return {
    id: 'rsvp-form', type: 'form', props: { gap: 20, action: '', method: 'POST', submitLabel: 'Confirm my attendance' },
    children: [
      { id: 'step-1', type: 'step', props: { hidden: step !== 1 }, children: [
        { id: 'field-name', type: 'input', props: { name: 'name', type: 'text', label: 'Full name', required: true, stateKey: 'name' } },
        { id: 'field-email', type: 'input', props: { name: 'email', type: 'email', label: 'Email', required: true, stateKey: 'email' } },
      ] },
      { id: 'step-2', type: 'step', props: { hidden: step !== 2 }, children: [
        { id: 'field-attending', type: 'segmented-control', props: attending },
        { id: 'field-party-size', type: 'input', props: { min: 1, name: 'partySize', type: 'number', label: 'How many people?', required: true, stateKey: 'partySize' } },
        { id: 'field-menu-choice', type: 'select', props: { name: 'menuChoice', label: 'Menu choice', required: true, stateKey: 'menuChoice', placeholder: 'Pick one', options: [{ label: 'Meat', value: 'meat' }, { label: 'Vegan', value: 'vegan' }] } },
        { id: 'field-note', type: 'input', props: { name: 'note', type: 'text', label: 'Note', required: opts.noteRequired !== false, stateKey: 'note' } },
      ] },
      { id: 'step-3', type: 'step', props: { hidden: step !== 3 }, children: [{ id: 'summary', type: 'text', props: { content: 'Summary' } }] },
    ],
  }
}

const fill = (id: string, value: string) => fireEvent.change(document.getElementById(`${id}-field`) as HTMLElement, { target: { value } })
const fillAll = (exceptNote = false) => {
  fill('field-name', 'Alice Smith')
  fill('field-email', 'alice@example.com')
  fill('field-party-size', '2')
  fireEvent.change(document.getElementById('field-menu-choice-select') as HTMLElement, { target: { value: 'vegan' } })
  if (!exceptNote) fill('field-note', 'We are coming')
}

describe('forms: a segmented control inside a Lit form is submitted', () => {
  it('sends the shown answer when the visitor never touched it', async () => {
    const { events } = page(rsvp({ step: 3 }))
    fillAll()
    await clickSubmit()
    expect(submits(events)).toHaveLength(1)
    expect(submits(events)[0]?.payload?.values).toMatchObject({ attending: 'true', name: 'Alice Smith', note: 'We are coming', menuChoice: 'vegan', partySize: '2' })
    expect(submits(events)[0]).toMatchObject({ blockId: 'rsvp-form', payload: { formId: 'rsvp-form' } })
    expect(typeof submits(events)[0]?.payload?.timestamp).toBe('number')
  })

  it('sends the answer the visitor picked', async () => {
    const { events } = page(rsvp({ step: 3 }))
    fillAll()
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'No', hidden: true })) })
    await clickSubmit()
    expect(submits(events)[0]?.payload?.values).toMatchObject({ attending: '' })
  })
})

describe('forms: a required field in a hidden step does not block the submit silently', () => {
  it('tells the visitor which hidden field is missing, instead of doing nothing', async () => {
    const { events } = page(rsvp({ step: 3 }))
    fillAll(true)
    await clickSubmit()
    expect(submits(events)).toHaveLength(0)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Note')
    expect(alert.textContent).not.toContain('Full name')
  })

  it('submits once the hidden field has a value, and clears the message', async () => {
    const { events } = page(rsvp({ step: 3 }))
    fillAll(true)
    await clickSubmit()
    expect(screen.queryByRole('alert')).not.toBeNull()
    fill('field-note', 'We are coming')
    await clickSubmit()
    expect(submits(events)).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a missing VISIBLE field gets its message inline and takes focus', async () => {
    const { events } = page(rsvp({ step: 2 }))
    fillAll(true)
    await clickSubmit()
    expect(submits(events)).toHaveLength(0)
    const field = document.getElementById('field-note-field') as HTMLInputElement
    expect(document.activeElement).toBe(field)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const note = document.getElementById(field.getAttribute('aria-describedby') ?? '')
    expect(note?.hasAttribute('data-pw-field-error')).toBe(true)
    expect(note?.textContent).toBe('Fill in this field.')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.input(field, { target: { value: 'Window seat' } })
    expect(field.hasAttribute('aria-invalid')).toBe(false)
    expect(document.querySelector('[data-pw-field-error]')).toBeNull()
  })

  it('an optional field in a hidden step is no obstacle', async () => {
    const { events } = page(rsvp({ step: 3, noteRequired: false }))
    fillAll(true)
    await clickSubmit()
    expect(submits(events)).toHaveLength(1)
  })
})

describe('form-field-errors: every invalid field names its visible message', () => {
  it('text, e-mail, textarea, select, checkbox and radio group', async () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Send' }, children: [
      { id: 'name', type: 'input', props: { name: 'name', type: 'text', label: 'Name', required: true } },
      { id: 'mail', type: 'input', props: { name: 'email', type: 'email', label: 'E-mail', required: true } },
      { id: 'msg', type: 'textarea', props: { name: 'message', label: 'Message', required: true } },
      { id: 'topic', type: 'select', props: { name: 'topic', label: 'Topic', required: true, placeholder: 'Pick one', options: [{ label: 'A', value: 'a' }] } },
      { id: 'ok', type: 'checkbox', props: { name: 'consent', label: 'I agree', required: true } },
      { id: 'size', type: 'radio', props: { name: 'size', label: 'Size', required: true, options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }] } },
    ] })
    fireEvent.change(document.querySelector('input[name="email"]')!, { target: { value: 'not-an-address' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    const invalid = Array.from(document.querySelectorAll('[aria-invalid="true"]')) as HTMLElement[]
    const blocks = new Set(invalid.map((f) => f.closest('[data-block-wrapper]')?.getAttribute('data-block-wrapper')))
    for (const n of ['name', 'mail', 'msg', 'topic', 'ok', 'size']) expect(blocks, n).toContain(n)
    for (const f of invalid) {
      const note = document.getElementById(f.getAttribute('aria-describedby') ?? '')
      expect(note, f.getAttribute('name') ?? '').not.toBeNull()
      expect(note!.hasAttribute('data-pw-field-error')).toBe(true)
      expect(note!.textContent!.trim()).not.toBe('')
    }
  })

  it('input, textarea and select carry autocomplete', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Send' }, children: [
      { id: 'name', type: 'input', props: { name: 'name', type: 'text', label: 'Name', autocomplete: 'name' } },
      { id: 'addr', type: 'textarea', props: { name: 'address', label: 'Address', autocomplete: 'street-address' } },
      { id: 'country', type: 'select', props: { name: 'country', label: 'Country', autocomplete: 'country', options: [{ label: 'Türkiye', value: 'TR' }] } },
    ] })
    expect(document.querySelector('input[name="name"]')!.getAttribute('autocomplete')).toBe('name')
    expect(document.querySelector('textarea')!.getAttribute('autocomplete')).toBe('street-address')
    expect(document.querySelector('select')!.getAttribute('autocomplete')).toBe('country')
  })
})

describe('form-controls: the form payload is built from the form elements', () => {
  const formOf = (markup: string): HTMLFormElement => {
    const host = document.createElement('div')
    host.innerHTML = `<form>${markup}</form>`
    document.body.appendChild(host)
    return host.querySelector('form') as HTMLFormElement
  }
  afterEach(() => { document.body.innerHTML = '' })

  it('an unchecked yes/no checkbox is false, a checked one true', () => {
    expect(collectFormValues(formOf('<input type="checkbox" name="agree">'))).toEqual({ agree: false })
    expect(collectFormValues(formOf('<input type="checkbox" name="agree" checked>'))).toEqual({ agree: true })
    expect(collectFormValues(formOf('<input type="checkbox" name="agree" value="true">'))).toEqual({ agree: false })
    expect(collectFormValues(formOf('<input type="checkbox" name="agree" data-pw-value-type="boolean" value="yes" checked>'))).toEqual({ agree: true })
  })
  it('a checkbox group keeps every checked value, and [] when none', () => {
    expect(collectFormValues(formOf('<input type="checkbox" name="tags" value="a" checked><input type="checkbox" name="tags" value="b"><input type="checkbox" name="tags" value="c" checked>'))).toEqual({ tags: ['a', 'c'] })
    expect(collectFormValues(formOf('<input type="checkbox" name="tags" value="a"><input type="checkbox" name="tags" value="b">'))).toEqual({ tags: [] })
  })
  it('a multi-select keeps an array', () => {
    expect(collectFormValues(formOf('<select name="days" multiple><option value="mon" selected>Mon</option><option value="tue">Tue</option><option value="wed" selected>Wed</option></select>'))).toEqual({ days: ['mon', 'wed'] })
  })
  it('a radio group with nothing picked is present as ""', () => {
    const f = formOf('<input type="radio" name="size" value="s"><input type="radio" name="size" value="m">')
    expect(collectFormValues(f)).toEqual({ size: '' })
    ;(f.querySelector('input[value="m"]') as HTMLInputElement).checked = true
    expect(collectFormValues(f)).toEqual({ size: 'm' })
  })
  it('a name on several fields is not collapsed to the last one', () => {
    expect(collectFormValues(formOf('<input type="hidden" name="ids" value="1"><input type="hidden" name="ids" value="2">'))).toEqual({ ids: ['1', '2'] })
  })
  it('the hidden-fallback idiom resolves to the checkbox answer', () => {
    const f = formOf('<input type="hidden" name="news" value="false"><input type="checkbox" name="news" value="true">')
    expect(collectFormValues(f)).toEqual({ news: false })
    ;(f.querySelector('input[type=checkbox]') as HTMLInputElement).checked = true
    expect(collectFormValues(f)).toEqual({ news: true })
  })
  it('numbers stay strings, unnamed and disabled fields and buttons stay out', () => {
    expect(collectFormValues(formOf('<input type="number" name="qty" value="2"><input value="x"><input name="off" value="y" disabled><button name="go" value="1">Go</button>'))).toEqual({ qty: '2' })
  })

  it('the submitted event carries the same payload', async () => {
    const { events } = page({ id: 'f', type: 'form', props: { submitLabel: 'Save' }, children: [
      { id: 'name', type: 'input', props: { name: 'name', type: 'text' } },
      { id: 'cb', type: 'raw', props: { kind: 'checkbox', name: 'consent' } },
    ] })
    fireEvent.change(document.getElementById('name-field') as HTMLElement, { target: { value: 'Alice' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(submits(events)[0]?.payload?.values).toEqual({ name: 'Alice', consent: false })
  })

  it('a Lit checkbox posts true/false through its hidden twin', async () => {
    const { events } = page({ id: 'f', type: 'form', props: { submitLabel: 'Save', onSubmitAction: { type: 'setState', key: 'sent', value: true } }, children: [
      { id: 'news', type: 'checkbox', props: { name: 'news', label: 'News' } },
      { id: 'tag-a', type: 'checkbox', props: { name: 'tags', value: 'a', label: 'A', checked: true } },
      { id: 'tag-b', type: 'checkbox', props: { name: 'tags', value: 'b', label: 'B' } },
    ] })
    fireEvent.click(document.getElementById('news-box')!)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(submits(events)[0]?.payload).toMatchObject({ values: { news: true, tags: ['a'] }, action: { type: 'setState', key: 'sent', value: true } })
  })
})

describe('no English default labels', () => {
  it('a form without submitLabel uses the browser submit button, not "Submit"', () => {
    page({ id: 'f', type: 'form', props: {} })
    const submit = document.querySelector('input[type="submit"]') as HTMLInputElement
    expect(submit).not.toBeNull()
    expect(submit.hasAttribute('value')).toBe(false)
    expect(document.body.textContent).not.toContain('Submit')
  })
})

describe('form buttons', () => {
  const W = 'var(--pw-font-weight-heading, 600)'
  it('submit, secondary and reset read the heading weight like control.button', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Send', secondaryLabel: 'Back', showReset: true, resetLabel: 'Clear' } })
    const btn = (t: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === t) as HTMLElement
    expect(btn('Send').style.fontWeight).toBe(W)
    expect(btn('Back').style.fontWeight).toBe(W)
    expect(btn('Clear').style.fontWeight).toBe(W)
  })

  it('the form submit and reset buttons read the button corner token', () => {
    const { container } = page({ id: 'f', type: 'form', props: { submitLabel: 'Send', showReset: true, resetLabel: 'Clear' } })
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLElement[]
    expect(buttons.map((x) => x.textContent)).toEqual(expect.arrayContaining(['Send', 'Clear']))
    for (const x of buttons) expect(x.style.borderRadius).toBe('var(--pw-button-radius, var(--pw-border-radius))')
  })

  it('the submit and reset are at least 44px tall everywhere', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Save', showReset: true, resetLabel: 'Clear' } })
    expect(screen.getByRole('button', { name: 'Save' }).style.minHeight).toBe('44px')
    expect(screen.getByRole('button', { name: 'Clear' }).style.minHeight).toBe('44px')
  })

  it('the press rule is drawn with the buttons (changed: read in the document head)', () => {
    const { container } = page({ id: 'f', type: 'form', props: { submitLabel: 'Send', secondaryLabel: 'Back', resetLabel: 'Clear' } })
    expect(container.innerHTML).toContain('data-pw-press')
    expect(allCss()).toContain('[data-pw-press="sink"]')
    expect(PRESS_CSS).toContain('[data-pw-press="sink"]')
  })

  it('submitting: a spinner, aria-busy and no second submit', async () => {
    const r = page({ id: 'f', type: 'form', props: { submitLabel: 'Save', submittingWhen: true } })
    const b = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.getAttribute('aria-busy')).toBe('true')
    expect(b.querySelector('span[aria-hidden="true"]')).not.toBeNull()
    expect(submits(r.events)).toHaveLength(0)
  })

  it('resetWhen turning true clears the fields', () => {
    const r = page({ id: 'f', type: 'form', props: { submitLabel: 'Save', resetWhen: false }, children: [{ id: 'n', type: 'input', props: { name: 'n', label: 'N' } }] })
    fill('n', 'typed')
    expect((document.getElementById('n-field') as HTMLInputElement).value).toBe('typed')
    act(() => r.redraw([{ id: 'f', type: 'form', props: { submitLabel: 'Save', resetWhen: true }, children: [{ id: 'n', type: 'input', props: { name: 'n', label: 'N' } }] }]))
    expect((document.getElementById('n-field') as HTMLInputElement).value).toBe('')
  })
})

describe('shared4-a: a secondary control beside submit', () => {
  it('draws Back as a button that never submits, and emits its action', () => {
    const { events } = page({ id: 'f', type: 'form', props: { submitLabel: 'Next', secondaryLabel: 'Back', secondaryAction: { type: 'setState', key: 'step', value: 1 } } })
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back.getAttribute('type')).toBe('button')
    expect(back.id).toBe('f-secondary')
    expect(back.nextElementSibling?.textContent).toBe('Next')
    fireEvent.click(back)
    expect(submits(events)).toHaveLength(0)
    const click = events.find((e) => e.type === 'block:click')
    // CHANGED (engine gap): foundation sent it from 'f-secondary'; ctx.emit can only send the block's own id.
    expect(click?.blockId).toBe('f')
    expect(click?.payload).toEqual({ action: { type: 'setState', key: 'step', value: 1 } })
  })
  it('with an address it is a link', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Save', secondaryLabel: 'Cancel', secondaryHref: '/settings' } })
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/settings')
  })
  it('no label: no secondary control', () => {
    page({ id: 'f', type: 'form', props: { submitLabel: 'Save' } })
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
  it('the runtime runs the secondary action', () => {
    const surface = {
      id: 's',
      blocks: [
        { id: 'f', type: 'form', layout: DEFAULT_BLOCK_LAYOUT, props: applied('form', { submitLabel: 'Next', secondaryLabel: 'Back', secondaryAction: { type: 'setState', key: 'step', value: 1 } }) },
        { id: 't', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content: 'Step {{state.step}}' } },
      ],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { step: 2 } } }],
    }
    render(
      <AppMessagesContext.Provider value={TEST_APP_WORDS}>
        <DataBoundSurfaceRenderer surface={surface as never} components={{ form: LIT['form'], text: STANDINS['text'] } as never} />
      </AppMessagesContext.Provider>
    )
    expect(screen.getByText('Step 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Step 1')).toBeTruthy()
  })
})

describe('shared5: the password field says which password the browser may fill', () => {
  it('current-password when signing in, new-password in a form that registers', async () => {
    page({ id: 'f', type: 'form', props: { onSubmitAction: { type: 'auth:signIn', method: 'password' } }, children: [
      { id: 'p', type: 'input', props: { name: 'password', type: 'password', label: 'Password' } },
      { id: 'e', type: 'input', props: { name: 'email', type: 'email', label: 'E-mail' } },
    ] })
    await act(async () => {})
    expect((document.querySelector('input[name=password]') as HTMLInputElement).autocomplete).toBe('current-password')
    expect((document.querySelector('input[name=email]') as HTMLInputElement).autocomplete).toBe('email')
    cleanup()
    page({ id: 'f', type: 'form', props: { onSubmitAction: { type: 'auth:register', method: 'password' } }, children: [
      { id: 'p', type: 'input', props: { name: 'password', type: 'password', label: 'Password' } },
    ] })
    await act(async () => {})
    expect((document.querySelector('input[name=password]') as HTMLInputElement).autocomplete).toBe('new-password')
  })
})

/**
 * ENGINE GAP. A form wired to a data source by `platform/entities`
 * formBindings is written by the form→entity bridge, which listens for
 * `form:submit` on the SURFACE EVENT BUS (runtime forms/form-entity-bridge.ts,
 * attached in render/BehaviorSurfaceProvider.tsx). A React block emits on that
 * bus (`useSurfaceEvents().emit`); a mount block's `ctx.emit`
 * (render/mount-adapter.tsx) calls the renderer's `context.onEvent` directly,
 * so the bridge never hears a Lit form. The bridge's first act on a submit is
 * to write its `statusKeys.loading` key (`capability:form-status`), which is
 * what this test watches for.
 */
describe('engine gap: the form→entity bridge does not hear a mount form', () => {
  const surfaceWith = (components: Record<string, unknown>, onEvent: (e: Ev) => void) => (
    <AppMessagesContext.Provider value={TEST_APP_WORDS}>
      <BlockSurfaceRenderer
        surface={{
          id: 's',
          blocks: [{ id: 'f', type: 'form', layout: DEFAULT_BLOCK_LAYOUT, props: applied('form', { submitLabel: 'Save' }), children: [{ id: 'n', type: 'input', layout: DEFAULT_BLOCK_LAYOUT, props: applied('input', { name: 'n', label: 'N' }) }] }],
          capabilities: [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', sourceId: 'items', statusKeys: { loading: 'saving' } }] } }],
        } as never}
        components={components as never}
        onEvent={onEvent as never}
      />
    </AppMessagesContext.Provider>
  )
  const bridgeHeard = async (components: Record<string, unknown>): Promise<{ submitted: boolean; heard: boolean }> => {
    const events: Ev[] = []
    render(surfaceWith(components, (e) => events.push(e)))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    cleanup()
    return {
      submitted: events.some((e) => e.type === 'form:submit'),
      heard: events.some((e) => e.type === 'capability:form-status' && (e.payload?.action as { key?: string } | undefined)?.key === 'saving'),
    }
  }

  it('foundation (React): the submit reaches the page AND the bridge', async () => {
    expect(await bridgeHeard({ form: REACT['form'], input: REACT['input'] })).toEqual({ submitted: true, heard: true })
  })

  it('foundation-lit: the submit reaches the page, NOT the bridge (gap documented, expected to change once the engine routes ctx.emit through the bus)', async () => {
    expect(await bridgeHeard({ form: LIT['form'], input: LIT['input'] })).toEqual({ submitted: true, heard: false })
  })
})
