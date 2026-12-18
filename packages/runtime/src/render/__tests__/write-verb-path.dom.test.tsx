// @vitest-environment jsdom
/**
 * 4.5 — a `write` action's `method` and `path` reach the request.
 *
 * @module @pwfabric/runtime/render/__tests__/write-verb-path.dom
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

const Btn = ({ block }: { block: Block }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button type="button" data-testid={block.id} onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id } as never)}>
      go
    </button>
  )
}
const Text = ({ block, props }: { block: Block; props: Record<string, unknown> }) => <div data-testid={block.id}>{String(props.text ?? '')}</div>

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a write action that names its verb and path', () => {
  it('POSTs <endpoint>/<id>/answer, with the values as the body, and runs onSuccess', async () => {
    const requests: { method: string; url: string; body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({ method: init?.method ?? 'GET', url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
        return { ok: true, status: 200, json: async () => ({ data: init?.method === 'POST' ? { id: 'p1' } : [] }) }
      }) as never
    )
    const action = { type: 'write', sourceId: 'projects', op: 'update', id: 'p1', method: 'POST', path: 'answer', values: { question: 'q1' }, onSuccess: [{ type: 'setState', key: 'done', value: 'yes' }] }
    render(
      <DataBoundSurfaceRenderer
        surface={
          {
            id: 'p',
            blocks: [
              { id: 'go', type: 'btn', layout: DEFAULT_BLOCK_LAYOUT, props: { action } } as Block,
              { id: 'out', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { text: 'done={{state.done}}' } } as Block,
            ],
            capabilities: [
              {
                capability: 'platform/persistence',
                config: { initialState: { done: 'no' }, dataSources: [{ id: 'projects', kind: 'rest', endpoint: 'https://api.test/api/projects', returns: 'data' }] },
              },
            ],
          } as never
        }
        components={{ btn: Btn as never, text: Text as never }}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.queryByTestId('go')).not.toBeNull())
    await act(async () => screen.getByTestId('go').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('done=yes'))
    expect(requests.filter((r) => r.method !== 'GET')).toEqual([{ method: 'POST', url: 'https://api.test/api/projects/p1/answer', body: { question: 'q1' } }])
  })
})
