/**
 * overlay.modal (Lit), drawn by the engine's renderer. Ported from
 * foundation's modal-open-on-query, modal-sheet, scroll-lock (modal part),
 * shared2-overlays (modal part), shared4-b (modal part) and trigger-corners
 * (modal part).
 *
 * The dialog's content is a receipt child: a stand-in block (`probe`, a plain
 * React element passed through draw's `extra` registry) draws the same
 * `<input aria-label>` / `<button>` the React tests put inside.
 *
 * Changed assertions:
 * - modal-sheet "from the first frame": foundation drew its CSS inline
 *   (`container.innerHTML` contained the sheet rule); a Lit block puts its
 *   CSS in the document head once, so the rule is read from `document.head`.
 * - "opened from state by a page button": foundation's test drove `open`
 *   from a React parent's state; here the page's receipt is redrawn with
 *   `open: true` (the way a state write reaches a block on a page).
 * - the inert preview: foundation drew the children twice when inert; the Lit
 *   modal draws them once, in the preview box (asserted as such).
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import * as React from 'react'
import { cleanup, fireEvent, act, screen } from '@testing-library/react'
import { draw, type Placed } from './support/draw.js'
import { expectParity } from './support/parity.js'
import { MODAL_SHEET_CSS } from '../atoms/blocks/overlay/modal/component.js'
import { lockBodyScroll, OVERLAY_DISMISS_EVENT } from '../atoms/lib/_shared-utils.js'

/** A stand-in child block: whatever plain element a test puts in the dialog. */
const probe = (({ props }: { props: Record<string, unknown> }) =>
  props['kind'] === 'button' ? (
    <button type="button" data-testid={String(props['testid'] ?? '')}>{String(props['label'] ?? '')}</button>
  ) : props['kind'] === 'p' ? (
    <p>{String(props['label'] ?? '')}</p>
  ) : (
    <input aria-label={String(props['label'] ?? '')} />
  )) as unknown
const extra = { probe }
const input = (label: string): Placed => ({ id: `in-${label}`, type: 'probe', props: { label } })
const modal = (props: Record<string, unknown>, children: Placed[] = [], id = 'm'): Placed => ({ id, type: 'modal', props, children })

afterEach(() => {
  cleanup()
  document.body.style.overflow = ''
})
const overlay = (c: HTMLElement) => c.querySelector('[data-pw-modal-overlay]') as HTMLElement
const isOpen = (c: HTMLElement) => overlay(c).getAttribute('aria-hidden') !== 'true'

describe('modal openOnQuery', () => {
  beforeEach(() => window.history.replaceState({}, '', '/list'))
  afterEach(() => window.history.replaceState({}, '', '/'))
  const open = (props: Record<string, unknown>) => draw(modal({ title: 'New item', ...props }, [input('Name')]), { extra }).container

  it('is open while the address has the parameter, with any value', async () => {
    window.history.replaceState({}, '', '/list?new=1')
    let c!: HTMLElement
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
    cleanup()
    window.history.replaceState({}, '', '/list?new=')
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
  })

  it('stays closed without the parameter, and ignores the address when openOnQuery is not set', async () => {
    let c!: HTMLElement
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(false)
    cleanup()
    window.history.replaceState({}, '', '/list?new=1')
    await act(async () => { c = open({}) })
    expect(isOpen(c)).toBe(false)
  })

  it('closing removes only the parameter: other parameters and the hash stay', async () => {
    window.history.replaceState({}, '', '/list?q=a&new=1#row-3')
    let c!: HTMLElement
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
    await act(async () => { fireEvent.click(c.querySelector('[data-pw-modal-close]')!) })
    expect(isOpen(c)).toBe(false)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/list?q=a#row-3')
  })

  it('Escape closes it and clears the parameter too', async () => {
    window.history.replaceState({}, '', '/list?new=1')
    let c!: HTMLElement
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(isOpen(c)).toBe(false)
    expect(window.location.search).toBe('')
  })

  it('does not replace history.pushState', async () => {
    const before = window.history.pushState
    await act(async () => { open({ openOnQuery: 'new' }) })
    expect(window.history.pushState).toBe(before)
  })

  it('opens when the parameter appears later: pw-locationchange and popstate', async () => {
    let c!: HTMLElement
    await act(async () => { c = open({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(false)
    await act(async () => { window.history.pushState({}, '', '/list?new=1'); window.dispatchEvent(new CustomEvent('pw-locationchange', { detail: { href: '/list?new=1' } })) })
    expect(isOpen(c)).toBe(true)
    await act(async () => { window.history.replaceState({}, '', '/list'); window.dispatchEvent(new PopStateEvent('popstate')) })
    expect(isOpen(c)).toBe(false)
    await act(async () => { window.history.replaceState({}, '', '/list?new=1'); window.dispatchEvent(new PopStateEvent('popstate')) })
    expect(isOpen(c)).toBe(true)
  })
})

describe('modal presentation', () => {
  const sheet = (props: Record<string, unknown>) =>
    draw(modal({ title: 'Book a table', ...props }, [input('Name'), { id: 'bk', type: 'probe', props: { kind: 'button', label: 'Book' } }]), { extra }).container

  it('auto by default: a sheet up to 640px', () => {
    const c = sheet({})
    expect(c.querySelector('[data-block-type="modal"]')!.getAttribute('data-pw-sheet')).toBe('auto')
    // Changed: the CSS is in the document head (once), not inline in the block.
    expect(document.head.innerHTML).toContain('@media (max-width: 640px) { [data-pw-sheet="auto"] [data-pw-modal-overlay] { align-items: flex-end !important; }')
    expect(MODAL_SHEET_CSS).toContain('[data-pw-sheet="auto"] [data-pw-modal-dialog] { max-width: none !important; max-height: 90dvh !important;')
  })

  it('"sheet" at every width; "dialog" and a full-size modal never', () => {
    expect(sheet({ presentation: 'sheet' }).querySelector('[data-pw-sheet]')!.getAttribute('data-pw-sheet')).toBe('always')
    cleanup()
    const d = sheet({ presentation: 'dialog' })
    expect(d.querySelector('[data-pw-sheet]')).toBeNull()
    expect(d.innerHTML).not.toContain('data-pw-sheet=')
    cleanup()
    expect(sheet({ size: 'full' }).querySelector('[data-pw-sheet]')).toBeNull()
  })

  it('the focus trap and Escape', async () => {
    const c = sheet({})
    await act(async () => { fireEvent.click(c.querySelector('[data-block-type="modal-trigger"]')!) })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Name')
    // Tab from the last control goes back to the first.
    const all = Array.from(c.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] input'))
    all.at(-1)!.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(all[0])
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(c.querySelector('[data-pw-modal-overlay]')!.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('body scroll lock', () => {
  beforeEach(() => { document.body.style.overflow = 'auto' })
  const p = (label: string): Placed => ({ id: `p-${label}`, type: 'probe', props: { kind: 'p', label } })

  it('a modal unmounted while open releases the lock', () => {
    const r = draw(modal({ title: 'Search', open: true }, [p('x')]), { extra })
    expect(document.body.style.overflow).toBe('hidden')
    r.unmount()
    expect(document.body.style.overflow).toBe('auto')
  })

  it('closing a bound-open modal releases the lock', () => {
    const r = draw(modal({ title: 'Search', open: true }, [p('x')]), { extra })
    expect(document.body.style.overflow).toBe('hidden')
    r.redraw([modal({ title: 'Search', open: false }, [p('x')])])
    expect(document.body.style.overflow).toBe('auto')
  })

  it('two overlays closing out of order restore the page overflow, not "hidden"', () => {
    const tree = (a: boolean, b: boolean) => [modal({ title: 'A', open: a }, [p('a')], 'm'), modal({ title: 'B', open: b }, [p('b')], 'm2')]
    const r = draw(tree(true, false), { extra })
    r.redraw(tree(true, true))
    expect(document.body.style.overflow).toBe('hidden')
    r.redraw(tree(false, true))
    expect(document.body.style.overflow).toBe('hidden')
    r.redraw(tree(false, false))
    expect(document.body.style.overflow).toBe('auto')
  })

  it('the overlay-dismiss event from inside closes the modal', () => {
    const r = draw(modal({ title: 'Search', open: true }, [{ id: 'in', type: 'probe', props: { kind: 'button', label: 'go', testid: 'in' } }]), { extra })
    const inside = r.getByTestId('in')
    act(() => { inside.dispatchEvent(new CustomEvent(OVERLAY_DISMISS_EVENT, { bubbles: true })) })
    expect(r.container.querySelector('[role="dialog"]')?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(document.body.style.overflow).toBe('auto')
  })

  it('the shared lock helper is the same (ref-counted)', () => {
    const release = lockBodyScroll(document.body)
    expect(document.body.style.overflow).toBe('hidden')
    release()
    expect(document.body.style.overflow).toBe('auto')
  })
})

describe('modal (shared2-overlays, shared4-b, trigger-corners)', () => {
  it('closed: no h2 in the outline, the overlay is aria-hidden', () => {
    const { container } = draw(modal({ title: 'Roll the key' }, [{ id: 'b', type: 'probe', props: { kind: 'p', label: 'Body' } }]), { extra })
    expect(container.querySelector('h2')).toBeNull()
    const ov = container.querySelector('[role="dialog"]')!.parentElement!
    expect(ov.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Roll the key' }))
    expect(container.querySelector('h2')?.textContent).toBe('Roll the key')
    expect(ov.getAttribute('aria-hidden')).toBeNull()
  })

  it('the trigger takes a variant', () => {
    draw(modal({ title: 'Details', triggerVariant: 'outline' }))
    const trigger = screen.getByRole('button', { name: 'Details' })
    expect(trigger.style.backgroundColor).toBe('transparent')
    expect(trigger.style.color).toContain('--pw-color-primary-ink')
  })

  it('Esc returns focus to its own trigger', () => {
    draw(modal({ title: 'Details' }, [input('Field')]), { extra })
    const trigger = screen.getByRole('button', { name: 'Details' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(document.activeElement).toBe(screen.getByLabelText('Field'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.activeElement).toBe(trigger)
  })

  it('opened from state by a page button: Esc returns focus to that button, and the state key is written', () => {
    const opener = document.createElement('button')
    opener.textContent = 'Search'
    document.body.appendChild(opener)
    try {
      const r = draw(modal({ title: 'Search', open: false, stateKey: 'searchOpen' }, [input('Query')]), { extra })
      opener.focus()
      act(() => r.redraw([modal({ title: 'Search', open: true, stateKey: 'searchOpen' }, [input('Query')])]))
      expect(document.activeElement).toBe(screen.getByLabelText('Query'))
      act(() => { fireEvent.keyDown(document, { key: 'Escape' }) })
      expect(document.activeElement).toBe(opener)
      expect(r.events.at(-1)).toMatchObject({ type: 'block:click', blockId: 'm', payload: { state: 'close', action: { type: 'setState', key: 'searchOpen', value: false } } })
    } finally {
      opener.remove()
    }
  })

  it('a close button named in another language is still skipped for the first content control', () => {
    draw(modal({ title: 'Suche', triggerLabel: 'Suchen' }, [input('Suchbegriff')]), { extra, words: { 'ui.close': 'Schließen' } })
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }))
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Suchbegriff' }))
  })

  it('opening turns visibility on at once', () => {
    draw(modal({ title: 'Search', triggerLabel: 'Search' }, [input('Query')]), { extra })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    const ov = screen.getByRole('dialog').parentElement as HTMLElement
    expect(ov.style.visibility).toBe('visible')
    expect(ov.style.transition).not.toContain('visibility')
  })

  it('the trigger reads the button weight', () => {
    const { container } = draw(modal({ triggerLabel: 'Book' }))
    const t = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Book') as HTMLElement
    expect(t.style.fontWeight).toBe('var(--pw-font-weight-heading, 600)')
  })

  it('opening sends block:click with state open (and setState when bound)', () => {
    const r = draw(modal({ title: 'Details', stateKey: 'd' }))
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(r.events.at(-1)).toMatchObject({ type: 'block:click', blockId: 'm', payload: { state: 'open', action: { type: 'setState', key: 'd', value: true } } })
  })

  it('inert page: the children are shown once, in the dashed preview box; nothing traps or locks', () => {
    document.body.style.overflow = 'auto'
    const { container } = draw(modal({ title: 'Edit', open: true }, [input('Field')]), { extra, inert: true })
    expect(container.querySelectorAll('input[aria-label="Field"]').length).toBe(1)
    expect(container.querySelector('[role="dialog"] input')).toBeNull()
    expect(document.body.style.overflow).toBe('auto')
  })
})

describe('modal parity with foundation', () => {
  it('closed and open: same accessible tree and look tokens', () => {
    expectParity([modal({ title: 'Details', triggerVariant: 'secondary' }, [input('Field')])], { extra })
    expectParity([modal({ title: 'Details', open: true, size: 'lg' }, [input('Field')])], { extra })
    expectParity([modal({ triggerLabel: 'Open', showCloseButton: false, open: true })], { extra })
  })
})
