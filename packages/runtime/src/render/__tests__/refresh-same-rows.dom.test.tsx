// @vitest-environment jsdom
/**
 * A source asked again that answers the same rows (a refreshInterval poll)
 * keeps the bound object: a block given it sees the same value, and is not
 * updated or mounted again for nothing.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())
const L = DEFAULT_BLOCK_LAYOUT
const seen: unknown[] = []
const Board = ({ props }: { props: Record<string, unknown> }) => {
  seen.push(props['rows'])
  return <div data-testid="n">{Array.isArray(props['rows']) ? props['rows'].length : 0}</div>
}
const Refresh = ({ block }: { block: { id: string } }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return <button data-testid="r" onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id, payload: { action: { type: 'refresh', sourceId: 'rows' } } } as never)}>r</button>
}
const components: Partial<BlockComponentRegistry> = { board: Board as never, refresh: Refresh as never }

describe('a refresh with the same rows', () => {
  it('keeps the bound object (the block sees the same value)', async () => {
    let n = 0
    const facade = { store: {}, resolveBinding: vi.fn(async () => { n++; return { items: [{ id: 'a', v: 1 }], total: 1, hasMore: false } }) }
    const surface = {
      id: 'p',
      blocks: [{ id: 'b', type: 'board', layout: L, props: { rows: '{{rows}}' } }, { id: 'x', type: 'refresh', layout: L, props: {} }],
      capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'rows', kind: 'entity', entityType: 'Row' }] } }],
    } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={components} entityFacade={facade as never} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('n').textContent).toBe('1'))
    const first = seen.filter(Array.isArray).at(-1)
    await act(async () => { screen.getByTestId('r').click() })
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(2))
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    const after = seen.filter(Array.isArray).at(-1)
    expect(after).toBe(first)
  })
})
