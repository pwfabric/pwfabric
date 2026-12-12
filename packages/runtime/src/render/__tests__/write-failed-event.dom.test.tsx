// @vitest-environment jsdom
/**
 * A write that fails is never silent: the renderer tells the host page (`pw-write-failed`) with a retry,
 * on top of the status keys a form reads. A write that succeeds sends nothing.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const Saver = () => {
  const { emit } = useSurfaceEvents()
  const sid = useSurfaceId()
  return (
    <button
      data-testid="save"
      onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId: sid, blockId: 'saver', payload: { action: { type: 'write', sourceId: 'records', op: 'create', values: { Title: 'x' } } } } as never)}
    >
      Save
    </button>
  )
}
const components: Partial<BlockComponentRegistry> = { form: Saver as never }
const surface = {
  id: 'p',
  blocks: [{ id: 'saver', type: 'form', layout: L, props: {} }],
  capabilities: [{ capability: 'platform/persistence', required: true, config: { dataSources: [{ id: 'records', kind: 'entity', entityType: 'Rsvp' }], initialState: {} } }],
} as never

afterEach(() => cleanup())

describe('write failure event', () => {
  it('a refused write dispatches pw-write-failed once, and retry runs the write again', async () => {
    const create = vi.fn(async () => ({ success: false, error: { code: 'FORBIDDEN', message: 'accessDenied' } }))
    const entityFacade = { store: { create }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) } as never
    const seen: Array<{ sourceId: string; op: string; retry: () => void }> = []
    const on = (e: Event): void => void seen.push((e as CustomEvent).detail)
    window.addEventListener('pw-write-failed', on)
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} entityFacade={entityFacade} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('save'))
    await waitFor(() => expect(seen).toHaveLength(1))
    expect(seen[0]).toMatchObject({ sourceId: 'records', op: 'create' })
    seen[0]!.retry()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2))
    window.removeEventListener('pw-write-failed', on)
  })
  it('a write that lands sends nothing', async () => {
    const create = vi.fn(async () => ({ success: true, data: { id: '1' }, id: '1' }))
    const entityFacade = { store: { create }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) } as never
    const on = vi.fn()
    window.addEventListener('pw-write-failed', on)
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} entityFacade={entityFacade} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('save'))
    await waitFor(() => expect(create).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(on).not.toHaveBeenCalled()
    window.removeEventListener('pw-write-failed', on)
  })
})
