// @vitest-environment jsdom
/**
 * A SOURCE THAT HAS NOT ANSWERED IS UNKNOWN, NOT EMPTY (resolve-expressions.ts, UNKNOWN).
 *
 * The first frame (the build's static HTML) and the live page while its data
 * loads must not draw a branch that reads a source that has not answered:
 * "No such project", "No items yet" and "0 items" are what a source answering
 * with nothing would say, and they showed (and were baked into index.html)
 * until the data arrived. Such a block is its wrapper only — `data-pwf-pending`
 * — and resolves as it always did once the source answers.
 *
 * @module @pwfabric/runtime/render/__tests__/first-frame-unknown-data.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, expect, it, afterEach, vi } from 'vitest'
import * as React from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const L = DEFAULT_BLOCK_LAYOUT
const Text = ({ props }: { props: Record<string, unknown> }) => <p data-testid={String(props.testId ?? 'text')}>{String(props.content ?? '')}</p>
const components: Partial<BlockComponentRegistry> = { text: Text as never }

const BLOCKS = [
  { id: 'static', type: 'text', layout: L, props: { content: 'STATIC TEXT' } },
  { id: 'empty', type: 'text', layout: L, visibleWhen: '{{length(items) == 0}}', props: { content: 'NO ITEMS YET' } },
  { id: 'missing', type: 'text', layout: L, visibleWhen: "{{!(find(items, 'id', state.id))}}", props: { content: 'NO SUCH PROJECT' } },
  { id: 'guarded', type: 'text', layout: L, visibleWhen: '{{!__loading.items && length(items) == 0}}', props: { content: 'GUARDED EMPTY' } },
  { id: 'count', type: 'text', layout: L, props: { testId: 'count', content: '{{length(items)}} items' } },
  { id: 'skeleton', type: 'text', layout: L, props: { content: 'loading={{__loading.items}} n={{length(items)}}' } },
  { id: 'state-only', type: 'text', layout: L, visibleWhen: "{{state.id == ''}}", props: { content: 'NO ID' } },
]

function surface(): never {
  return {
    id: 'p',
    blocks: BLOCKS,
    capabilities: [
      {
        capability: 'platform/persistence',
        config: { dataSources: [{ id: 'items', kind: 'rest', endpoint: '/api/items' }], initialState: { id: '' } },
      },
    ],
  } as never
}

function answer(rows: unknown[]): { fetch: ReturnType<typeof vi.fn>; settle: () => void } {
  let settle: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (settle = resolve))
  const fetch = vi.fn(async () => {
    await gate
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetch)
  return { fetch, settle }
}

const element = (): React.ReactElement => (
  <DataBoundSurfaceRenderer surface={surface()} components={components} loadingStrategy="immediate" />
)

describe('the static first frame', () => {
  it('draws no empty or not-found text for a source that has not answered, and keeps static text', () => {
    const html = renderToString(element())
    expect(html).not.toContain('NO ITEMS YET')
    expect(html).not.toContain('NO SUCH PROJECT')
    expect(html).not.toContain('0 items')
    // A text that reads it resolves to nothing; the block is drawn (not pending).
    expect(html).toMatch(/data-testid="count"><\/p>/)
    // The blocks that read the source are their wrapper only, marked pending.
    for (const id of ['empty', 'missing']) {
      expect(html).toMatch(new RegExp(`data-block-id="${id}"[^>]*data-pwf-pending=""[^>]*></div>`))
    }
    // Static text and state-only content are drawn as before.
    expect(html).toContain('STATIC TEXT')
    expect(html).toContain('NO ID')
    expect(html).not.toMatch(/data-block-id="static"[^>]*data-pwf-pending/)
  })

  it('a block guarded with __loading behaves as before: the author’s guard decides', () => {
    const html = renderToString(element())
    expect(html).not.toContain('GUARDED EMPTY')
    expect(html).not.toMatch(/data-block-id="guarded"[^>]*data-pwf-pending/)
    expect(html).toContain('loading=true n=0')
    expect(html).not.toMatch(/data-block-id="skeleton"[^>]*data-pwf-pending/)
  })
})

describe('the live page while the source loads and after it answers', () => {
  it('shows no empty state while loading, and the empty state once the source answers with zero rows', async () => {
    const { settle } = answer([])
    const { container, queryByText } = render(element())
    expect(queryByText('NO ITEMS YET')).toBeNull()
    expect(queryByText('NO SUCH PROJECT')).toBeNull()
    expect(container.querySelectorAll('[data-pwf-pending]').length).toBe(2)
    await act(async () => settle())
    await waitFor(() => expect(queryByText('NO ITEMS YET')).not.toBeNull())
    // A real empty answer is an answer: the empty state, the not-found text and the count show.
    expect(queryByText('NO SUCH PROJECT')).not.toBeNull()
    expect(queryByText('0 items')).not.toBeNull()
    expect(queryByText('GUARDED EMPTY')).not.toBeNull()
    expect(container.querySelectorAll('[data-pwf-pending]').length).toBe(0)
  })

  it('with rows answered, the empty state stays away and the count shows', async () => {
    const { settle } = answer([{ id: 'a' }, { id: 'b' }])
    const { container, queryByText } = render(element())
    expect(container.querySelectorAll('[data-pwf-pending]').length).toBe(2)
    await act(async () => settle())
    await waitFor(() => expect(queryByText('2 items')).not.toBeNull())
    expect(queryByText('NO ITEMS YET')).toBeNull()
    expect(container.querySelectorAll('[data-pwf-pending]').length).toBe(0)
  })

  it('hydrates the first frame without a mismatch, then fills in', async () => {
    const { settle } = answer([])
    const html = renderToString(element())
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.appendChild(host)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(host, element())
    })
    expect(errors).not.toHaveBeenCalled()
    expect(host.querySelectorAll('[data-pwf-pending]').length).toBe(2)
    await act(async () => settle())
    await waitFor(() => expect(host.textContent).toContain('NO ITEMS YET'))
    errors.mockRestore()
    act(() => root?.unmount())
    host.remove()
  })
})
