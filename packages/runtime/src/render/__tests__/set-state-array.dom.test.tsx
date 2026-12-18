// @vitest-environment jsdom
/**
 * A list put in page state with `setState`, then drawn with `repeat`.
 * Found by the market's publisher centre (5.0.0): one empty row.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown>; children?: React.ReactNode }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Box = ({ block, children }: P) => <div data-testid={block.id}>{children}</div>
const Btn = ({ block }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return <button type="button" data-testid={block.id} onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id } as never)} />
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, button: Btn as never, box: Box as never }

afterEach(() => cleanup())

const pageWith = (value: unknown) =>
  ({
    id: 'p',
    blocks: [
      { id: 'go', type: 'button', layout: L, props: {} },
      { id: 'rows', type: 'box', layout: L, repeat: '{{state.rows}}', children: [{ id: 'row', type: 'text', layout: L, props: { text: '{{item.name}}: ({{item.n}})' } }] },
    ],
    capabilities: [
      {
        capability: 'platform/persistence',
        config: {
          initialState: { src: [{ name: 'a', n: 1 }, { name: 'b', n: 2 }] },
          behaviors: [{ id: 'b', event: 'block:click', targetBlockId: 'go', actions: [{ type: 'setState', key: 'rows', value }] }],
        },
      },
    ],
  }) as never

const rows = (): string[] => screen.queryAllByTestId(/^row(--|$)/).map((e) => e.textContent ?? '')

describe('setState of a list, then repeat', () => {
  it('a literal list', async () => {
    render(<DataBoundSurfaceRenderer surface={pageWith([{ name: 'a', n: 1 }, { name: 'b', n: 2 }])} components={components} />)
    await act(async () => screen.getByTestId('go').click())
    await waitFor(() => expect(rows()).toEqual(['a: (1)', 'b: (2)']))
  })
  it('a list read from an expression', async () => {
    render(<DataBoundSurfaceRenderer surface={pageWith('{{state.src}}')} components={components} />)
    await act(async () => screen.getByTestId('go').click())
    await waitFor(() => expect(rows()).toEqual(['a: (1)', 'b: (2)']))
  })
})
