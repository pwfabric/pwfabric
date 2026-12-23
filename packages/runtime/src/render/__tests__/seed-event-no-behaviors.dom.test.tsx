// @vitest-environment jsdom
/**
 * A control writing the value it shows into state on mount (`payload.seed`)
 * is not the visitor changing it: its setState runs, behaviours answering
 * `input:change` do not. A "back to page one" behaviour wiped the page the
 * address kept on every load.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())
const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Seeder = ({ block, props }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  React.useEffect(() => {
    emit({ type: SURFACE_EVENTS.INPUT_CHANGE, surfaceId, blockId: block.id, payload: { value: 'open', inputId: block.id, seed: props.seed === true, action: { type: 'setState', key: 'status', value: 'open' } } } as never)
  }, [])
  return <span data-testid={block.id} />
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, seeder: Seeder as never }
const page = (seed: boolean): never =>
  ({
    id: 'p',
    blocks: [{ id: 's', type: 'seeder', layout: L, props: { seed } }, { id: 'out', type: 'text', layout: L, props: { text: 'status={{state.status}} page={{state.page}}' } }],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { page: 3 }, behaviors: [{ id: 'reset', event: 'input:change', targetBlockId: 's', actions: [{ type: 'setState', key: 'page', value: 1 }] }] } }],
  }) as never

describe('a seed is not a change', () => {
  it('runs its setState, not the behaviours', async () => {
    render(<DataBoundSurfaceRenderer surface={page(true)} components={components} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toContain('status=open'))
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByTestId('out').textContent).toBe('status=open page=3')
  })
  it('a real change still runs them (positive control)', async () => {
    render(<DataBoundSurfaceRenderer surface={page(false)} components={components} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('status=open page=1'))
  })
})

describe('a behaviour sees the state after the event’s own writes', () => {
  const Sorter = ({ block }: P) => {
    const { emit } = useSurfaceEvents()
    const surfaceId = useSurfaceId()
    return (
      <button type="button" data-testid={block.id} onClick={() => emit({ type: 'table:sort', surfaceId, blockId: block.id, payload: { sort: { key: 'name', dir: 'asc' }, action: { type: 'setState', key: 'sort', value: { key: 'name', dir: 'asc' } } } } as never)}>
        sort
      </button>
    )
  }
  it('a behaviour on table:sort reads the new order, not the one before the press', async () => {
    const surface = {
      id: 'p',
      blocks: [{ id: 'tbl', type: 'sorter', layout: L, props: {} }, { id: 'out', type: 'text', layout: L, props: { text: 'seen={{state.seen}}' } }],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { sort: { key: 'date', dir: 'desc' }, seen: '' }, behaviors: [{ id: 'b', event: 'table:sort', targetBlockId: 'tbl', actions: [{ type: 'setState', key: 'seen', value: '{{state.sort.key}}' }] }] } }],
    } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={{ ...components, sorter: Sorter as never }} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('tbl')).toBeTruthy())
    await act(async () => { screen.getByTestId('tbl').click() })
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('seen=name'))
  })
})
