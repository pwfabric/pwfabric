// @vitest-environment jsdom
/**
 * AN ACTION LIST WAITS FOR ITS WRITES. A list of actions (a block event's
 * `payload.action`, a block's `action` prop, a behavior's `actions`) runs in
 * order; a `write` in it is awaited, and the list stops at the first write
 * that fails. The second write used to start before the first had answered,
 * and ran even when the first was refused.
 *
 * A `write` also takes `onError`: page actions run once it has failed, never
 * after a success — the mirror of `onSuccess`.
 *
 * @module @pwfabric/runtime/render/__tests__/action-list-awaits-writes.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
/** Emits a click; its `payloadAction` prop (if any) travels as `payload.action`. */
const Emitter = ({ block, props }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button
      type="button"
      data-testid={block.id}
      onClick={() =>
        emit({
          type: SURFACE_EVENTS.BLOCK_CLICK,
          surfaceId,
          blockId: block.id,
          ...(props.payloadAction !== undefined ? { payload: { action: props.payloadAction } } : {}),
        } as never)
      }
    >
      {block.id}
    </button>
  )
}
const components: Partial<BlockComponentRegistry> = { text: Text as never, emitter: Emitter as never }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Create = (entityType: string, values: Record<string, unknown>) => Promise<unknown>

/** An entity facade whose `create` the test drives; every list read is empty. */
function facadeWith(create: Create) {
  const spy = vi.fn(create)
  return { spy, facade: { store: { create: spy }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) } as never }
}

const ok = (id: string) => ({ success: true, data: { id }, id })
const refused = { success: false, error: { code: 'FORBIDDEN', message: 'no' } }

const write = (sourceId: string, extra: Record<string, unknown> = {}) => ({ type: 'write', sourceId, op: 'create', values: { t: sourceId }, ...extra })

function page(opts: { emitter: Record<string, unknown>; behaviors?: unknown[] }): never {
  return {
    id: 'p',
    blocks: [{ id: 'e', type: 'emitter', layout: L, props: opts.emitter } as Block, { id: 'out', type: 'text', layout: L, props: { text: 'a={{state.a}} b={{state.b}}' } } as Block],
    capabilities: [
      {
        capability: 'platform/persistence',
        config: {
          initialState: { a: 0, b: 0 },
          dataSources: [
            { id: 'first', kind: 'entity', entityType: 'First' },
            { id: 'second', kind: 'entity', entityType: 'Second' },
          ],
          ...(opts.behaviors ? { behaviors: opts.behaviors } : {}),
        },
      },
    ],
  } as never
}

const out = (): string => screen.getByTestId('out').textContent ?? ''
const flush = () => new Promise((r) => setTimeout(r, 30))

describe('a payload action list', () => {
  it('starts the second write only after the first has answered', async () => {
    const order: string[] = []
    let release!: () => void
    const { facade } = facadeWith(async (type) => {
      order.push(`${type}:start`)
      if (type === 'First') await new Promise<void>((r) => (release = r))
      order.push(`${type}:end`)
      return ok(type)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<DataBoundSurfaceRenderer surface={page({ emitter: { payloadAction: [write('first'), write('second')] } })} components={components} entityFacade={facade} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(order).toEqual(['First:start']))
    await flush()
    expect(order).toEqual(['First:start'])
    release()
    await waitFor(() => expect(order).toEqual(['First:start', 'First:end', 'Second:start', 'Second:end']))
  })

  it('stops at the first write that fails', async () => {
    const { spy, facade } = facadeWith(async (type) => (type === 'First' ? refused : ok(type)))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({ emitter: { payloadAction: [{ type: 'setState', key: 'a', value: 1 }, write('first'), { type: 'setState', key: 'b', value: 2 }, write('second')] } })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(out()).toBe('a=1 b=0'))
    await flush()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(out()).toBe('a=1 b=0')
  })

  it('runs on after a write that succeeds', async () => {
    const { spy, facade } = facadeWith(async (type) => ok(type))
    render(
      <DataBoundSurfaceRenderer
        surface={page({ emitter: { payloadAction: [write('first'), { type: 'setState', key: 'b', value: 2 }, write('second')] } })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(out()).toBe('a=0 b=2'))
  })
})

describe("a block's own action list", () => {
  it('stops at the first write that fails', async () => {
    const { spy, facade } = facadeWith(async (type) => (type === 'First' ? refused : ok(type)))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({ emitter: { action: [write('first'), { type: 'setState', key: 'b', value: 2 }, write('second')] } })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    await flush()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(out()).toBe('a=0 b=0')
  })
})

describe("a behavior's actions", () => {
  it('stop at the first write that fails', async () => {
    const { spy, facade } = facadeWith(async (type) => (type === 'First' ? refused : ok(type)))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({
          emitter: {},
          behaviors: [{ id: 'b', event: 'block:click', targetBlockId: 'e', actions: [write('first'), { type: 'setState', key: 'b', value: 2 }, write('second')] }],
        })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    await flush()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(out()).toBe('a=0 b=0')
  })
})

describe("a write's onError", () => {
  it('runs after a failed write, after its status keys are set', async () => {
    const { facade } = facadeWith(async () => refused)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({
          emitter: {
            payloadAction: write('first', {
              statusKeys: { error: 'failed' },
              onSuccess: [{ type: 'setState', key: 'a', value: 'saved' }],
              onError: [{ type: 'setState', key: 'b', value: 'not saved' }],
            }),
          },
        })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(out()).toBe('a=0 b=not saved'))
  })

  it('reads its statusKeys as just set, not as they were at the click (5.3)', async () => {
    const { facade } = facadeWith(async () => refused)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({
          emitter: {
            payloadAction: write('first', {
              statusKeys: { reason: 'a' },
              onError: [{ type: 'setState', key: 'b', value: "{{state.a == 'error' ? 'A' : concat('B-', state.a)}}" }],
            }),
          },
        })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(out()).toBe('a=error b=A'))
  })

  it('onSuccess reads its success key as set (5.3)', async () => {
    const { facade } = facadeWith(async (type) => ok(type))
    render(
      <DataBoundSurfaceRenderer
        surface={page({
          emitter: {
            payloadAction: write('first', {
              statusKeys: { success: 'a' },
              onSuccess: [{ type: 'setState', key: 'b', value: "{{state.a ? 'yes' : 'no'}}" }],
            }),
          },
        })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(out()).toBe('a=true b=yes'))
  })

  it('does not run after a write that succeeds', async () => {
    const { facade } = facadeWith(async (type) => ok(type))
    render(
      <DataBoundSurfaceRenderer
        surface={page({
          emitter: {
            payloadAction: write('first', {
              onSuccess: [{ type: 'setState', key: 'a', value: 'saved' }],
              onError: [{ type: 'setState', key: 'b', value: 'not saved' }],
            }),
          },
        })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(out()).toBe('a=saved b=0'))
    await flush()
    expect(out()).toBe('a=saved b=0')
  })

  it('never runs a write or an auth action', async () => {
    const { spy, facade } = facadeWith(async () => refused)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={page({ emitter: { payloadAction: write('first', { onError: [write('second'), { type: 'setState', key: 'b', value: 1 }] }) } })}
        components={components}
        entityFacade={facade}
        interactionMode="live"
      />
    )
    fireEvent.click(await screen.findByTestId('e'))
    await waitFor(() => expect(out()).toBe('a=0 b=1'))
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
