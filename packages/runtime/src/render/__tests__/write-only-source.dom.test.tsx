// @vitest-environment jsdom
/**
 * A source a form only WRITES to is never fetched.
 *
 * An intake-only model (anonymous visitors may create, never list) was asked
 * for its rows on mount and again after every submit (the bridge's
 * refreshAll): `GET /_host/records/<model>` → 403 `RECORDS_NOT_PUBLIC` on every
 * visit, `__errors.records` set, while no block read the source at all.
 */

import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { writeOnlySourceIds } from '../write-only-sources.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT

const FormBlock = () => {
  const { emit } = useSurfaceEvents()
  const sid = useSurfaceId()
  return (
    <button
      data-testid="save"
      onClick={() =>
        emit({
          type: SURFACE_EVENTS.FORM_SUBMIT,
          surfaceId: sid,
          blockId: 'rsvp',
          payload: { values: { name: 'Ada' }, formId: 'rsvp', timestamp: 0 },
        } as never)
      }
    >
      Send
    </button>
  )
}
const TextBlock = ({ props }: { props: Record<string, unknown> }) => (
  <p data-testid={String(props.testId ?? 'msg')}>{String(props.content ?? '')}</p>
)
const components: Partial<BlockComponentRegistry> = { form: FormBlock as never, text: TextBlock as never }

function surface(source: Record<string, unknown>, extraBlocks: unknown[] = []) {
  return {
    id: 'rsvp-page',
    blocks: [
      { id: 'rsvp', type: 'form', layout: L, props: {} },
      { id: 'msg', type: 'text', layout: L, props: { content: '{{state.done}}' } },
      ...extraBlocks,
    ],
    capabilities: [
      { capability: 'platform/persistence', required: true, config: { dataSources: [source], initialState: { done: false } } },
      {
        capability: 'platform/entities',
        required: true,
        config: { formBindings: [{ formId: 'rsvp', sourceId: 'records', statusKeys: { success: 'done' } }] },
      },
    ],
  } as never
}

afterEach(() => cleanup())

describe('write-only form target (entity facade)', () => {
  it('never lists the source — not on mount, not after a submit', async () => {
    const resolveBinding = vi.fn(async () => ({ items: [], total: 0 }))
    const create = vi.fn(async () => ({ success: true, data: { id: 'n1' }, id: 'n1' }))
    const entityFacade = { store: { create }, resolveBinding } as never
    render(
      <DataBoundSurfaceRenderer
        surface={surface({ id: 'records', kind: 'entity', entityType: 'Rsvp' })}
        components={components as never}
        entityFacade={entityFacade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('save'))
    await waitFor(() => expect(create).toHaveBeenCalledWith('Rsvp', { name: 'Ada' }))
    await waitFor(() => expect(screen.getByTestId('msg').textContent).toBe('true'))
    expect(resolveBinding).not.toHaveBeenCalled()
  })

  it('still lists the source when a block reads it', async () => {
    const resolveBinding = vi.fn(async () => ({ items: [], total: 0 }))
    const entityFacade = { store: { create: vi.fn() }, resolveBinding } as never
    render(
      <DataBoundSurfaceRenderer
        surface={surface({ id: 'records', kind: 'entity', entityType: 'Rsvp' }, [
          { id: 'n', type: 'text', layout: L, props: { testId: 'n', content: '{{records.length}}' } },
        ])}
        components={components as never}
        entityFacade={entityFacade}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(resolveBinding).toHaveBeenCalled())
  })
})

describe('write-only form target (rest)', () => {
  const originalFetch = globalThis.fetch
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 201,
      statusText: 'Created',
      json: async () => ({ data: { id: 'n1' } }),
    }))
    globalThis.fetch = fetchMock as never
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('sends only the POST — no list GET on mount or after the submit', async () => {
    const endpoint = 'https://api.test/_host/records/Rsvp'
    render(
      <DataBoundSurfaceRenderer
        surface={surface({ id: 'records', kind: 'rest', entityType: 'Rsvp', endpoint, method: 'GET', returns: 'data' })}
        components={components as never}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('save'))
    await waitFor(() => expect(screen.getByTestId('msg').textContent).toBe('true'))
    const methods = fetchMock.mock.calls.map(([, init]) => (init as RequestInit | undefined)?.method ?? 'GET')
    expect(methods).toEqual(['POST'])
    expect(fetchMock.mock.calls[0]?.[0]).toBe(endpoint)
  })
})

describe('writeOnlySourceIds', () => {
  const caps = (bindings: unknown[]) => [{ capability: 'platform/entities', config: { formBindings: bindings } }]
  const sources = [{ id: 'records' }, { id: 'other' }]

  it('names a POST target nothing references', () => {
    expect([
      ...writeOnlySourceIds({ blocks: [], dataSources: sources, capabilities: caps([{ sourceId: 'records' }]) }),
    ]).toEqual(['records'])
  })

  it('keeps a PATCH/PUT target fetched — the write needs the loaded record', () => {
    const ids = writeOnlySourceIds({
      blocks: [],
      dataSources: sources,
      capabilities: caps([{ sourceId: 'records', method: 'PATCH' }]),
    })
    expect(ids.size).toBe(0)
  })

  it('counts every kind of reference as a read', () => {
    const refs: unknown[][] = [
      [{ id: 'b', type: 'text', props: { content: '{{__errors.records}}' } }],
      [{ id: 'b', type: 'table', props: { source: 'records' } }],
      [{ id: 'b', type: 'button', props: { action: { type: 'refresh', sourceId: 'records' } } }],
    ]
    for (const blocks of refs) {
      const ids = writeOnlySourceIds({ blocks, dataSources: sources, capabilities: caps([{ sourceId: 'records' }]) })
      expect(ids.size).toBe(0)
    }
    const viaBehavior = writeOnlySourceIds({
      blocks: [],
      dataSources: sources,
      capabilities: caps([{ sourceId: 'records' }]),
      behaviors: [{ id: 'x', then: [{ type: 'refresh', sourceId: 'records' }] }],
    })
    expect(viaBehavior.size).toBe(0)
  })

  it('#15: a nav link or a word equal to the id is not a read — only an expression or the id itself is', () => {
    // headphone-shop checkout: the shell's nav links to `/orders`, the
    // checkout form only creates an Order; the page asked GET /records/Order
    // on load and logged the 401 of a create-only model.
    const blocks = [
      { id: 'nav', type: 'navbar', props: { links: [{ label: 'Orders', href: '/orders' }], activeHref: '/orders' } },
      { id: 't', type: 'text', props: { content: 'Your orders arrive in two days.' } },
    ]
    const dataSources = [{ id: 'orders' }, { id: 'other', endpoint: '/api/orders/summary' }]
    expect([
      ...writeOnlySourceIds({ blocks, dataSources, capabilities: caps([{ sourceId: 'orders' }]) }),
    ]).toEqual(['orders'])
    // …while an expression naming it still reads it.
    const read = [...blocks, { id: 'n', type: 'text', props: { content: 'You have {{length(orders)}} orders' } }]
    expect(writeOnlySourceIds({ blocks: read, dataSources, capabilities: caps([{ sourceId: 'orders' }]) }).size).toBe(0)
  })

  it('a write action names its source to write it, not to read it', () => {
    const blocks = [
      { id: 'like', type: 'button', props: { action: { type: 'write', sourceId: 'records', op: 'create', values: { x: 1 } } } },
    ]
    expect([
      ...writeOnlySourceIds({ blocks, dataSources: sources, capabilities: caps([{ sourceId: 'records' }]) }),
    ]).toEqual(['records'])
  })

  it('does not treat a longer identifier as a reference', () => {
    const blocks = [{ id: 'b', type: 'text', props: { content: '{{recordsTotal}}' } }]
    expect([
      ...writeOnlySourceIds({ blocks, dataSources: sources, capabilities: caps([{ sourceId: 'records' }]) }),
    ]).toEqual(['records'])
  })

  it('ignores a target that is not a declared source', () => {
    const ids = writeOnlySourceIds({ blocks: [], dataSources: sources, capabilities: caps([{ sourceId: 'missing' }]) })
    expect(ids.size).toBe(0)
  })

  describe('4.5: a source only a write action names', () => {
    const none = { blocks: [], dataSources: sources } as const
    const like = (extra: Record<string, unknown> = {}) => ({
      id: 'like',
      type: 'button',
      props: { action: { type: 'write', sourceId: 'records', op: 'create', values: { x: 1 }, ...extra } },
    })

    it('is write-only with no form binding at all', () => {
      expect([...writeOnlySourceIds({ ...none, blocks: [like()] })]).toEqual(['records'])
    })

    it('is write-only when the write is in a behavior or in an onSuccess', () => {
      const action = { type: 'write', sourceId: 'records', op: 'create' }
      expect([...writeOnlySourceIds({ ...none, blocks: [], behaviors: [{ id: 'b', event: 'block:click', actions: [action] }] })]).toEqual(['records'])
      expect([...writeOnlySourceIds({ ...none, blocks: [like({ onSuccess: [{ type: 'refresh', sourceId: 'other' }] })] })]).toEqual(['records'])
    })

    it('is read when anything else reads it', () => {
      const read = { id: 'n', type: 'text', props: { content: '{{length(records)}}' } }
      expect(writeOnlySourceIds({ ...none, blocks: [like(), read] }).size).toBe(0)
    })

    it('stays fetched when a form also PATCHes it', () => {
      const ids = writeOnlySourceIds({ ...none, blocks: [like()], capabilities: caps([{ sourceId: 'records', method: 'PATCH' }]) })
      expect(ids.size).toBe(0)
    })

    it('a name that is only a member of something else is not a read', () => {
      const t = (content: string) => ({ id: 't', type: 'text', props: { content } })
      expect([...writeOnlySourceIds({ ...none, blocks: [like(), t('{{app.records}}')] })]).toEqual(['records'])
      expect([...writeOnlySourceIds({ ...none, blocks: [like(), t('{{ items[0].records }}')] })]).toEqual(['records'])
      expect([...writeOnlySourceIds({ ...none, blocks: [like(), t('{{app?.records}}')] })]).toEqual(['records'])
      // The page's own maps are keyed by source: those read it.
      expect(writeOnlySourceIds({ ...none, blocks: [like(), t('{{__errors.records}}')] }).size).toBe(0)
      expect(writeOnlySourceIds({ ...none, blocks: [like(), t('{{ records }}')] }).size).toBe(0)
      expect(writeOnlySourceIds({ ...none, blocks: [like(), t('{{ x ? records : 0 }}')] }).size).toBe(0)
    })
  })
})


const ClickBlock = ({ block }: { block: { id: string } }) => {
  const { emit } = useSurfaceEvents()
  const sid = useSurfaceId()
  return (
    <button data-testid={block.id} onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId: sid, blockId: block.id } as never)}>
      Go
    </button>
  )
}

describe('write-only source written by an action only (rest)', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('is not fetched at load, nor after the write', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 201, statusText: 'Created', json: async () => ({ data: { id: 'n1' } }) }))
    globalThis.fetch = fetchMock as never
    render(
      <DataBoundSurfaceRenderer
        surface={
          {
            id: 'p',
            blocks: [{ id: 'save', type: 'btn', layout: { x: 0, y: 0, w: 12, h: 1 }, props: { action: { type: 'write', sourceId: 'open', op: 'create', values: { page: 'p' } } } }],
            capabilities: [
              {
                capability: 'platform/persistence',
                config: { dataSources: [{ id: 'open', kind: 'rest', endpoint: 'https://api.test/session/open', method: 'POST', returns: 'data' }] },
              },
            ],
          } as never
        }
        components={{ btn: ClickBlock as never }}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('save'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    const methods = fetchMock.mock.calls.map(([, init]) => (init as RequestInit | undefined)?.method ?? 'GET')
    expect(methods).toEqual(['POST'])
  })
})
