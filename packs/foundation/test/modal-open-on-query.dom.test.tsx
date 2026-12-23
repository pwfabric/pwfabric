/**
 * openOnQuery: the modal is open while the address carries the parameter, follows
 * the address (popstate, in-app pushState) and takes the parameter out on close.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ModalBlock } from '../atoms/blocks/overlay/modal/component.js'
import { applied } from '../../test-support/applied-props.js'

type AnyBlock = React.FC<Record<string, unknown>>

beforeEach(() => window.history.replaceState({}, '', '/list'))
afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
})

function mount(props: Record<string, unknown>) {
  const C = ModalBlock as unknown as AnyBlock
  const p = { title: 'New item', ...props }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('modal', p)} block={{ id: 'm', type: 'modal', props: p, layout: {} }} context={{ interactionMode: 'live' }}>
        <input aria-label="Name" />
      </C>
    </BehaviorSurfaceProvider>,
  ).container
}
const overlay = (c: HTMLElement) => c.querySelector('[data-pw-modal-overlay]') as HTMLElement
const isOpen = (c: HTMLElement) => overlay(c).getAttribute('aria-hidden') !== 'true'

describe('modal openOnQuery', () => {
  it('is open while the address has the parameter, with any value', async () => {
    window.history.replaceState({}, '', '/list?new=1')
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
    cleanup()
    window.history.replaceState({}, '', '/list?new=')
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
  })

  it('stays closed without the parameter, and ignores the address when openOnQuery is not set', async () => {
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(false)
    cleanup()
    window.history.replaceState({}, '', '/list?new=1')
    await act(async () => { c = mount({}) })
    expect(isOpen(c)).toBe(false)
  })

  it('closing removes only the parameter: other parameters and the hash stay', async () => {
    window.history.replaceState({}, '', '/list?q=a&new=1#row-3')
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(true)
    await act(async () => { fireEvent.click(c.querySelector('[data-pw-modal-close]')!) })
    expect(isOpen(c)).toBe(false)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/list?q=a#row-3')
  })

  it('Escape closes it and clears the parameter too', async () => {
    window.history.replaceState({}, '', '/list?new=1')
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(isOpen(c)).toBe(false)
    expect(window.location.search).toBe('')
  })

  it('does not replace history.pushState', async () => {
    const before = window.history.pushState
    await act(async () => { mount({ openOnQuery: 'new' }) })
    expect(window.history.pushState).toBe(before)
  })

  it('opens when the parameter appears later: pw-locationchange and popstate', async () => {
    let c!: HTMLElement
    await act(async () => { c = mount({ openOnQuery: 'new' }) })
    expect(isOpen(c)).toBe(false)
    await act(async () => { window.history.pushState({}, '', '/list?new=1'); window.dispatchEvent(new CustomEvent('pw-locationchange', { detail: { href: '/list?new=1' } })) })
    expect(isOpen(c)).toBe(true)
    await act(async () => { window.history.replaceState({}, '', '/list'); window.dispatchEvent(new PopStateEvent('popstate')) })
    expect(isOpen(c)).toBe(false)
    await act(async () => { window.history.replaceState({}, '', '/list?new=1'); window.dispatchEvent(new PopStateEvent('popstate')) })
    expect(isOpen(c)).toBe(true)
  })
})

describe('modal openOnQuery with a bound open and stateKey (5.3)', () => {
  it('a dialog a button opens through state stays open when the page draws again with a new emit', async () => {
    const C = ModalBlock as unknown as AnyBlock
    const el = (open: boolean, onEvent: (e: unknown) => void) => {
      const p = { title: 'Add', open, stateKey: 'adding', openOnQuery: 'new', trigger: 'none' }
      return (
        <BehaviorSurfaceProvider surfaceId="t" onEvent={onEvent}>
          <C props={applied('modal', p)} block={{ id: 'm', type: 'modal', props: p, layout: {} }} context={{ interactionMode: 'live' }}>
            <input aria-label="Name" />
          </C>
        </BehaviorSurfaceProvider>
      )
    }
    const events: unknown[] = []
    // MOUNTED OPEN (the block drawn again while `adding` is true): the address
    // has no `?new`, and the watcher closed it (and wrote adding=false).
    const m = render(el(true, (e) => events.push(e)))
    await act(async () => { await new Promise((res) => setTimeout(res, 20)) })
    expect(isOpen(m.container)).toBe(true)
    m.unmount()
    const r = render(el(false, (e) => events.push(e)))
    r.rerender(el(true, (e) => events.push(e))) // adding = true, and a new handler (a page drawn again)
    await act(async () => { await new Promise((res) => setTimeout(res, 20)) })
    r.rerender(el(true, (e) => events.push(e)))
    await act(async () => { await new Promise((res) => setTimeout(res, 20)) })
    expect(isOpen(r.container)).toBe(true)
    expect(JSON.stringify(events)).not.toContain('"value":false')
  })
})
