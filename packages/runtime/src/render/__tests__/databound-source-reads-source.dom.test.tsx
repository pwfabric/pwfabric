// @vitest-environment jsdom
/**
 * A source served over HTTP (the app's own records) whose query reads another
 * source's rows: it waits for them, asks once with the value, asks again when
 * they change, and a value that comes to nothing asks for nothing — never for
 * the whole collection (data-protocol §1.1, §3).
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const L = DEFAULT_BLOCK_LAYOUT
const records = (id: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, kind: 'rest', endpoint: `https://api.test/records/${id}`, serverQuery: true, ...more })
const where = (field: string, operator: string, value: unknown): Record<string, unknown> => ({ query: { filter: { field, operator, value } } })

let refresh: () => void = () => undefined
const Text = ({ props, context }: { props: Record<string, unknown>; context: { onEvent?: (e: unknown) => void } }) => {
  refresh = () => context.onEvent?.({ type: 'block:click', surfaceId: 's', blockId: 'out', timestamp: 0, payload: { action: { type: 'refreshAll' } } })
  return <div data-testid="out">{String(props.content ?? '')}</div>
}
const components: Partial<BlockComponentRegistry> = { text: Text as never }

/** Draws the sources; `answers` gives each collection's rows. Returns the requests: `[collection, filter]`. */
function draw(dataSources: Record<string, unknown>[], answers: Record<string, unknown>, content: string) {
  const asked: [string, unknown][] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(String(input))
      const name = url.pathname.split('/')[2] as string
      const filter = url.searchParams.get('filter')
      asked.push([name, filter === null ? null : (JSON.parse(filter) as { value: unknown }).value])
      return new Response(JSON.stringify({ data: answers[name] ?? [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
  )
  const surface = {
    blocks: [{ id: 'out', type: 'text', layout: L, props: { content } }],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: dataSources.map((s) => ({ ...s, ...(s['kind'] === 'rest' ? { returns: 'data' } : {}) })), initialState: {} } }],
  } as never
  render(<DataBoundSurfaceRenderer surface={surface} components={components as never} loadingStrategy="immediate" interactionMode="live" />)
  return asked
}
const out = (): string | null => screen.getByTestId('out').textContent

describe('a source over HTTP that reads another source', () => {
  it('asks once, with the values it read, whichever is declared first; asks again when they change', async () => {
    const answers: Record<string, unknown> = { taken: [{ id: 't1', room: 'r1' }, { id: 't2', room: 'r2' }], rooms: [{ id: 'r1' }, { id: 'r2' }] }
    const asked = draw([records('rooms', where('id', 'in', "{{pluck(taken, 'room')}}")), records('taken')], answers, '{{rooms.length}}|{{__loading.rooms}}|{{__idle.rooms}}')
    // Waiting is loading, not "nothing to ask".
    expect(out()).toBe('|true|false')
    await waitFor(() => expect(out()).toBe('2|false|false'))
    expect(asked).toEqual([['taken', null], ['rooms', ['r1', 'r2']]])
    answers['taken'] = [{ id: 't1', room: 'r1' }]
    answers['rooms'] = [{ id: 'r1' }]
    asked.length = 0
    await act(async () => refresh())
    await waitFor(() => expect(out()).toBe('1|false|false'))
    expect(asked).toEqual([['taken', null], ['rooms', ['r1']]])
  })

  it('a field of the first row reaches an `eq`', async () => {
    const asked = draw([records('quote'), records('customer', where('id', 'eq', '{{first(quote).customer}}'))], { quote: [{ id: 'q', customer: 'c7' }], customer: [{ id: 'c7' }] }, '{{customer.0.id}}')
    await waitFor(() => expect(out()).toBe('c7'))
    expect(asked).toEqual([['quote', null], ['customer', 'c7']])
  })

  it.each([
    ['in, no rows', where('room', 'in', "{{pluck(taken, 'room')}}"), []],
    ['in, rows without the field', where('room', 'in', "{{pluck(taken, 'room')}}"), [{ id: 't1' }]],
    ['in, a missing list', where('room', 'in', '{{first(taken).rooms}}'), [{ id: 't1' }]],
    ['eq on any field, no rows', where('owner', 'eq', '{{first(taken).owner}}'), []],
    ['another operator', where('day', 'gte', '{{first(taken).day}}'), [{ id: 't1', day: '' }]],
    ['a number over them', { aggregate: { fn: 'count', filter: { field: 'owner', operator: 'eq', value: '{{first(taken).owner}}' } } }, []],
  ])('a value that comes to nothing asks for nothing (%s)', async (_name, read, rows) => {
    const asked = draw([records('taken'), records('rooms', read)], { taken: rows, rooms: [{ id: 'all' }] }, '{{__idle.rooms}}|{{rooms.length}}')
    await waitFor(() => expect(out()).toMatch(/^true\|/))
    expect(asked).toEqual([['taken', null]])
  })

  it('sources that read each other are idle and named, once; the rest of the page is served', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const asked = draw(
      [records('a', where('x', 'in', "{{pluck(b, 'id')}}")), records('b', where('y', 'eq', '{{first(a).id}}')), records('other')],
      { other: [{ id: 'o' }] },
      '{{__idle.a}}|{{__idle.b}}|{{other.length}}'
    )
    await waitFor(() => expect(out()).toBe('true|true|1'))
    expect(asked).toEqual([['other', null]])
    expect(warn.mock.calls.filter((c) => /in a circle \(a → b → a\)/.test(String(c[0])))).toHaveLength(1)
  })

  it('a helper called like a source, and a member of that name, are not reads of it', async () => {
    const asked = draw([{ id: 'first', kind: 'static', staticData: [] }, records('rooms', where('x', 'eq', '{{first(state.list) || state.first || 1}}'))], { rooms: [{ id: 'r' }] }, '{{rooms.length}}')
    await waitFor(() => expect(out()).toBe('1'))
    expect(asked).toEqual([['rooms', 1]])
  })
})
