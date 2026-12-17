// @vitest-environment jsdom
/**
 * 4.5 — a block event's `payload.action` may be a list (item 25); a behavior's `write` keeps its
 * `onSuccess` (item 10, guard).
 *
 * @module @pwfabric/runtime/render/__tests__/payload-action-list.dom
 */

import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Emitter = ({ block, props }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button
      type="button"
      data-testid={block.id}
      onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id, payload: { action: props.payloadAction } } as never)}
    >
      {block.id}
    </button>
  )
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, emitter: Emitter as never }
const text = (id: string, t: string): Block => ({ id, type: 'text', layout: L, props: { text: t } }) as Block

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a behavior write keeps its onSuccess (item 10: does not reproduce on a behavior that fires)', () => {
  it('reads result and the page as the event found it, then refreshes', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(init?.method ?? 'GET')
        if (init?.method === 'POST') return { ok: true, status: 201, json: async () => ({ data: { id: 'n1' } }) }
        return { ok: true, status: 200, json: async () => ({ data: [] }) }
      }) as never
    )
    render(
      <DataBoundSurfaceRenderer
        surface={
          {
            id: 'p',
            blocks: [{ id: 'e', type: 'emitter', layout: L, props: {} } as Block, text('out', 'last=[{{state.lastId}}] draft=[{{state.copy}}]')],
            capabilities: [
              {
                capability: 'platform/persistence',
                config: {
                  initialState: { draft: 'hello' },
                  dataSources: [{ id: 'views', kind: 'rest', endpoint: 'http://h/records/View', returns: 'data' }],
                  behaviors: [
                    {
                      id: 'b',
                      event: 'block:click',
                      targetBlockId: 'e',
                      actions: [
                        {
                          type: 'write',
                          sourceId: 'views',
                          op: 'create',
                          values: { page: 'p' },
                          onSuccess: [
                            { type: 'setState', key: 'lastId', value: '{{result.id}}' },
                            { type: 'setState', key: 'copy', value: '{{state.draft}}' },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          } as never
        }
        components={components}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.queryByTestId('e')).not.toBeNull())
    await act(async () => screen.getByTestId('e').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('last=[n1] draft=[hello]'))
    expect(calls.filter((m) => m === 'POST')).toHaveLength(1)
  })
})

describe('a block event payload action', () => {
  const page = (payloadAction: unknown) =>
    ({
      id: 'p',
      blocks: [{ id: 'e', type: 'emitter', layout: L, props: { payloadAction } } as Block, text('out', 'a={{state.a}} b={{state.b}}')],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { a: 0, b: 0 } } }],
    }) as never

  it('runs a list in order', async () => {
    render(
      <DataBoundSurfaceRenderer
        surface={page([{ type: 'setState', key: 'a', value: 1 }, { type: 'setState', key: 'b', value: 2 }])}
        components={components}
        interactionMode="live"
      />
    )
    await act(async () => screen.getByTestId('e').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a=1 b=2'))
  })

  it('runs one action as before', async () => {
    render(<DataBoundSurfaceRenderer surface={page({ type: 'setState', key: 'a', value: 5 })} components={components} interactionMode="live" />)
    await act(async () => screen.getByTestId('e').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a=5 b=0'))
  })
})

describe('a payload action that names no action', () => {
  it('is said in the console, and a list runs the actions it does hold', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const page = {
      id: 'p',
      blocks: [{ id: 'e', type: 'emitter', layout: L, props: { payloadAction: [{ type: 'nope' }, { type: 'setState', key: 'a', value: 3 }] } } as Block, text('out', 'a={{state.a}} b={{state.b}}')],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { a: 0, b: 0 } } }],
    } as never
    render(<DataBoundSurfaceRenderer surface={page} components={components} interactionMode="live" />)
    await act(async () => screen.getByTestId('e').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a=3 b=0'))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1 of 2 ignored'))
    warn.mockRestore()
  })
})
