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

describe('a polled source keeps rows only through a failure that may pass, and only for the same person', () => {
  // Kept on any failure, a poll left on screen what the visitor may no
  // longer see: access revoked (401, 403), the record gone (404, 410), or
  // another person signed in. Only the network, a timeout, 408, 429 and a
  // 5xx keep them now.
  const surface = {
    id: 'chat',
    blocks: [probe],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'messages', kind: 'rest', endpoint: 'http://h/api/messages', returns: 'data', refreshInterval: 40 }] } }],
  } as never
  const signedIn = (id: string) => ({ state: { signedIn: true, user: { id, name: id }, methods: [], registration: 'open', error: null } }) as never
  const start = async (identity?: unknown) => {
    const box: { reply: { status: number; body: unknown } | 'network' } = { reply: { status: 200, body: { data: [{ body: 'hello' }] } } }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (box.reply === 'network') throw new TypeError('Failed to fetch')
        const r = box.reply
        return { ok: r.status < 300, status: r.status, statusText: '', json: async () => r.body }
      }) as never
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const view = render(<DataBoundSurfaceRenderer surface={surface} components={components} interactionMode="live" {...(identity ? { identity: identity as never } : {})} />)
    const text = (): string => screen.getByTestId('probe').textContent ?? ''
    await waitFor(() => expect(text()).toBe('n=1|first=hello|err=|code='))
    return { box, text, view }
  }

  for (const status of [401, 403, 404, 410]) {
    it(`clears them on a ${status}`, async () => {
      const { box, text } = await start()
      box.reply = { status, body: {} }
      await waitFor(() => expect(text()).toContain(`code=${status}`))
      expect(text()).toMatch(/^n=0\|first=\|/)
    })
  }
  for (const status of [408, 429, 500, 502]) {
    it(`keeps them on a ${status}`, async () => {
      const { box, text } = await start()
      box.reply = { status, body: {} }
      await waitFor(() => expect(text()).toContain(`code=${status}`))
      expect(text()).toMatch(/^n=1\|first=hello\|/)
    })
  }
  it('keeps them on a network failure', async () => {
    const { box, text } = await start()
    box.reply = 'network'
    await waitFor(() => expect(text()).toContain('code=network'))
    expect(text()).toMatch(/^n=1\|first=hello\|/)
  })
  it('never keeps them for another person', async () => {
    const { box, text, view } = await start(signedIn('ada'))
    box.reply = { status: 503, body: {} }
    view.rerender(<DataBoundSurfaceRenderer surface={surface} components={components} interactionMode="live" identity={signedIn('bora')} />)
    // A poll of the first person can fail before the change of person, and then keeps their rows: wait for the second person's own answer.
    await waitFor(() => expect(text()).toMatch(/^n=0\|first=\|.*code=503$/))
  })
})
