// @vitest-environment jsdom
/** print, copy and share actions (5.3). */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const L = DEFAULT_BLOCK_LAYOUT
const Btn = ({ block, props }: { block: { id: string }; props: Record<string, unknown> }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return <button data-testid="b" onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id, payload: { action: props['act'] } } as never)}>b</button>
}
const Text = ({ props }: { props: Record<string, unknown> }) => <p data-testid="t">{String(props['text'] ?? '')}</p>
const components: Partial<BlockComponentRegistry> = { btn: Btn as never, text: Text as never }
const page = (act: unknown): never =>
  ({ id: 'p', blocks: [{ id: 'x', type: 'btn', layout: L, props: { act } }, { id: 'o', type: 'text', layout: L, props: { text: 'r={{state.r}}' } }], capabilities: [{ capability: 'platform/persistence', config: { initialState: { r: '' } } }] }) as never

describe('browser actions', () => {
  it('print calls window.print', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    render(<DataBoundSurfaceRenderer surface={page({ type: 'print' })} components={components} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('b'))
    await waitFor(() => expect(print).toHaveBeenCalled())
  })
  it('copy writes the text and says copied', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<DataBoundSurfaceRenderer surface={page({ type: 'copy', text: 'hello', resultKey: 'r' })} components={components} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('b'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('r=copied'))
    expect(writeText).toHaveBeenCalledWith('hello')
  })
  it('share without navigator.share copies the address; with it, shares; a javascript: address shares nothing', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const r = render(<DataBoundSurfaceRenderer surface={page({ type: 'share', url: '/story/?s=a', resultKey: 'r' })} components={components} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('b'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('r=copied'))
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/story/?s=a`)
    r.unmount()
    const share = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText }, share })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r2 = render(<DataBoundSurfaceRenderer surface={page({ type: 'share', url: 'https://example.com/a', title: 'A', resultKey: 'r' })} components={components} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('b'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('r=shared'))
    r2.unmount()
    share.mockClear()
    render(<DataBoundSurfaceRenderer surface={page({ type: 'share', url: 'javascript:alert(1)', resultKey: 'r' })} components={components} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('b'))
    await new Promise((res) => setTimeout(res, 30))
    expect(share).not.toHaveBeenCalled()
  })
})
