/**
 * The toast REGION (`mode: "region"`): a fixed stack a page or a block posts
 * notifications to, by the `toast:show` surface event or through a page
 * state list bound to `toasts`. Without `mode` the toast is the in-flow
 * banner it always was (form-controls, wrong-type-props cover that).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { AppMessagesContext, SurfaceEventContext, createSurfaceEventBus } from '@pwfabric/runtime'
import type { SurfaceEventBus, SurfaceEventDescriptor } from '@pwfabric/contracts'
import { ToastBlock } from '../atoms/blocks/feedback/toast/component.js'
import { applied } from '../../test-support/applied-props.js'
import { TEST_APP_WORDS } from '../../test-support/app-words.js'

const WORDS = { ...TEST_APP_WORDS, 'ui.notifications': 'Notifications' }
const Comp = ToastBlock as unknown as React.FC<Record<string, unknown>>

let bus: SurfaceEventBus
let sent: SurfaceEventDescriptor[]

beforeEach(() => {
  vi.useFakeTimers()
  bus = createSurfaceEventBus()
  sent = []
  bus.on('*', (e) => sent.push(e))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function el(props: Record<string, unknown>, words: Record<string, string> = WORDS): React.ReactElement {
  return (
    <AppMessagesContext.Provider value={words}>
      <SurfaceEventContext.Provider value={bus}>
        <Comp props={applied('toast', props)} block={{ id: 'toasts', type: 'toast', props, layout: {} }} context={{ interactionMode: 'live' }} />
      </SurfaceEventContext.Provider>
    </AppMessagesContext.Provider>
  )
}

const post = (payload: Record<string, unknown>): void => {
  act(() => bus.emit({ type: 'toast:show', surfaceId: 's', blockId: 'table', payload, timestamp: Date.now() }))
}

const items = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>('[data-pw-toast-item]')]

describe('toast region', () => {
  it('without mode the toast is the in-flow banner, as before', () => {
    const { container } = render(el({ message: 'Saved' }))
    const banner = container.querySelector('[data-block-type="toast"]')!
    expect(banner.getAttribute('role')).toBe('status')
    expect(banner.textContent).toContain('Saved')
    expect(banner.getAttribute('data-pw-toast-region')).toBeNull()
    expect(container.querySelector('[data-pw-toast-region]')).toBeNull()
  })

  it('draws an empty, named live region before anything is posted', () => {
    const { container } = render(el({ mode: 'region' }))
    const region = container.querySelector<HTMLElement>('[data-pw-toast-region]')!
    expect(region).not.toBeNull()
    expect(region.getAttribute('aria-label')).toBe('Notifications')
    expect(region.querySelector('[aria-live="polite"]')).not.toBeNull()
    expect(region.style.position).toBe('fixed')
    expect(items(container)).toHaveLength(0)
    expect(container.textContent).toBe('')
  })

  it('shows a toast posted by toast:show, without taking focus', () => {
    const { container } = render(
      <>
        <button type="button">elsewhere</button>
        {el({ mode: 'region' })}
      </>,
    )
    const elsewhere = container.querySelector('button')!
    elsewhere.focus()
    post({ message: 'Row deleted', tone: 'success' })
    const [t] = items(container)
    expect(t).toBeDefined()
    expect(t!.textContent).toContain('Row deleted')
    expect(t!.getAttribute('data-tone')).toBe('success')
    expect(document.activeElement).toBe(elsewhere)
  })

  it('stacks several posts, newest last, and keeps at most `max`', () => {
    const { container } = render(el({ mode: 'region', max: 2 }))
    post({ message: 'one' })
    post({ message: 'two' })
    post({ message: 'three' })
    expect(items(container).map((t) => t.querySelector('[data-pw-toast-message]')!.textContent)).toEqual(['two', 'three'])
  })

  it('leaves after the duration (5 s by default), twice as long with an action, never for an error', () => {
    const { container } = render(el({ mode: 'region' }))
    post({ message: 'plain' })
    post({ message: 'undoable', actionLabel: 'Undo', action: { type: 'setState', key: 'undo', value: 1 } })
    post({ message: 'failed', tone: 'error' })
    act(() => void vi.advanceTimersByTime(5001))
    expect(items(container).map((t) => t.querySelector('[data-pw-toast-message]')!.textContent)).toEqual(['undoable', 'failed'])
    act(() => void vi.advanceTimersByTime(5000))
    expect(items(container).map((t) => t.querySelector('[data-pw-toast-message]')!.textContent)).toEqual(['failed'])
    act(() => void vi.advanceTimersByTime(60_000))
    expect(items(container)).toHaveLength(1)
    expect(items(container)[0]!.getAttribute('role')).toBe('alert')
  })

  it('a post sets its own duration; 0 keeps it until closed', () => {
    const { container } = render(el({ mode: 'region', duration: 2000 }))
    post({ message: 'short' })
    post({ message: 'stays', duration: 0 })
    act(() => void vi.advanceTimersByTime(2001))
    expect(items(container).map((t) => t.querySelector('[data-pw-toast-message]')!.textContent)).toEqual(['stays'])
  })

  it('pauses while the pointer is over the stack or focus is in it', () => {
    const { container } = render(el({ mode: 'region' }))
    post({ message: 'hold' })
    act(() => void vi.advanceTimersByTime(3000))
    const region = container.querySelector<HTMLElement>('[data-pw-toast-region]')!
    fireEvent.mouseEnter(region)
    act(() => void vi.advanceTimersByTime(10_000))
    expect(items(container)).toHaveLength(1)
    fireEvent.mouseLeave(region)
    act(() => void vi.advanceTimersByTime(1900))
    expect(items(container)).toHaveLength(1)
    act(() => void vi.advanceTimersByTime(200))
    expect(items(container)).toHaveLength(0)

    post({ message: 'focus' })
    fireEvent.focusIn(items(container)[0]!.querySelector('button')!)
    act(() => void vi.advanceTimersByTime(10_000))
    expect(items(container)).toHaveLength(1)
  })

  it('the action button carries the poster label and sends toast:action with its action', () => {
    const undo = { type: 'setState', key: 'restore', value: 'r-7' }
    const { container, getByRole } = render(el({ mode: 'region' }))
    post({ message: 'Row deleted', actionLabel: 'Undo', action: undo, id: 'del-7' })
    const button = getByRole('button', { name: 'Undo' })
    expect(button.tagName).toBe('BUTTON')
    fireEvent.click(button)
    const fired = sent.find((e) => e.type === 'toast:action')!
    expect(fired).toBeDefined()
    expect(fired.blockId).toBe('toasts')
    expect(fired.payload).toEqual({ action: undo, toastId: 'del-7' })
    expect(items(container)).toHaveLength(0)
  })

  it('the close button is named by the app (ui.dismiss) and sends toast:dismiss', () => {
    const { container, getByRole } = render(el({ mode: 'region' }))
    post({ message: 'Saved', id: 'save' })
    fireEvent.click(getByRole('button', { name: 'Dismiss' }))
    expect(items(container)).toHaveLength(0)
    expect(sent.find((e) => e.type === 'toast:dismiss')?.payload).toEqual({ toastId: 'save' })
  })

  it('Escape inside a toast closes it', () => {
    const { container, getByRole } = render(el({ mode: 'region' }))
    post({ message: 'Saved' })
    fireEvent.keyDown(getByRole('button', { name: 'Dismiss' }), { key: 'Escape' })
    expect(items(container)).toHaveLength(0)
  })

  it('a word the app leaves out stays out: no name of the block own', () => {
    const { container } = render(el({ mode: 'region' }, {}))
    post({ message: 'Saved' })
    expect(container.querySelector('[data-pw-toast-region]')!.hasAttribute('aria-label')).toBe(false)
    expect(container.querySelector('[data-pw-toast-item] button')!.getAttribute('aria-label')).toBe('')
  })

  it('shows each item appended to a state list bound to `toasts`, once', () => {
    const { container, rerender } = render(el({ mode: 'region', toasts: [] }))
    expect(items(container)).toHaveLength(0)
    rerender(el({ mode: 'region', toasts: [{ message: 'first' }] }))
    expect(items(container)).toHaveLength(1)
    fireEvent.click(container.querySelector('[data-pw-toast-item] button')!)
    expect(items(container)).toHaveLength(0)
    // The same list again draws nothing new; a further item shows that item.
    rerender(el({ mode: 'region', toasts: [{ message: 'first' }] }))
    expect(items(container)).toHaveLength(0)
    rerender(el({ mode: 'region', toasts: [{ message: 'first' }, { message: 'first' }] }))
    expect(items(container).map((t) => t.querySelector('[data-pw-toast-message]')!.textContent)).toEqual(['first'])
  })

  it('a list present at first paint is shown, not skipped', () => {
    const { container } = render(el({ mode: 'region', toasts: [{ message: 'from the start' }] }))
    expect(items(container)).toHaveLength(1)
  })

  it('a single object written by setState shows when it changes', () => {
    const { container, rerender } = render(el({ mode: 'region' }))
    rerender(el({ mode: 'region', toasts: { message: 'Saved', id: 1 } }))
    expect(items(container)).toHaveLength(1)
    rerender(el({ mode: 'region', toasts: { message: 'Saved', id: 1 } }))
    expect(items(container)).toHaveLength(1)
    rerender(el({ mode: 'region', toasts: { message: 'Saved', id: 2 } }))
    expect(items(container)).toHaveLength(2)
  })

  it('ignores a post without words', () => {
    const { container } = render(el({ mode: 'region' }))
    post({ tone: 'info' })
    post({ message: '' })
    expect(items(container)).toHaveLength(0)
  })

  it('respects reduced motion', () => {
    const { container } = render(el({ mode: 'region' }))
    post({ message: 'Saved' })
    expect(container.querySelector('style')!.textContent).toContain('prefers-reduced-motion')
  })
})

describe('toast region: data never makes the app act', () => {
  // A toast read through the bindable `toasts` prop is data: a source anyone
  // can write to may be bound there. Its `action` would have been sent as
  // toast:action's payload.action, which the runtime runs: a write, a
  // download, a sign-in. It is dropped; the button sends only the toastId,
  // and a behaviour the author wrote on toast:action decides what runs.
  const evil = { type: 'write', sourceId: 'users', op: 'delete', id: '1' }
  for (const [name, toasts] of [
    ['a list item', [{ message: 'Click me', actionLabel: 'Open', action: evil, id: 'x' }]],
    ['an object', { message: 'Click me', actionLabel: 'Open', action: [evil], id: 'x' }],
  ] as const) {
    it(`${name} of the bound toasts carries no action: its button sends only the toastId`, () => {
      const { container } = render(el({ mode: 'region', toasts }))
      const button = [...container.querySelectorAll<HTMLButtonElement>('[data-pw-toast-item] button')].find((b) => b.textContent === 'Open')!
      expect(button).toBeTruthy()
      act(() => button.click())
      const fired = sent.filter((e) => e.type === 'toast:action')
      expect(fired).toHaveLength(1)
      expect(fired[0]!.payload).toEqual({ toastId: 'x' })
      expect(JSON.stringify(sent)).not.toContain('"write"')
    })
  }
  it('a post a block sends (toast:show) keeps its action (positive control)', () => {
    const { container } = render(el({ mode: 'region' }))
    post({ message: 'Row deleted', actionLabel: 'Undo', action: evil, id: 'y' })
    const button = [...container.querySelectorAll<HTMLButtonElement>('[data-pw-toast-item] button')].find((b) => b.textContent === 'Undo')!
    act(() => button.click())
    expect(sent.find((e) => e.type === 'toast:action')!.payload).toEqual({ action: evil, toastId: 'y' })
  })
})
