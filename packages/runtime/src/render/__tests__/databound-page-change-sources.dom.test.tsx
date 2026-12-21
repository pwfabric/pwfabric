// @vitest-environment jsdom
/**
 * Two pages that declare a source with the same id, drawn one after the other
 * in the same mount (an app layout, receipt §4): the source is asked again only
 * when its request is another one, and it never stays loading.
 *
 * @module @pwfabric/runtime/render/__tests__/databound-page-change-sources.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { SurfaceAddress } from '../address.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())

const L = DEFAULT_BLOCK_LAYOUT
const Text = ({ props }: { props: Record<string, unknown> }) => <div data-testid="t">{String(props.text ?? '')}</div>
const components: Partial<BlockComponentRegistry> = { text: Text as never }
const shown = (): string | null => screen.getByTestId('t').textContent

const page = (kind: string, more: Record<string, unknown> = {}): never =>
  ({
    blocks: [{ id: 't', type: 'text', layout: L, props: { text: '{{rows.0.name}}|{{__loading.rows}}' } }],
    capabilities: [
      {
        capability: 'platform/persistence',
        config: { dataSources: [{ id: 'rows', kind: 'entity', entityType: 'Row', query: { filter: { field: 'kind', operator: 'eq', value: kind } }, ...more }] },
      },
    ],
  }) as never

/** Answers when told to: each request waits in `waiting` until `answer()`. */
function facade() {
  const waiting: (() => void)[] = []
  const asked: string[] = []
  return {
    asked,
    answer: async () => act(async () => waiting.splice(0).forEach((go) => go())),
    resolveBinding: (_t: string, q: { filter: { value: string } }) => {
      asked.push(q.filter.value)
      const items = q.filter.value === 'none' || q.filter.value === 'gone' ? [] : [{ id: '1', name: q.filter.value }]
      return new Promise((resolve) => waiting.push(() => resolve({ items, total: items.length, offset: 0, limit: 50, hasMore: false })))
    },
  }
}

function setup() {
  const f = facade()
  const rows = new Map<string, unknown>()
  const dataCache = { get: (k: string) => rows.get(k), set: (k: string, v: unknown) => void rows.set(k, v) }
  const view = (key: string, surface: never, more: Record<string, unknown> = {}): React.ReactElement => (
    <DataBoundSurfaceRenderer surface={surface} pageKey={key} components={components} entityFacade={f as never} dataCache={dataCache} loadingStrategy="immediate" {...more} />
  )
  return { f, view }
}

describe('a source two pages declare, in the same mount', () => {
  it('with the same request: the rows stay, settled, and are not asked for again — there and back', async () => {
    const { f, view } = setup()
    const { rerender } = render(view('a', page('x')))
    await f.answer()
    await waitFor(() => expect(shown()).toBe('x|false'))
    for (const key of ['b', 'a', 'b']) {
      await act(async () => rerender(view(key, page('x'))))
      expect(shown()).toBe('x|false')
    }
    expect(f.asked).toEqual(['x'])
  })

  it('with another request: its own rows or none, never the last page\'s, and it settles', async () => {
    const { f, view } = setup()
    const { rerender } = render(view('a', page('x')))
    await f.answer()
    await waitFor(() => expect(shown()).toBe('x|false'))
    await act(async () => rerender(view('b', page('y'))))
    expect(shown()).toBe('|true')
    await f.answer()
    await waitFor(() => expect(shown()).toBe('y|false'))
    // Back: yesterday's rows while today's load.
    await act(async () => rerender(view('a', page('x'))))
    expect(shown()).toBe('x|true')
    await f.answer()
    await waitFor(() => expect(shown()).toBe('x|false'))
    expect(f.asked).toEqual(['x', 'y', 'x'])
  })

  it('left before the first answer: one request serves both pages, and another page\'s answer is dropped', async () => {
    const { f, view } = setup()
    const { rerender } = render(view('a', page('x')))
    await act(async () => rerender(view('b', page('x'))))
    expect(shown()).toBe('|true')
    await act(async () => rerender(view('c', page('y'))))
    await act(async () => rerender(view('d', page('x'))))
    await f.answer()
    await waitFor(() => expect(shown()).toBe('x|false'))
    expect(f.asked).toEqual(['x', 'y', 'x'])
  })

  it('each page\'s missing record is reported to that page\'s address', async () => {
    const { f, view } = setup()
    const address = (): SurfaceAddress & { notFound: ReturnType<typeof vi.fn> } => ({ query: () => '', writeQuery: () => undefined, notFound: vi.fn() })
    const [one, two] = [address(), address()]
    const record = { notFoundWhenEmpty: true }
    const { rerender } = render(view('rec?none', page('none', record), { address: one }))
    await f.answer()
    await waitFor(() => expect(one.notFound).toHaveBeenCalledTimes(1))
    await act(async () => rerender(view('rec?gone', page('gone', record), { address: two })))
    await f.answer()
    await waitFor(() => expect(two.notFound).toHaveBeenCalledTimes(1))
    expect(one.notFound).toHaveBeenCalledTimes(1)
  })
})
