// @vitest-environment jsdom
/**
 * A page reading a `rest` source that answered ONE object (bound as a list
 * of one): in a repeat, `{{order[item.at]}}` with a text key reads the field,
 * and a field named like a list method (`entries`) reads the data, not the
 * method of the list.
 *
 * @module @pwfabric/runtime/render/__tests__/repeat-bracket-key.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import type { Block } from '@pwfabric/core'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const components: Partial<BlockComponentRegistry> = {
  text: (({ block, props }: { block: { id: string }; props: Record<string, unknown> }) => (
    <p data-testid={block.id}>{String(props.content ?? '')}</p>
  )) as never,
  box: (({ children }: { children?: React.ReactNode }) => <div>{children}</div>) as never,
}

describe('a one-object rest source read in a repeat', () => {
  it('reads a text key in brackets and a field named entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ small: 2, large: 5, entries: [1, 2, 3] }) })) as never)
    const L = DEFAULT_BLOCK_LAYOUT
    const blocks = [
      { id: 'list', type: 'box', layout: L, repeat: '{{sizes}}', children: [{ id: 'row', type: 'text', layout: L, props: { content: '{{item.at}}={{order[item.at]}}' } }] },
      { id: 'count', type: 'text', layout: L, props: { content: 'n={{length(order.entries)}}' } },
    ] as unknown as Block[]
    const surface = {
      blocks,
      capabilities: [
        {
          capability: 'platform/persistence',
          config: {
            dataSources: [
              { id: 'order', kind: 'rest', endpoint: '/api/order' },
              { id: 'sizes', kind: 'static', staticData: [{ at: 'small' }, { at: 'large' }] },
            ],
          },
        },
      ],
    } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={components} />)
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('n=3'))
    expect(screen.queryAllByTestId(/^row(--|$)/).map((e) => e.textContent)).toEqual(['small=2', 'large=5'])
  })
})
