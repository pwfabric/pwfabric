// @vitest-environment jsdom
/**
 * A source that reads ONE record by id (`recordId`, data-protocol §2.2).
 *
 * An own-records `entity` source with `recordId` is served as the rest source
 * `{ endpoint: "<base>/records/<T>", recordId, returns: "data" }`. The
 * runtime resolves `recordId` against the page, percent-encodes it once and
 * asks `GET <endpoint>/<id>`:
 *   - it binds the record OBJECT (`{{booking.name}}`), never a list of one;
 *   - an empty id leaves the source idle: no request, no "not found", no error;
 *   - a 404 is the not-found state (`__notFound`), and with
 *     `notFoundWhenEmpty` the page is not found; a 401 is "unauthenticated";
 *   - the id cannot change the path (`../x`, `..`, `a/b?c`);
 *   - a `write` that names no id updates the record the source holds.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { dataSourceCacheKey } from '../data-cache.js'
import type { SurfaceAddress } from '../address.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const COLLECTION = 'https://api.example.com/records/Booking'

type Reply = { status: number; body: unknown }
let calls: { url: string; method: string; body?: string }[] = []

function serve(route: (url: string, method: string) => Reply): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, ...(typeof init?.body === 'string' ? { body: init.body } : {}) })
      const r = route(url, method)
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } })
    })
  )
}

const ADA = { id: 'b-1', name: 'Ada', seats: 2 }
const byId = (url: string): Reply =>
  url === `${COLLECTION}/b-1` ? { status: 200, body: { data: ADA } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such record.' } } }

beforeEach(() => {
  calls = []
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const Text = ({ props }: { props: Record<string, unknown> }) => <div data-testid="text">{String(props.content ?? '')}</div>
const Act = ({ props, context }: { props: Record<string, unknown>; context: { onEvent?: (e: unknown) => void } }) => (
  <button
    data-testid={String(props.testId)}
    onClick={() => context.onEvent?.({ type: 'block:click', surfaceId: 's', blockId: String(props.testId), timestamp: Date.now(), payload: { action: props.action } })}
  >
    act
  </button>
)
const components: Partial<BlockComponentRegistry> = { text: Text as never, act: Act as never }

function memoryAddress(): SurfaceAddress & { readonly notFound: ReturnType<typeof vi.fn> } {
  return { query: () => '', writeQuery: () => undefined, notFound: vi.fn() }
}

const booking = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'booking',
  kind: 'rest',
  method: 'GET',
  endpoint: COLLECTION,
  recordId: '{{state.id}}',
  returns: 'data',
  ...extra,
})

function page(id: unknown, source: Record<string, unknown>, content: string, more: unknown[] = []): never {
  return {
    blocks: [{ id: 't', type: 'text', layout: L, props: { content } }, ...more],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { id }, dataSources: [source] } }],
  } as never
}

describe('a recordId source', () => {
  it('asks GET <endpoint>/<id> and binds the record object, not a list of one', async () => {
    serve(byId)
    render(<DataBoundSurfaceRenderer surface={page('b-1', booking(), '{{booking.name}}|{{booking.seats}}|{{isArray(booking)}}|{{__status.booking}}')} components={components} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|2|false|200'))
    expect(calls).toEqual([{ url: `${COLLECTION}/b-1`, method: 'GET' }])
  })

  it('with an empty id it is idle: no request, neither not found nor an error — and the page is not replaced', async () => {
    serve(byId)
    const address = memoryAddress()
    render(
      <DataBoundSurfaceRenderer
        surface={page('', booking(), '{{__idle.booking}}|{{__notFound.booking}}|{{__errors.booking}}|{{__loading.booking}}')}
        components={components}
        address={address}
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('true|false||false'))
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toEqual([])
    expect(address.notFound).not.toHaveBeenCalled()
  })

  it('with notFoundWhenEmpty, an id that reaches the state a moment after the address shows the record, never not-found', async () => {
    serve(byId)
    const address = memoryAddress()
    const { rerender } = render(<DataBoundSurfaceRenderer surface={page('', booking({ notFoundWhenEmpty: true }), '{{booking.name}}')} components={components} address={address} />)
    await new Promise((r) => setTimeout(r, 30))
    rerender(<DataBoundSurfaceRenderer surface={page('b-1', booking({ notFoundWhenEmpty: true }), '{{booking.name}}')} components={components} address={address} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada'))
    await new Promise((r) => setTimeout(r, 200))
    expect(address.notFound).not.toHaveBeenCalled()
  })

  it('with notFoundWhenEmpty and an id that stays empty, the page is not found (once it stays idle)', async () => {
    serve(byId)
    const address = memoryAddress()
    render(<DataBoundSurfaceRenderer surface={page('', booking({ notFoundWhenEmpty: true }), '{{booking.name}}')} components={components} address={address} />)
    await waitFor(() => expect(address.notFound).toHaveBeenCalledTimes(1))
    expect(calls).toEqual([])
  })

  it('a 404 is the not-found state; with notFoundWhenEmpty the page is not found, once', async () => {
    serve(byId)
    render(<DataBoundSurfaceRenderer surface={page('nope', booking(), '{{__notFound.booking}}|{{__errors.booking}}|{{booking.name}}')} components={components} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('true|not_found|'))
    cleanup()

    const address = memoryAddress()
    render(<DataBoundSurfaceRenderer surface={page('nope', booking({ notFoundWhenEmpty: true }), '{{booking.name}}')} components={components} address={address} />)
    await waitFor(() => expect(address.notFound).toHaveBeenCalledTimes(1))
  })

  it('a 401 is "unauthenticated", not not-found', async () => {
    serve(() => ({ status: 401, body: { error: { code: 'SIGN_IN_REQUIRED', message: 'Sign in.' } } }))
    const address = memoryAddress()
    render(
      <DataBoundSurfaceRenderer
        surface={page('b-1', booking({ notFoundWhenEmpty: true }), '{{__errors.booking}}|{{__errorCodes.booking}}|{{__notFound.booking}}')}
        components={components}
        address={address}
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('unauthenticated|401|false'))
    expect(address.notFound).not.toHaveBeenCalled()
  })

  it('percent-encodes the id once: it can never change the path', async () => {
    serve(() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } }))
    const ids = ['../x', 'a b/c?d=1#e', '%2e%2e', 'ü']
    for (const id of ids) {
      render(<DataBoundSurfaceRenderer surface={page(id, booking(), '{{__notFound.booking}}')} components={components} />)
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('true'))
      cleanup()
    }
    expect(calls.map((c) => c.url)).toEqual(ids.map((id) => `${COLLECTION}/${encodeURIComponent(id)}`))
  })

  it('an id that is exactly "." or ".." asks for nothing (it would climb the path)', async () => {
    serve(byId)
    for (const id of ['.', '..', '  ']) {
      render(<DataBoundSurfaceRenderer surface={page(id, booking(), '{{__idle.booking}}')} components={components} />)
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('true'))
      cleanup()
    }
    expect(calls).toEqual([])
  })

  it('a write that names no id updates the record the source holds: PATCH <endpoint>/<id>', async () => {
    serve((url, method) => (method === 'PATCH' ? { status: 200, body: { data: { ...ADA, seats: 3 } } } : byId(url)))
    const write = { type: 'write', sourceId: 'booking', op: 'update', values: { seats: 3 } }
    render(
      <DataBoundSurfaceRenderer
        surface={page('b-1', booking(), '{{booking.name}}', [{ id: 'w', type: 'act', layout: L, props: { testId: 'save', action: write } }])}
        components={components}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada'))
    fireEvent.click(screen.getByTestId('save'))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')).toEqual({ url: `${COLLECTION}/b-1`, method: 'PATCH', body: JSON.stringify({ seats: 3 }) })
  })

  it('a declared id that resolves to nothing is refused, never sent to the held record', async () => {
    serve((url, method) => (method === 'GET' ? byId(url) : { status: 200, body: { data: {} } }))
    const write = { type: 'write', sourceId: 'booking', op: 'delete', id: '{{state.missing}}', statusKeys: { error: 'failed', detail: 'why' } }
    render(
      <DataBoundSurfaceRenderer
        surface={page('b-1', booking(), '{{booking.name}}|{{state.failed}}', [{ id: 'w', type: 'act', layout: L, props: { testId: 'del', action: write } }])}
        components={components}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|'))
    fireEvent.click(screen.getByTestId('del'))
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|true'))
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  it('while the record the address names is still loading (the address moved on), a write without an id is refused', async () => {
    let release: (() => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push({ url, method })
        if (method === 'GET' && url.endsWith('/b-2')) await new Promise<void>((r) => (release = r))
        const body = method === 'GET' ? { data: url.endsWith('/b-2') ? { id: 'b-2', name: 'Bora' } : ADA } : { data: {} }
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      })
    )
    const write = { type: 'write', sourceId: 'booking', op: 'delete', statusKeys: { error: 'failed' } }
    const go = { type: 'setState', key: 'id', value: 'b-2' }
    render(
      <DataBoundSurfaceRenderer
        surface={page('b-1', booking(), '{{booking.name}}|{{state.failed}}', [
          { id: 'w', type: 'act', layout: L, props: { testId: 'del', action: write } },
          { id: 'g', type: 'act', layout: L, props: { testId: 'go', action: go } },
        ])}
        components={components}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|'))
    fireEvent.click(screen.getByTestId('go'))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/b-2'))).toBe(true))
    fireEvent.click(screen.getByTestId('del'))
    await waitFor(() => expect(screen.getByTestId('text').textContent).toContain('|true'))
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([])
    release?.()
  })

  it('a retry writes the record of the first attempt, never the one the address moved to', async () => {
    let failing = true
    serve((url, method) => {
      if (method === 'PATCH') return failing ? { status: 500, body: {} } : { status: 200, body: { data: { ...ADA, seats: 3 } } }
      if (url.endsWith('/b-2')) return { status: 200, body: { data: { id: 'b-2', name: 'Bora' } } }
      return byId(url)
    })
    const retries: (() => void)[] = []
    const onFail = (e: Event): void => void retries.push((e as CustomEvent<{ retry?: () => void }>).detail.retry ?? (() => undefined))
    window.addEventListener('pw-write-failed', onFail)
    try {
      const write = { type: 'write', sourceId: 'booking', op: 'update', values: { seats: 3 } }
      const go = { type: 'setState', key: 'id', value: 'b-2' }
      render(
        <DataBoundSurfaceRenderer
          surface={page('b-1', booking(), '{{booking.name}}', [
            { id: 'w', type: 'act', layout: L, props: { testId: 'save', action: write } },
            { id: 'g', type: 'act', layout: L, props: { testId: 'go', action: go } },
          ])}
          components={components}
          interactionMode="live"
        />
      )
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada'))
      fireEvent.click(screen.getByTestId('save'))
      await waitFor(() => expect(retries).toHaveLength(1))
      fireEvent.click(screen.getByTestId('go'))
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Bora'))
      failing = false
      retries[0]!()
      await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2))
      expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.url)).toEqual([`${COLLECTION}/b-1`, `${COLLECTION}/b-1`])
    } finally {
      window.removeEventListener('pw-write-failed', onFail)
    }
  })

  for (const path of ['/', '?x=1', '//', 'files/{{state.nowhere}}']) {
    it(`a write whose path normalises to no segment or an empty one (${path}) is refused`, async () => {
      serve((url, method) => (method === 'GET' ? byId(url) : { status: 200, body: { data: {} } }))
      const write = { type: 'write', sourceId: 'booking', op: 'create', values: { seats: 1 }, path, statusKeys: { error: 'failed' } }
      render(
        <DataBoundSurfaceRenderer
          surface={page('b-1', booking(), '{{booking.name}}|{{state.failed}}', [{ id: 'w', type: 'act', layout: L, props: { testId: 'mk', action: write } }])}
          components={components}
          interactionMode="live"
        />
      )
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|'))
      fireEvent.click(screen.getByTestId('mk'))
      await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|true'))
      expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
    })
  }

  it('a declared path that resolves to the number 0 is used, not dropped (the gate and the request read the same path)', async () => {
    serve((url, method) => (method === 'GET' ? byId(url) : { status: 200, body: { data: { id: 'n' } } }))
    const write = { type: 'write', sourceId: 'booking', op: 'create', values: { seats: 1 }, path: '{{state.zero}}' }
    const surface = {
      blocks: [{ id: 't', type: 'text', layout: L, props: { content: '{{booking.name}}' } }, { id: 'w', type: 'act', layout: L, props: { testId: 'mk', action: write } }],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { id: 'b-1', zero: 0 }, dataSources: [booking()] } }],
    } as never
    render(<DataBoundSurfaceRenderer surface={surface} components={components} interactionMode="live" />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada'))
    fireEvent.click(screen.getByTestId('mk'))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    expect(calls.find((c) => c.method === 'POST')?.url).toBe(`${COLLECTION}/0`)
  })

  it('a write whose declared path resolves to nothing is refused, never sent to the default target', async () => {
    serve((url, method) => (method === 'GET' ? byId(url) : { status: 200, body: { data: {} } }))
    const write = { type: 'write', sourceId: 'booking', op: 'create', values: { seats: 1 }, path: '{{state.nowhere}}', statusKeys: { error: 'failed' } }
    render(
      <DataBoundSurfaceRenderer
        surface={page('b-1', booking(), '{{booking.name}}|{{state.failed}}', [{ id: 'w', type: 'act', layout: L, props: { testId: 'mk', action: write } }])}
        components={components}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|'))
    fireEvent.click(screen.getByTestId('mk'))
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Ada|true'))
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  it('remembers each record under its own cache key, and none for an idle one', () => {
    const source = booking() as never
    expect(dataSourceCacheKey(source, { id: 'a' })).not.toBe(dataSourceCacheKey(source, { id: 'b' }))
    expect(dataSourceCacheKey(source, { id: '' })).toBeUndefined()
  })
})

describe('a recordId entity source served by a facade (no records base)', () => {
  it('binds the one record of that id, or the not-found state when there is none', async () => {
    const rows = [{ id: 'b-1', name: 'Ada' }, { id: 'b-2', name: 'Grace' }]
    const facade = {
      resolveBinding: vi.fn(async (_t: string, q: { filter?: { field: string; value: unknown } }) => {
        const items = rows.filter((r) => !q?.filter || r.id === q.filter.value)
        return { items, total: items.length, hasMore: false }
      }),
      store: {},
    }
    const source = { id: 'booking', kind: 'entity', entityType: 'Booking', recordId: '{{state.id}}' }
    render(<DataBoundSurfaceRenderer surface={page('b-2', source, '{{booking.name}}|{{isArray(booking)}}')} components={components} entityFacade={facade as never} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Grace|false'))
    cleanup()
    render(<DataBoundSurfaceRenderer surface={page('b-9', source, '{{__notFound.booking}}|{{booking}}')} components={components} entityFacade={facade as never} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('true|'))
  })

  it('with nothing connected, draws the fallback row of that id', async () => {
    const source = { id: 'booking', kind: 'entity', entityType: 'Booking', recordId: '{{state.id}}', fallback: [{ id: 'b-1', name: 'Ada' }, { id: 'b-2', name: 'Grace' }] }
    render(<DataBoundSurfaceRenderer surface={page('b-2', source, '{{booking.name}}|{{__errors.booking}}')} components={components} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Grace|unconnected'))
  })
})
