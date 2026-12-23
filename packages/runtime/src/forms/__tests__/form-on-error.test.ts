/**
 * A form binding's `onError`: page actions run in order once the form's
 * write has FAILED, after its status keys — the mirror of `onSuccess`. Never
 * after a success; no `write` or `auth:*` among them. A function in its place
 * (a host's own callback) is still called with the error.
 *
 * @module @pwfabric/runtime/forms/__tests__/form-on-error
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SurfaceEventBus } from '@pwfabric/contracts'
import { attachFormEntityBridge } from '../form-entity-bridge.js'
import { createSurfaceEventBus } from '../../render/surface-event-bus.js'

let bus: SurfaceEventBus
let seen: unknown[]

beforeEach(() => {
  bus = createSurfaceEventBus()
  seen = []
  bus.on('capability:form-status', (e) => void seen.push((e.payload as { action: unknown }).action))
})

const submit = (): void =>
  bus.emit({ type: 'form:submit', surfaceId: 's', blockId: 'f', payload: { values: { name: 'x' } }, timestamp: Date.now() } as never)

const failing = { write: async () => ({ success: false as const, error: { type: 'unauthorized', message: 'no' } }) }
const landing = { write: async () => ({ success: true as const, id: 'r1', data: { id: 'r1' } }) }

describe('a form binding onError', () => {
  it('runs its actions after a failed write, after the status keys', async () => {
    attachFormEntityBridge(bus, failing as never, {
      formId: 'f',
      sourceId: 'records',
      statusKeys: { error: 'failed', reason: 'why' },
      onSuccess: [{ type: 'setState', key: 'saved', value: true }],
      onError: [
        { type: 'setState', key: 'step', value: 'retry' },
        { type: 'write', sourceId: 'log', op: 'create' },
        { type: 'auth:signIn' },
        { type: 'showBlock', blockId: 'help' },
      ],
    })
    submit()
    await vi.waitFor(() => expect(seen).toContainEqual({ type: 'showBlock', blockId: 'help' }))
    const failedAt = seen.findIndex((a) => (a as { key?: string }).key === 'failed' && (a as { value?: unknown }).value === true)
    const stepAt = seen.findIndex((a) => (a as { key?: string }).key === 'step')
    expect(failedAt).toBeGreaterThanOrEqual(0)
    expect(stepAt).toBeGreaterThan(failedAt)
    expect(seen).toContainEqual({ type: 'setState', key: 'why', value: 'forbidden' })
    expect(seen).not.toContainEqual({ type: 'setState', key: 'saved', value: true })
    expect(seen.some((a) => ['write', 'auth:signIn'].includes((a as { type: string }).type))).toBe(false)
  })

  it('resolves each action like onSuccess, without a result', async () => {
    const resolveAction = vi.fn(<A extends { readonly type: string }>(action: A): A => ({ ...action, value: 'resolved' }) as A)
    attachFormEntityBridge(
      bus,
      failing as never,
      { formId: 'f', sourceId: 'records', onError: [{ type: 'setState', key: 'step', value: '{{state.x}}' }] },
      undefined,
      undefined,
      resolveAction
    )
    submit()
    await vi.waitFor(() => expect(seen).toContainEqual({ type: 'setState', key: 'step', value: 'resolved' }))
  })

  it('reads its statusKeys as just set (a 409: reason "conflict"), not the values before (5.3)', async () => {
    const conflict = { write: async () => ({ success: false as const, error: { type: 'conflict', message: 'taken', code: 'conflict' } }) }
    const pageState: Record<string, unknown> = { reason: '' }
    const resolveAction = <A extends { readonly type: string }>(action: A, _r?: unknown, written?: Record<string, unknown>): A => {
      const state = { ...pageState, ...(written ?? {}) }
      return { ...action, value: state['reason'] === 'conflict' ? 'A' : `B-${String(state['reason'])}` } as A
    }
    attachFormEntityBridge(bus, conflict as never, { formId: 'f', sourceId: 'records', statusKeys: { reason: 'reason' }, onError: [{ type: 'setState', key: 'plain', value: '…' }] }, undefined, undefined, resolveAction)
    submit()
    await vi.waitFor(() => expect(seen).toContainEqual({ type: 'setState', key: 'plain', value: 'A' }))
  })

  it('onSuccess reads the success key as set (guard of the same rule)', async () => {
    const got: unknown[] = []
    const resolveAction = <A extends { readonly type: string }>(action: A, _r?: unknown, written?: Record<string, unknown>): A => {
      got.push(written)
      return action
    }
    attachFormEntityBridge(bus, landing as never, { formId: 'f', sourceId: 'records', statusKeys: { success: 'saved', loading: 'busy' }, onSuccess: [{ type: 'setState', key: 'x', value: 1 }] }, undefined, undefined, resolveAction)
    submit()
    await vi.waitFor(() => expect(got).toHaveLength(1))
    expect(got[0]).toMatchObject({ saved: true, busy: false })
  })

  it('does not run after a write that lands', async () => {
    attachFormEntityBridge(bus, landing as never, {
      formId: 'f',
      sourceId: 'records',
      onSuccess: [{ type: 'setState', key: 'saved', value: true }],
      onError: [{ type: 'setState', key: 'step', value: 'retry' }],
    })
    submit()
    await vi.waitFor(() => expect(seen).toContainEqual({ type: 'setState', key: 'saved', value: true }))
    expect(seen).not.toContainEqual({ type: 'setState', key: 'step', value: 'retry' })
  })

  it('a function in its place is still called with the error', async () => {
    const onError = vi.fn()
    attachFormEntityBridge(bus, failing as never, { formId: 'f', sourceId: 'records', onError })
    submit()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith({ type: 'unauthorized', message: 'no' }))
  })
})
