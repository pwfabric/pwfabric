// @vitest-environment jsdom
/**
 * An own-records aggregate a host rewrote into a `rest` source keeps its
 * `aggregate`; its filter reads `{{state.x}}`. The rewrite baked the filter
 * into the endpoint before any state existed, so the host was asked to count
 * rows equal to the literal text `{{state.kid}}` — always 0 (lab b8, e5a,
 * e5f). The filter is now resolved at fetch time, like `query.filter`, and
 * the source asks again when the state it reads changes.
 *
 * @module @pwfabric/runtime/render/__tests__/rest-aggregate-filter.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { withAggregateFilter } from '../endpoint.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const ROWS = [{ child: 'Ece' }, { child: 'Ece' }, { child: 'Can' }]

let calls: string[] = []
beforeEach(() => {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url)
      const raw = new URL(url, 'http://h').searchParams.get('filter')
      const f = raw ? (JSON.parse(raw) as { value?: unknown }) : {}
      const count = f.value === undefined ? ROWS.length : ROWS.filter((r) => r.child === f.value).length
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ data: { fn: 'count', value: count, count } }) }
    }) as never
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Btn = ({ block, props }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button
      type="button"
      data-testid={block.id}
      onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id } as never)}
    >
      {String(props.label ?? '')}
    </button>
  )
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, button: Btn as never }

const filter = { field: 'child', operator: 'eq', value: '{{state.kid}}' }
// Verbatim what the host's rewrite (cli host/receipts.ts, runner own-records.ts) writes.
const SOURCE = {
  id: 'stars',
  kind: 'rest',
  method: 'GET',
  endpoint: `/_host/records/Star/count?${new URLSearchParams({ filter: JSON.stringify(filter) }).toString()}`,
  authProviderRef: '/_host',
  returns: 'data',
  aggregate: { fn: 'count', filter },
}

function surface(): never {
  const blocks = [
    { id: 'probe', type: 'text', layout: L, props: { text: 'n={{stars.value}}' } },
    { id: 'to-can', type: 'button', layout: L, props: { label: 'Can', action: { type: 'setState', key: 'kid', value: 'Can' } } },
  ] as Block[]
  return {
    id: 'home',
    blocks,
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [SOURCE], initialState: { kid: 'Ece' } } }],
  } as never
}

describe('a rest aggregate resolves its filter against state', () => {
  it('asks the host with the state value, not the placeholder, and asks again when it changes', async () => {
    render(<DataBoundSurfaceRenderer surface={surface()} components={components} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('n=2'))
    expect(calls).toHaveLength(1)
    expect(decodeURIComponent(calls[0] as string)).toContain('"value":"Ece"')
    expect(calls[0]).not.toContain('state.kid')
    await act(async () => screen.getByTestId('to-can').click())
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('n=1'))
    expect(decodeURIComponent(calls[1] as string)).toContain('"value":"Can"')
  })
})

describe('withAggregateFilter', () => {
  it('replaces the filter parameter and keeps the others', () => {
    const out = withAggregateFilter('/r/T/aggregate?fn=sum&field=km&filter=%7B%7D', { field: 'a', operator: 'eq', value: 1 })
    const params = new URL(out, 'http://h').searchParams
    expect(params.get('fn')).toBe('sum')
    expect(params.get('field')).toBe('km')
    expect(JSON.parse(params.get('filter') as string)).toEqual({ field: 'a', operator: 'eq', value: 1 })
  })
  it('drops the parameter when the filter resolves to nothing', () => {
    expect(withAggregateFilter('/r/T/count?filter=x', {})).toBe('/r/T/count')
  })
})
