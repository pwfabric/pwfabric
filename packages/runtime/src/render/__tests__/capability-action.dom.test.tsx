// @vitest-environment jsdom
/**
 * The `capability` action (5.0): a behavior runs an action of a capability
 * module; its result reaches `resultKey` and `onSuccess`, a failure reaches
 * `errorKey`, and an inert page runs nothing.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'
import { clearCapabilities, registerCapability } from '../../capability-modules.js'

const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Btn = ({ block }: P) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return <button type="button" data-testid={block.id} onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id } as never)}>{block.id}</button>
}
const components = { button: Btn, text: Text } as unknown as BlockComponentRegistry

const page = (actions: unknown[]) =>
  ({
    id: 'p',
    blocks: [
      { id: 'go', type: 'button', layout: L, props: {} },
      { id: 'out', type: 'text', layout: L, props: { text: 'code={{state.code}} saved={{state.saved}} err={{state.err}}' } },
    ],
    capabilities: [{ capability: 'platform/persistence', config: { initialState: { iban: 'TR33 0006' }, behaviors: [{ id: 'b', event: 'block:click', targetBlockId: 'go', actions }] } }],
  }) as never

afterEach(() => {
  cleanup()
  clearCapabilities()
})

const click = async (id: string) => act(async () => { screen.getByTestId(id).click() })

describe('the capability action', () => {
  it('runs with its input resolved, writes resultKey and runs onSuccess with result', async () => {
    const run = vi.fn(async (input: Readonly<Record<string, unknown>>) => ({ code: `QR:${String(input['text'])}` }))
    registerCapability('qr', { actions: { make: run } })
    render(<DataBoundSurfaceRenderer surface={page([{ type: 'capability', capability: 'qr', action: 'make', input: { text: '{{state.iban}}' }, resultKey: 'last', onSuccess: [{ type: 'setState', key: 'code', value: '{{result.code}}' }, { type: 'setState', key: 'saved', value: true }] }])} components={components} />)
    await click('go')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('code=QR:TR33 0006 saved=true err='))
    expect(run).toHaveBeenCalledWith({ text: 'TR33 0006' }, expect.objectContaining({ interactive: true }))
  })

  it('says why it failed in errorKey, and runs no onSuccess', async () => {
    registerCapability('qr', { actions: { make: async () => { throw new Error('too long') } } })
    render(<DataBoundSurfaceRenderer surface={page([{ type: 'capability', capability: 'qr', action: 'make', errorKey: 'err', onSuccess: [{ type: 'setState', key: 'saved', value: true }] }])} components={components} />)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await click('go')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('code= saved= err=too long'))
    warn.mockRestore()
  })

  it('names a missing capability or action', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<DataBoundSurfaceRenderer surface={page([{ type: 'capability', capability: 'nope', action: 'x', errorKey: 'err' }])} components={components} />)
    await click('go')
    await waitFor(() => expect(screen.getByTestId('out').textContent).toContain('no capability "nope" is on this page'))
    warn.mockRestore()
  })

  it('runs nothing on an inert page', async () => {
    const run = vi.fn(async () => ({}))
    registerCapability('qr', { actions: { make: run } })
    render(<DataBoundSurfaceRenderer surface={page([{ type: 'capability', capability: 'qr', action: 'make' }])} components={components} interactionMode="inert" />)
    await click('go')
    expect(run).not.toHaveBeenCalled()
  })
})
