// @vitest-environment jsdom
/**
 * A source whose query reads another source (`{{pluck(ann, 'id')}}`) waits for it,
 * then asks with the rows it showed: the likes of the announcements on screen, not
 * of every announcement. An empty list asks nothing at all.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'
import type { ConnectorEngine, ConnectorEngineRegistry, SurfaceConnectionsValue } from '../../connectors/types.js'

afterEach(() => cleanup())

const L = DEFAULT_BLOCK_LAYOUT
const surface = {
  id: 'dep',
  blocks: [{ id: 'out', type: 'text', layout: L, props: { content: '{{length(likes)}}' } }],
  capabilities: [
    {
      capability: 'platform/persistence',
      required: true,
      config: {
        dataSources: [
          { id: 'ann', kind: 'entity', entityType: 'Announcements', connector: 'sp' },
          {
            id: 'likes',
            kind: 'entity',
            entityType: 'UserLikes',
            connector: 'sp',
            query: { filter: { field: 'ItemId', operator: 'in', value: "{{slice(pluck(ann, 'id'), 0, 2)}}" } },
          },
        ],
        initialState: {},
      },
    },
  ],
} as never

const Text = ({ props }: { props: Record<string, unknown> }) => <div data-testid="out">{String(props.content ?? '')}</div>
const components: Partial<BlockComponentRegistry> = { text: Text as never }

function connections(engine: ConnectorEngine): SurfaceConnectionsValue {
  const registry: ConnectorEngineRegistry = {
    configure: () => undefined,
    register: () => undefined,
    resolve: async () => engine,
    getStatus: () => ({ state: 'ready' }),
    setAccessTokenResolver: () => undefined,
    list: () => ['sp'],
    clear: () => undefined,
  }
  return { connections: [{ name: 'sp', connector: 'sp', config: {} }], engines: registry }
}

const page = (items: unknown[]) => ({ success: true as const, result: { items, total: items.length, offset: 0, limit: items.length, hasMore: false } })

describe('a source that reads another source', () => {
  it('asks only after the source it reads has settled, with the ids it showed (capped by the query)', async () => {
    const query = vi.fn(async (type: string) => (type === 'Announcements' ? page([{ id: '1' }, { id: '2' }, { id: '3' }]) : page([{ id: 'l1' }])))
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} connections={connections({ name: 'sp', query })} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('1'))
    const likeCalls = query.mock.calls.filter((c) => c[0] === 'UserLikes')
    expect(likeCalls).toHaveLength(1)
    expect((likeCalls[0]![1] as { filter: { value: unknown } }).filter.value).toEqual(['1', '2'])
    // the announcements were read first
    const order = query.mock.calls.map((c) => c[0])
    expect(order.indexOf('Announcements')).toBeLessThan(order.indexOf('UserLikes'))
  })

  it('makes no request at all when the source it reads is empty', async () => {
    const query = vi.fn(async (type: string) => (type === 'Announcements' ? page([]) : page([{ id: 'x' }])))
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} connections={connections({ name: 'sp', query })} interactionMode="live" />)
    await waitFor(() => expect(query).toHaveBeenCalledWith('Announcements', expect.anything()))
    await new Promise((r) => setTimeout(r, 80))
    expect(query.mock.calls.some((c) => c[0] === 'UserLikes')).toBe(false)
    expect(screen.getByTestId('out').textContent).toBe('0')
  })
})
