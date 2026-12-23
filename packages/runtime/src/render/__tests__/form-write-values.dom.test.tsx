// @vitest-environment jsdom
/**
 * A `write` in a form's onSubmitAction with no `values` takes the submitted
 * fields: a create posted `{}` and an update sent `PATCH {}`. Written values win.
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

afterEach(() => cleanup())
const L = DEFAULT_BLOCK_LAYOUT
const Form = ({ block, props }: { block: { id: string }; props: Record<string, unknown> }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return (
    <button data-testid="send" onClick={() => emit({ type: SURFACE_EVENTS.FORM_SUBMIT, surfaceId, blockId: block.id, payload: { values: { name: 'Ada' }, formId: block.id, action: props['onSubmitAction'] } } as never)}>
      send
    </button>
  )
}
const components: Partial<BlockComponentRegistry> = { form: Form as never }
const page = (action: unknown): never =>
  ({
    id: 'p',
    blocks: [{ id: 'f', type: 'form', layout: L, props: { onSubmitAction: action } }],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'people', kind: 'entity', entityType: 'Person' }] } }],
  }) as never

describe("a form's write with no values", () => {
  for (const op of ['create', 'update'] as const) {
    it(`${op}: sends the submitted fields`, async () => {
      const create = vi.fn(async () => ({ success: true, data: { id: 'x' }, id: 'x' }))
      const update = vi.fn(async () => ({ success: true, data: { id: 'x' }, id: 'x' }))
      const facade = { store: { create, update }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) }
      render(<DataBoundSurfaceRenderer surface={page({ type: 'write', sourceId: 'people', op, ...(op === 'update' ? { id: 'x' } : {}) })} components={components} entityFacade={facade as never} interactionMode="live" />)
      fireEvent.click(await screen.findByTestId('send'))
      const spy = op === 'create' ? create : update
      await waitFor(() => expect(spy).toHaveBeenCalled())
      expect(JSON.stringify(spy.mock.calls[0])).toContain('"name":"Ada"')
    })
  }
  it('written values win (guard)', async () => {
    const create = vi.fn(async () => ({ success: true, data: { id: 'x' }, id: 'x' }))
    const facade = { store: { create }, resolveBinding: vi.fn(async () => ({ items: [], total: 0 })) }
    render(<DataBoundSurfaceRenderer surface={page({ type: 'write', sourceId: 'people', op: 'create', values: { name: 'Grace' } })} components={components} entityFacade={facade as never} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('send'))
    await waitFor(() => expect(create).toHaveBeenCalled())
    expect(JSON.stringify(create.mock.calls[0])).toContain('"name":"Grace"')
    expect(JSON.stringify(create.mock.calls[0])).not.toContain('Ada')
  })
})
