// @vitest-environment jsdom
/**
 * A POLL THAT FAILS KEEPS THE ROWS ON SCREEN. A source with
 * `refreshInterval` asks again on its own; when one of those asks fails, the
 * list it showed stays (a chat's messages used to vanish until the next good
 * answer) and the failure is bound as usual (`__errors`, `__errorCodes`). The
 * next good answer replaces the rows and clears the error. Any other failure
 * still binds no rows (real-failure-binds-no-rows).
 *
 * @module @pwfabric/runtime/render/__tests__/poll-keeps-rows.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type P = { block: Block; props: Record<string, unknown> }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const components: Partial<BlockComponentRegistry> = { text: Text as never }

const probe: Block = {
  id: 'probe',
  type: 'text',
  layout: L,
  props: { text: 'n={{length(messages)}}|first={{messages[0].body}}|err={{__errors.messages}}|code={{__errorCodes.messages}}' },
} as Block

describe('a polled source whose refresh fails', () => {
  it('keeps its last rows, reports the failure, and recovers on the next good answer', async () => {
    let reply: { status: number; body: unknown } = { status: 200, body: { data: [{ body: 'hello' }, { body: 'hi' }] } }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: reply.status < 300, status: reply.status, statusText: '', json: async () => reply.body })) as never
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <DataBoundSurfaceRenderer
        surface={
          {
            id: 'chat',
            blocks: [probe],
            capabilities: [
              {
                capability: 'platform/persistence',
                config: {
                  dataSources: [{ id: 'messages', kind: 'rest', endpoint: 'http://h/api/messages', returns: 'data', refreshInterval: 40 }],
                },
              },
            ],
          } as never
        }
        components={components}
        interactionMode="live"
      />
    )
    const text = (): string => screen.getByTestId('probe').textContent ?? ''
    await waitFor(() => expect(text()).toBe('n=2|first=hello|err=|code='))

    reply = { status: 503, body: {} }
    await waitFor(() => expect(text()).toContain('code=503'))
    expect(text()).toBe('n=2|first=hello|err=server|code=503')

    // A second failed poll in a row still keeps them.
    const calls = (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length
    await waitFor(() => expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(calls + 1))
    expect(text()).toBe('n=2|first=hello|err=server|code=503')

    reply = { status: 200, body: { data: [{ body: 'new' }] } }
    await waitFor(() => expect(text()).toBe('n=1|first=new|err=|code='))
  })
})
