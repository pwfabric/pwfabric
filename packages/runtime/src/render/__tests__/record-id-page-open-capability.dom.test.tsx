// @vitest-environment jsdom
/**
 * A record page (`recordId: "{{state.id}}"`, `notFoundWhenEmpty`) whose id
 * comes from the address, with a block that runs a `capability` action on
 * `page:open`: the record shows. The page went not-found for a valid id.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { SurfaceAddress } from '../address.js'
import { registerCapability } from '../../capability-modules.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())
registerCapability('kept', { actions: { all: async () => { await new Promise((r) => setTimeout(r, 5)); return [{ id: 'soup', qty: 1 }] } } } as never)
const L = DEFAULT_BLOCK_LAYOUT
type P = { block: { id: string }; props: Record<string, unknown> }
const Text = ({ props }: P) => <div data-testid="t">{String(props.content ?? '')}</div>
const PageOpen = ({ block }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  React.useEffect(() => {
    emit({ type: 'page:open', surfaceId, blockId: block.id } as never)
  }, [])
  return null
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, 'page-open': PageOpen as never }
const memoryAddress = (q: string): SurfaceAddress & { notFound: ReturnType<typeof vi.fn> } => ({ query: () => q, writeQuery() {}, notFound: vi.fn() })
const facade = () => ({
  store: {},
  resolveBinding: vi.fn(async (_t: string, q?: { filter?: { value?: unknown } }) => {
    const items = [{ id: 'soup', name: 'Soup' }].filter((r) => !q?.filter || r.id === q.filter.value)
    return { items, total: items.length, hasMore: false }
  }),
})
const surface = (id: string, action: unknown): never =>
  ({
    blocks: [{ id: 't', type: 'text', layout: L, props: { content: 'name={{dish.name}}' } }, { id: 'po', type: 'page-open', layout: L, props: {} }],
    capabilities: [
      {
        capability: 'platform/persistence',
        config: {
          initialState: { id, kept: null, keepFailed: '', x: '' },
          dataSources: [{ id: 'dish', kind: 'entity', entityType: 'Dish', notFoundWhenEmpty: true, recordId: '{{state.id}}' }],
          behaviors: [{ id: 'o', event: 'page:open', actions: [action] }],
        },
      },
    ],
  }) as never

describe.each([
  ['a capability action', { type: 'capability', capability: 'kept', action: 'all', input: {}, resultKey: 'kept', errorKey: 'keepFailed' }],
  ['a setState (control)', { type: 'setState', key: 'x', value: '1' }],
])('record page with %s on page:open', (_name, action) => {
  it('hydrates with an empty id, then the address id shows the record, never not-found', async () => {
    const f = facade()
    const { rerender } = render(<DataBoundSurfaceRenderer surface={surface('', action)} components={components} entityFacade={f as never} loadingStrategy="immediate" interactionMode="live" />)
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    const addr = memoryAddress('id=soup')
    await act(async () => {
      rerender(<DataBoundSurfaceRenderer surface={surface('soup', action)} components={components} entityFacade={f as never} address={addr} loadingStrategy="immediate" interactionMode="live" />)
    })
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('name=Soup'))
    expect(addr.notFound).not.toHaveBeenCalled()
  })
})

describe('hydrated record page with a capability action on page:open', () => {
  it('the address id applied after hydration shows the record (the seed is not dropped)', async () => {
    const action = { type: 'capability', capability: 'kept', action: 'all', input: {}, resultKey: 'kept', errorKey: 'keepFailed' }
    const f = facade()
    const el = (id: string, address?: SurfaceAddress) => (
      <DataBoundSurfaceRenderer surface={surface(id, action)} components={components} entityFacade={f as never} loadingStrategy="immediate" interactionMode="live" {...(address ? { address } : {})} />
    )
    const host = document.createElement('div')
    host.innerHTML = renderToString(el(''))
    document.body.appendChild(host)
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => { root = hydrateRoot(host, el('')) })
    const addr = memoryAddress('id=soup')
    await act(async () => { root.render(el('soup', addr)) })
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(host.querySelector('[data-testid="t"]')?.textContent).toBe('name=Soup')
    expect(addr.notFound).not.toHaveBeenCalled()
    act(() => root.unmount())
    host.remove()
  })
})
