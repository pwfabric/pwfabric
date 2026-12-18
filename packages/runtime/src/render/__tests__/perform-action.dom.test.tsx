// @vitest-environment jsdom
/**
 * 5.0.1 — `ctx.perform`: a mount block runs one surface action on the page
 * and learns how it ended. A write resolves to the record it wrote (with its
 * id) or to its failure reason; no behavior listens; a page drawn inert, or a
 * value that is no surface action, is refused.
 *
 * @module @pwfabric/runtime/render/__tests__/perform-action.dom
 */

import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import type { BlockActionOutcome, BlockMountContext } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { componentFromMount } from '../mount-adapter.js'
import { executeSurfaceAction, type ActionEffects } from '../action-executor.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
let contexts: BlockMountContext[]
const probe = componentFromMount({
  mount: (el: HTMLElement, _props: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => {
    contexts.push(ctx)
    el.textContent = 'probe'
  },
} as never)
const Text = ({ block, props }: { block: Block; props: Record<string, unknown> }) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const components = { probe, text: Text } as unknown as Partial<BlockComponentRegistry>

let rows: Record<string, unknown>[]
let refuse: number | null
let throwOnPost: boolean
beforeEach(() => {
  contexts = []
  rows = [{ id: 'l1', session: 's1' }]
  refuse = null
  throwOnPost = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      if (method === 'POST' && throwOnPost) throw new TypeError('offline')
      if (refuse !== null && method !== 'GET') {
        return { ok: false, status: refuse, statusText: 'Forbidden', json: async () => ({ error: { code: 'FORBIDDEN', message: 'You may not create Like records.', fields: ['session'] } }) }
      }
      if (method === 'POST') {
        const row = { id: `l${rows.length + 1}`, ...body }
        rows.push(row)
        return { ok: true, status: 201, json: async () => ({ data: row }) }
      }
      return { ok: true, status: 200, json: async () => ({ data: rows.map((r) => ({ ...r })) }) }
    }) as never
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const page = (behaviors: unknown[] = []) =>
  ({
    id: 'likes',
    blocks: [
      { id: 'p', type: 'probe', layout: L, props: {} },
      { id: 'n', type: 'text', layout: L, props: { text: 'likes={{length(likes)}} sent={{state.sent}} after={{state.after}}' } },
    ],
    behaviors,
    capabilities: [
      {
        capability: 'platform/persistence',
        config: { dataSources: [{ id: 'likes', kind: 'rest', endpoint: 'http://h/records/Like', returns: 'data' }], initialState: {} },
      },
    ],
  }) as never

const ready = async (mode: 'live' | 'inert' = 'live') => {
  render(<DataBoundSurfaceRenderer surface={page()} components={components} interactionMode={mode} />)
  await waitFor(() => expect(contexts.length).toBeGreaterThan(0))
  if (mode === 'live') await waitFor(() => expect(screen.getByTestId('n').textContent).toContain('likes=1'))
  return contexts.at(-1) as BlockMountContext
}

describe('ctx.perform (5.0.1)', () => {
  it('a write resolves to the record it wrote, after its status keys and onSuccess ran and the sources were fetched again', async () => {
    // As a payload action, it runs as written: nothing in it is resolved against the page (so an input put into it is never read as an expression).
    const ctx = await ready()
    expect(typeof ctx.perform).toBe('function')
    const out = await ctx.perform!({
      type: 'write', sourceId: 'likes', op: 'create', values: { session: '{{state.sent}}' }, statusKeys: { success: 'sent' },
      onSuccess: [{ type: 'setState', key: 'after', value: 'done' }],
    })
    expect(out).toEqual({ ok: true, record: { id: 'l2', session: '{{state.sent}}' } })
    await waitFor(() => expect(screen.getByTestId('n').textContent).toContain('likes=2 sent=true after=done'))
  })

  it('a refused write resolves to its reason code, the refused fields and the server words', async () => {
    refuse = 403
    const ctx = await ready()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await ctx.perform!({ type: 'write', sourceId: 'likes', op: 'create', values: { session: 's2' } })
    expect(out).toMatchObject({ ok: false, reason: 'forbidden' })
    expect((out as Extract<BlockActionOutcome, { ok: false }>).detail).toContain('You may not create Like records.')
    warn.mockRestore()
  })

  it('a write that throws on its way resolves to a failure, never a rejection', async () => {
    throwOnPost = true
    const ctx = await ready()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await ctx.perform!({ type: 'write', sourceId: 'likes', op: 'create', values: { session: 's2' } })
    expect(out.ok).toBe(false)
    warn.mockRestore()
  })

  it('another action resolves once it ran', async () => {
    const ctx = await ready()
    expect(await ctx.perform!({ type: 'setState', key: 'after', value: 'x' })).toEqual({ ok: true })
    await waitFor(() => expect(screen.getByTestId('n').textContent).toContain('after=x'))
  })

  it('refuses what is no surface action, a list, and any action on a page drawn inert', async () => {
    const ctx = await ready()
    for (const v of [null, 'write', { type: 'nope' }, [{ type: 'setState', key: 'a', value: 1 }]]) {
      expect(await ctx.perform!(v), JSON.stringify(v)).toEqual({ ok: false, reason: 'refused' })
    }
    cleanup()
    contexts = []
    const inert = await ready('inert')
    expect(await inert.perform!({ type: 'setState', key: 'after', value: 'x' })).toEqual({ ok: false, reason: 'refused' })
  })
})

describe('executeSurfaceAction returns what the effect returned', () => {
  it('a write, a download and a capability give their promise; the rest undefined', () => {
    const p = Promise.resolve({ ok: true })
    const e = { persistNow: vi.fn(), setStateValue: vi.fn(), runWrite: vi.fn(() => p), runDownload: vi.fn(() => 'd'), runCapability: vi.fn(() => 'c') } as unknown as ActionEffects
    expect(executeSurfaceAction(e, { type: 'write', sourceId: 's', op: 'create' } as never)).toBe(p)
    expect(executeSurfaceAction(e, { type: 'download' } as never)).toBe('d')
    expect(executeSurfaceAction(e, { type: 'capability' } as never)).toBe('c')
    expect(executeSurfaceAction(e, { type: 'setState', key: 'a', value: 1 } as never)).toBeUndefined()
  })
})
