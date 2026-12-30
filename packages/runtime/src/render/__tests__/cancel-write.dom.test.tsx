// @vitest-environment jsdom
/**
 * `cancelWrite`: a write whose files are still being sent stops, and is told as neither a success nor a failure.
 * The write goes through a connector's engine, which is handed the progress and the signal.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import { WRITE_CANCELLED, type UploadOptions } from '../../connectors/upload-options.js'

const L = DEFAULT_BLOCK_LAYOUT
const statusKeys = { loading: 'busy', progress: 'sent', success: 'done', error: 'failed', reason: 'why' }
const film = new File(['abc'], 'a.mp4', { type: 'video/mp4' })
const Page = ({ props }: { props: { text?: string } }) => {
  const { emit } = useSurfaceEvents()
  const sid = useSurfaceId()
  const fire = (action: unknown) => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId: sid, blockId: 'b', payload: { action } } as never)
  return (
    <div>
      <button data-testid="send" onClick={() => fire({ type: 'write', sourceId: 'films', op: 'create', values: { $files: [film] }, statusKeys, onError: [{ type: 'setState', key: 'errorRan', value: 'yes' }] })} />
      <button data-testid="stop" onClick={() => fire({ type: 'cancelWrite', sourceId: 'films' })} />
      <output data-testid="state">{props.text}</output>
    </div>
  )
}
const surface = {
  id: 'p',
  blocks: [{ id: 'b', type: 'form', layout: L, props: { text: '{{state.busy}}|{{state.sent}}|{{state.done}}|{{state.failed}}|{{state.why}}|{{state.errorRan}}' } }],
  capabilities: [{ capability: 'platform/persistence', required: true, config: { dataSources: [{ id: 'films', kind: 'entity', entityType: 'Films', connector: 'store' }], initialState: { errorRan: 'no' } } }],
} as never

function open(create: (type: string, data: unknown, sending: UploadOptions) => Promise<unknown>) {
  const engine = { query: vi.fn(async () => ({ success: true, result: { items: [], total: 0, offset: 0, limit: 0, hasMore: false } })), create }
  const engines = { resolve: async () => engine, getStatus: () => ({ state: 'ready' }), has: () => true, subscribe: () => () => {} }
  render(<DataBoundSurfaceRenderer surface={surface} components={{ form: Page } as never} connections={{ engines } as never} interactionMode="live" />)
}
const state = () => screen.getByTestId('state').textContent

afterEach(() => cleanup())

describe('cancelWrite', () => {
  it('stops the upload: progress was shown, the state is as before it, and nothing is reported as failed', async () => {
    const failed = vi.fn()
    window.addEventListener('pw-write-failed', failed)
    open((_t, _d, sending) => new Promise((resolve) => {
      sending.onProgress?.(0.42)
      sending.signal?.addEventListener('abort', () => resolve({ success: false, error: WRITE_CANCELLED }))
    }))
    fireEvent.click(await screen.findByTestId('send'))
    await waitFor(() => expect(state()).toBe('true|42|false|false||no'))
    fireEvent.click(screen.getByTestId('stop'))
    await waitFor(() => expect(state()).toBe('false|0|false|false|cancelled|no'))
    expect(failed).not.toHaveBeenCalled()
    window.removeEventListener('pw-write-failed', failed)
  })

  it('does nothing to a write that has already ended, nor to the next one', async () => {
    const create = vi.fn(async (_t: string, _d: unknown, sending: UploadOptions) => ({ success: true, data: { id: String(sending.signal?.aborted) } }))
    open(create)
    fireEvent.click(await screen.findByTestId('send'))
    await waitFor(() => expect(state()).toContain('false|'))
    await waitFor(() => expect(state()).toMatch(/^false\|0\|true/))
    fireEvent.click(screen.getByTestId('stop'))
    fireEvent.click(screen.getByTestId('send'))
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2))
    expect(create.mock.calls[1]![2].signal?.aborted).toBe(false)
  })
})
