// @vitest-environment jsdom
/**
 * Two connections serve one entity type: each source names its connection, and
 * the facade path reads (and writes) the id THAT connection holds.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const Say = ({ props }: { props: { text?: string } }) => <p>{props.text}</p>
const components: Partial<BlockComponentRegistry> = { text: Say as never }
const surface = {
  id: 'p',
  blocks: [{ id: 't', type: 'text', layout: L, props: { text: 'a={{a.0.id}} b={{b.0.id}}' } }],
  capabilities: [
    {
      capability: 'platform/persistence',
      required: true,
      config: {
        dataSources: [
          { id: 'a', kind: 'entity', entityType: 'order', connector: 'shop-a' },
          { id: 'b', kind: 'entity', entityType: 'order', connector: 'shop-b' },
        ],
        initialState: {},
      },
    },
  ],
} as never

afterEach(() => cleanup())

describe('two connections, one entity type — the facade path', () => {
  it('each source reads the id its connection holds: the plain one, or <connection>::<type>', async () => {
    const resolveBinding = vi.fn(async (type: string) => ({ items: [{ id: type }], total: 1, hasMore: false }))
    const entityFacade = { registry: { has: (id: string) => id === 'shop-b::order' }, store: {}, resolveBinding } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} entityFacade={entityFacade} interactionMode="live" />)
    await waitFor(() => expect(screen.getByText(/a=order b=shop-b::order/)).toBeTruthy())
    expect(resolveBinding.mock.calls.map((c) => c[0]).sort()).toEqual(['order', 'shop-b::order'])
  })
})
