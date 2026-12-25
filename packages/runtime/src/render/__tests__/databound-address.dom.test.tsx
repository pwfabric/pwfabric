// @vitest-environment jsdom
/**
 * A data-bound page and its address (render/address.ts, address-sync.ts).
 *
 *  1. URL STATE. A control writing `state.<key>` was seeded from the address
 *     but never wrote back, so a reload lost it. The keys a page declares in
 *     `urlState` are written to the host's address on change (replace, not
 *     push); undeclared keys never are.
 *  2. NOT FOUND. A `notFoundWhenEmpty` source that settles with no record
 *     tells the host's address, once; one that answers a row, or fails for
 *     another reason, does not.
 */

import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { SurfaceAddress } from '../address.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const L = DEFAULT_BLOCK_LAYOUT

type MemoryAddress = SurfaceAddress & {
  readonly writes: [Record<string, string | null>, string][]
  readonly notFound: ReturnType<typeof vi.fn>
}

function memoryAddress(initial = ''): MemoryAddress {
  let query = initial
  const writes: [Record<string, string | null>, string][] = []
  return {
    writes,
    query: () => query,
    writeQuery(values, how) {
      writes.push([{ ...values }, how])
      const q = new URLSearchParams(query)
      for (const [k, v] of Object.entries(values)) {
        if (v === null) q.delete(k)
        else q.set(k, v)
      }
      query = q.toString()
    },
    notFound: vi.fn(),
  }
}

const Setter = ({ props, context }: { props: Record<string, unknown>; context: { onEvent?: (e: unknown) => void } }) => (
  <button
    data-testid={String(props.testId)}
    onClick={() =>
      context.onEvent?.({
        type: 'block:click',
        surfaceId: 's',
        blockId: String(props.testId),
        timestamp: Date.now(),
        payload: { action: { type: 'setState', key: props.stateKey, value: props.value } },
      })
    }
  >
    set
  </button>
)
const Act = ({ props, context }: { props: Record<string, unknown>; context: { onEvent?: (e: unknown) => void } }) => (
  <button data-testid={String(props.testId)} onClick={() => context.onEvent?.({ type: 'block:click', surfaceId: 's', blockId: String(props.testId), timestamp: Date.now(), payload: { action: props.action } })}>act</button>
)
const Text = ({ props }: { props: Record<string, unknown> }) => <div data-testid="text">{String(props.content ?? '')}</div>
const components: Partial<BlockComponentRegistry> = { setter: Setter as never, act: Act as never, text: Text as never }

function page(config: Record<string, unknown>, blocks: unknown[]): never {
  return { blocks, capabilities: [{ capability: 'platform/persistence', config }] } as never
}

describe('urlState', () => {
  it('writes a declared key to the address when it changes, replacing the entry', async () => {
    const address = memoryAddress('severity=low')
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: { severity: 'low', draft: '' }, urlState: ['severity'] }, [
          { id: 'a', type: 'setter', layout: L, props: { testId: 'high', stateKey: 'severity', value: 'high' } },
          { id: 'b', type: 'setter', layout: L, props: { testId: 'all', stateKey: 'severity', value: '' } },
          { id: 'c', type: 'setter', layout: L, props: { testId: 'draft', stateKey: 'draft', value: 'x' } },
          { id: 't', type: 'text', layout: L, props: { content: '{{state.severity}}' } },
        ])}
        components={components}
        address={address}
      />
    )
    // The first render holds what the address seeded: nothing is written.
    expect(address.writes).toEqual([])
    fireEvent.click(screen.getByTestId('high'))
    await waitFor(() => expect(address.writes).toEqual([[{ severity: 'high' }, 'replace']]))
    // An undeclared key stays out of the address.
    fireEvent.click(screen.getByTestId('draft'))
    // "All" ('') removes the key.
    fireEvent.click(screen.getByTestId('all'))
    await waitFor(() =>
      expect(address.writes).toEqual([
        [{ severity: 'high' }, 'replace'],
        [{ severity: null }, 'replace'],
      ])
    )
    expect(address.query()).toBe('')
  })

  it('an inert canvas never writes', async () => {
    const address = memoryAddress()
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: { tab: 'a' }, urlState: ['tab'] }, [
          { id: 'a', type: 'setter', layout: L, props: { testId: 'b', stateKey: 'tab', value: 'b' } },
        ])}
        components={components}
        address={address}
        interactionMode="inert"
      />
    )
    fireEvent.click(screen.getByTestId('b'))
    await new Promise((r) => setTimeout(r, 20))
    expect(address.writes).toEqual([])
  })
})

describe('sessionState', () => {
  it('writes a declared key to the session when it changes — a list too — and nothing else', async () => {
    const writes: Record<string, unknown>[] = []
    let stored: Record<string, unknown> = {}
    const session = { read: () => stored, write: (c: Readonly<Record<string, unknown>>) => void (writes.push({ ...c }), (stored = { ...stored, ...c })) }
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: { cart: [], draft: '' }, sessionState: ['cart'] }, [
          { id: 'a', type: 'setter', layout: L, props: { testId: 'add', stateKey: 'cart', value: [{ variant: 'kobalt', qty: 2 }] } },
          { id: 'c', type: 'setter', layout: L, props: { testId: 'draft', stateKey: 'draft', value: 'x' } },
        ])}
        components={components}
        session={session}
      />
    )
    expect(writes).toEqual([])
    fireEvent.click(screen.getByTestId('draft'))
    fireEvent.click(screen.getByTestId('add'))
    await waitFor(() => expect(writes).toEqual([{ cart: [{ variant: 'kobalt', qty: 2 }] }]))
  })

  it('writes a session key at once, on the action — before any render — so leaving the page right after keeps it', () => {
    let stored: Record<string, unknown> = { cart: [{ sku: 'old' }] }
    const session = { read: () => stored, write: (c: Readonly<Record<string, unknown>>) => void (stored = { ...stored, ...c }) }
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: { cart: [{ sku: 'old' }] }, sessionState: ['cart'] }, [
          { id: 'a', type: 'act', layout: L, props: { testId: 'add', action: { type: 'addToState', key: 'cart', value: { sku: 'new' } } } },
          { id: 'e', type: 'act', layout: L, props: { testId: 'empty', action: { type: 'setState', key: 'cart', value: [] } } },
        ])}
        components={components}
        session={session}
      />
    )
    fireEvent.click(screen.getByTestId('add'))
    fireEvent.click(screen.getByTestId('add'))
    expect(stored).toEqual({ cart: [{ sku: 'old' }, { sku: 'new' }, { sku: 'new' }] })
    fireEvent.click(screen.getByTestId('empty'))
    cleanup()
    expect(stored).toEqual({ cart: [] })
  })

  it('an inert canvas never writes', async () => {
    const writes: unknown[] = []
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: { cart: [] }, sessionState: ['cart'] }, [{ id: 'a', type: 'setter', layout: L, props: { testId: 'add', stateKey: 'cart', value: [1] } }])}
        components={components}
        session={{ read: () => ({}), write: (c) => void writes.push(c) }}
        interactionMode="inert"
      />
    )
    fireEvent.click(screen.getByTestId('add'))
    await new Promise((r) => setTimeout(r, 50))
    expect(writes).toEqual([])
  })

  it('notes the values the address brought, and not the ones the page wrote', async () => {
    let stored: Record<string, unknown> = {}
    const session = { read: () => stored, write: (c: Readonly<Record<string, unknown>>) => void (stored = { ...stored, ...c }) }
    const drawn = (config: Record<string, unknown>) => (
      <DataBoundSurfaceRenderer
        surface={page({ sessionState: ['source', 'plan'], ...config }, [{ id: 'a', type: 'setter', layout: L, props: { testId: 'set', stateKey: 'plan', value: 'pro' } }])}
        components={components}
        session={session}
      />
    )
    // The built first frame knows no address; the seed comes in the update after it.
    const view = render(drawn({ initialState: { source: '', plan: '' } }))
    view.rerender(drawn({ initialState: { source: 'https://evil.example', plan: '' }, visitorState: ['source'] }))
    await waitFor(() => expect(stored).toEqual({ source: 'https://evil.example', __address: { source: 'https://evil.example' } }))
    fireEvent.click(screen.getByTestId('set'))
    await waitFor(() => expect(stored).toEqual({ source: 'https://evil.example', plan: 'pro', __address: { source: 'https://evil.example' } }))
  })
})

describe('addToState / removeFromState', () => {
  it('appends to a list in state, removes a line by index, starts a list on an empty key', async () => {
    render(
      <DataBoundSurfaceRenderer
        surface={page({ initialState: {} }, [
          { id: 'a', type: 'act', layout: L, props: { testId: 'add-a', action: { type: 'addToState', key: 'cart', value: { sku: 'a', qty: 1 } } } },
          { id: 'b', type: 'act', layout: L, props: { testId: 'add-b', action: { type: 'addToState', key: 'cart', value: { sku: 'b', qty: 2 } } } },
          { id: 'r', type: 'act', layout: L, props: { testId: 'rm-0', action: { type: 'removeFromState', key: 'cart', index: '0' } } },
          { id: 'x', type: 'act', layout: L, props: { testId: 'rm-9', action: { type: 'removeFromState', key: 'cart', index: 9 } } },
          { id: 't', type: 'text', layout: L, props: { content: '{{state.cart.length}}:{{state.cart.0.sku}}' } },
        ])}
        components={components}
      />
    )
    fireEvent.click(screen.getByTestId('add-a'))
    fireEvent.click(screen.getByTestId('add-b'))
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('2:a'))
    fireEvent.click(screen.getByTestId('rm-9'))
    fireEvent.click(screen.getByTestId('rm-0'))
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('1:b'))
  })
})

describe('notFoundWhenEmpty', () => {
  const source = (rows: unknown[]): Record<string, unknown> => ({ id: 'dish', kind: 'static', staticData: rows, notFoundWhenEmpty: true })

  it('a record source that settles with no row tells the address, once', async () => {
    const address = memoryAddress('id=nope')
    render(
      <DataBoundSurfaceRenderer
        surface={page({ dataSources: [source([])] }, [{ id: 't', type: 'text', layout: L, props: { content: '{{dish.0.name}}' } }])}
        components={components}
        address={address}
      />
    )
    await waitFor(() => expect(address.notFound).toHaveBeenCalledTimes(1))
  })

  it('a record source that finds its row does not', async () => {
    const address = memoryAddress('id=1')
    render(
      <DataBoundSurfaceRenderer
        surface={page({ dataSources: [source([{ name: 'Soup' }])] }, [{ id: 't', type: 'text', layout: L, props: { content: '{{dish.0.name}}' } }])}
        components={components}
        address={address}
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('Soup'))
    expect(address.notFound).not.toHaveBeenCalled()
  })

  it('E-3: a missing record keeps the loading frame until the host replaces the page (no shift to an empty body)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No such dish.' } }), { status: 404 }))
    )
    const blocks = [{ id: 't', type: 'text', layout: L, props: { content: '{{__loading.dish}}|{{__notFound.dish}}|{{dish.length}}' } }]
    const surface = page({ dataSources: [{ id: 'dish', kind: 'rest', endpoint: 'https://api.example.com/missing', notFoundWhenEmpty: true }] }, blocks)
    const address = memoryAddress('id=nope')
    render(<DataBoundSurfaceRenderer surface={surface} components={components} address={address} />)
    await waitFor(() => expect(address.notFound).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    // The frame the page loaded in is what stays on screen until the host
    // draws its not-found page in its place: nothing collapses first.
    expect(screen.getByTestId('text').textContent).toBe('true|false|')
    cleanup()

    // With no host address to replace it, the page shows what it found.
    render(<DataBoundSurfaceRenderer surface={surface} components={components} />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('false|true|'))
  })

  it('E-3: a list keyed by the same unknown id does not settle empty first — the whole frame waits for the record', async () => {
    let answerRecord: (r: Response) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.includes('/hours')
          ? Promise.resolve(new Response(JSON.stringify([]), { status: 200 }))
          : new Promise<Response>((resolve) => (answerRecord = resolve))
      )
    )
    const blocks = [{ id: 't', type: 'text', layout: L, props: { content: '{{__loading.hours}}|{{hours.length}}|{{__loading.city}}' } }]
    const surface = page(
      {
        dataSources: [
          { id: 'hours', kind: 'rest', endpoint: 'https://api.example.com/hours' },
          { id: 'city', kind: 'rest', endpoint: 'https://api.example.com/city', notFoundWhenEmpty: true },
        ],
      },
      blocks
    )
    const address = memoryAddress('city=nope')
    // Painted at once, as the runner paints (first-frame.ts).
    render(<DataBoundSurfaceRenderer surface={surface} components={components} address={address} loadingStrategy="immediate" />)
    await new Promise((r) => setTimeout(r, 30))
    // The hours answered (empty); the record has not: the page is still the frame it loaded in.
    expect(screen.getByTestId('text').textContent).toBe('true||true')
    answerRecord(new Response(JSON.stringify({ name: 'Ankara' }), { status: 200 }))
    // The record came: everything the page fetched shows at once.
    await waitFor(() => expect(screen.getByTestId('text').textContent).toBe('false|0|false'))
    expect(address.notFound).not.toHaveBeenCalled()
  })

  it('E-3: an idle record (its key not seeded yet) keeps the frame even before the host hands an address', async () => {
    const blocks = [{ id: 't', type: 'text', layout: L, props: { content: '{{__loading.dish}}|{{__idle.dish}}' } }]
    const surface = page(
      { initialState: { id: '' }, dataSources: [{ id: 'dish', kind: 'rest', endpoint: 'https://api.example.com/dishes/{{state.id}}', notFoundWhenEmpty: true }] },
      blocks
    )
    render(<DataBoundSurfaceRenderer surface={surface} components={components} />)
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getByTestId('text').textContent).toBe('true|false')
    cleanup()
    // An inert canvas shows what the source answered.
    render(<DataBoundSurfaceRenderer surface={surface} components={components} interactionMode="inert" />)
    await waitFor(() => expect(screen.getByTestId('text').textContent).not.toBe(''))
  })

  it('a 404 is not found; a refused read is the source error, not not-found', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('missing')
        ? new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No such dish.' } }), { status: 404 })
        : new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'No.' } }), { status: 403 })
    )
    vi.stubGlobal('fetch', fetchMock)
    const missing = memoryAddress()
    render(
      <DataBoundSurfaceRenderer
        surface={page({ dataSources: [{ id: 'dish', kind: 'rest', endpoint: 'https://api.example.com/missing', notFoundWhenEmpty: true }] }, [])}
        components={components}
        address={missing}
      />
    )
    await waitFor(() => expect(missing.notFound).toHaveBeenCalledTimes(1))
    cleanup()

    const refused = memoryAddress()
    render(
      <DataBoundSurfaceRenderer
        surface={page({ dataSources: [{ id: 'dish', kind: 'rest', endpoint: 'https://api.example.com/refused', notFoundWhenEmpty: true }] }, [
          { id: 't', type: 'text', layout: L, props: { content: '{{__errors.dish}}' } },
        ])}
        components={components}
        address={refused}
      />
    )
    await waitFor(() => expect(screen.getByTestId('text').textContent).not.toBe(''))
    await new Promise((r) => setTimeout(r, 20))
    expect(refused.notFound).not.toHaveBeenCalled()
  })
})
