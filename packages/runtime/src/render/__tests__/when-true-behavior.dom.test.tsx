// @vitest-environment jsdom
/** A behaviour on `when:true` runs once per change from false to true of its `when` (5.3). */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())
const L = DEFAULT_BLOCK_LAYOUT
const Set = ({ block, props }: { block: { id: string }; props: Record<string, unknown> }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return <button data-testid={block.id} onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id, payload: { action: { type: 'setState', key: 'n', value: props['n'] } } } as never)}>{block.id}</button>
}
const Text = ({ props }: { props: Record<string, unknown> }) => <p data-testid="t">{String(props['text'] ?? '')}</p>
const components: Partial<BlockComponentRegistry> = { set: Set as never, text: Text as never }
const page = (n0: number): never =>
  ({
    id: 'p',
    blocks: [
      { id: 'to5', type: 'set', layout: L, props: { n: 5 } },
      { id: 'to6', type: 'set', layout: L, props: { n: 6 } },
      { id: 'to0', type: 'set', layout: L, props: { n: 0 } },
      { id: 'o', type: 'text', layout: L, props: { text: 'fired={{state.fired}}' } },
    ],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { n: n0, fired: 0 }, behaviors: [{ id: 'w', event: 'when:true', when: '{{state.n >= 5}}', actions: [{ type: 'setState', key: 'fired', value: '{{state.fired + 1}}' }] }] } }],
  }) as never

describe('when:true', () => {
  it('fires on the change to true, not again while it stays true, and again after it was false', async () => {
    render(<DataBoundSurfaceRenderer surface={page(0)} components={components} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('fired=0'))
    fireEvent.click(screen.getByTestId('to5'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('fired=1'))
    fireEvent.click(screen.getByTestId('to6'))
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByTestId('t').textContent).toBe('fired=1')
    fireEvent.click(screen.getByTestId('to0'))
    fireEvent.click(screen.getByTestId('to5'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('fired=2'))
  })
  it('true when the page opens is no change (guard)', async () => {
    render(<DataBoundSurfaceRenderer surface={page(9)} components={components} interactionMode="live" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByTestId('t').textContent).toBe('fired=0')
  })
})

describe('when:true is no confused deputy (5.3)', () => {
  const surfaceWith = (go: boolean): never =>
    ({
      id: 'p',
      blocks: [{ id: 'o', type: 'text', layout: L, props: { text: 'fired={{state.fired}}' } }, { id: 'go', type: 'set', layout: L, props: { n: 1 } }],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { go, n: 0, fired: 0 }, behaviors: [{ id: 'w', event: 'when:true', when: '{{state.go || state.n == 1}}', actions: [{ type: 'setState', key: 'fired', value: 1 }, { type: 'write', sourceId: 's', op: 'create', values: { a: 1 } }] }] } }],
    }) as never
  it('hydrated with an empty state, then updated with a seed from the address: nothing fires', async () => {
    const { rerender } = render(<DataBoundSurfaceRenderer surface={surfaceWith(false)} components={components} interactionMode="live" holdData />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    rerender(<DataBoundSurfaceRenderer surface={surfaceWith(false)} components={components} interactionMode="live" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    rerender(<DataBoundSurfaceRenderer surface={surfaceWith(true)} components={components} interactionMode="live" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 40)) })
    expect(screen.getByTestId('t').textContent).toBe('fired=0')
  })
  it('never runs a write, a capability, an auth action or a navigate off the app, whatever caused the change', async () => {
    const create = vi.fn(async () => ({ success: true, data: { id: 'x' }, id: 'x' }))
    const facade = { store: { create }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) }
    const surface = {
      id: 'p',
      blocks: [{ id: 'o', type: 'text', layout: L, props: { text: 'fired={{state.fired}}' } }, { id: 'go', type: 'set', layout: L, props: { n: 1 } }],
      capabilities: [{ capability: 'platform/persistence', config: {
        initialState: { n: 0, fired: 0 },
        dataSources: [{ id: 's', kind: 'entity', entityType: 'S' }],
        behaviors: [{ id: 'w', event: ' When:True ', when: '{{state.n == 1}}', actions: [
          { type: 'write', sourceId: 's', op: 'create', values: { a: 1 } },
          { type: 'capability', capability: 'pay', action: 'charge' },
          { type: 'auth:signOut' },
          { type: 'setState', key: 'fired', value: 1 },
        ] }],
      } }],
    } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={components} entityFacade={facade as never} interactionMode="live" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    fireEvent.click(screen.getByTestId('go'))
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('fired=1'))
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(create).not.toHaveBeenCalled()
  })
})
