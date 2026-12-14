// @vitest-environment jsdom
/**
 * 4.5 — a bound form that carries a file uploads it as multipart, and the
 * binding's `statusKeys.progress` follows the upload.
 *
 * @module @pwfabric/runtime/render/__tests__/upload-form-progress.dom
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

const photo = new File(['abc'], 'photo.png', { type: 'image/png' })
const FormBlock = ({ block }: { block: Block }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button
      type="button"
      data-testid={block.id}
      onClick={() => emit({ type: SURFACE_EVENTS.FORM_SUBMIT, surfaceId, blockId: block.id, payload: { values: { title: 'Cat', photo }, formId: block.id, timestamp: 0 } } as never)}
    >
      send
    </button>
  )
}
const Text = ({ block, props }: { block: Block; props: Record<string, unknown> }) => <div data-testid={block.id}>{String(props.text ?? '')}</div>

const original = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest
afterEach(() => {
  cleanup()
  ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = original
})

describe('a bound form with a file', () => {
  it('uploads multipart and reports progress in state, ending at 100', async () => {
    const bodies: unknown[] = []
    class FakeXhr {
      upload: { onprogress?: (e: unknown) => void } = {}
      status = 201
      statusText = 'Created'
      responseText = '{"id":"u1"}'
      onload?: () => void
      open() {}
      setRequestHeader() {}
      getAllResponseHeaders() {
        return ''
      }
      send(body: unknown) {
        bodies.push(body)
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 })
        setTimeout(() => this.onload?.(), 0)
      }
    }
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr
    render(
      <DataBoundSurfaceRenderer
        surface={
          {
            id: 'p',
            blocks: [
              { id: 'up', type: 'form', layout: DEFAULT_BLOCK_LAYOUT, props: {} } as Block,
              { id: 'out', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { text: 'p={{state.pct}} ok={{state.ok}}' } } as Block,
            ],
            capabilities: [
              {
                capability: 'platform/persistence',
                config: { initialState: { pct: -1, ok: false }, dataSources: [{ id: 'uploads', kind: 'rest', endpoint: '/api/uploads', method: 'POST' }] },
              },
              { capability: 'platform/entities', config: { formBindings: [{ formId: 'up', sourceId: 'uploads', statusKeys: { progress: 'pct', success: 'ok' } }] } },
            ],
          } as never
        }
        components={{ form: FormBlock as never, text: Text as never }}
        interactionMode="live"
      />
    )
    await waitFor(() => expect(screen.queryByTestId('up')).not.toBeNull())
    await act(async () => screen.getByTestId('up').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('p=100 ok=true'))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toBeInstanceOf(FormData)
    expect((bodies[0] as FormData).get('title')).toBe('Cat')
    expect((bodies[0] as FormData).get('photo')).toBeInstanceOf(File)
  })
})
