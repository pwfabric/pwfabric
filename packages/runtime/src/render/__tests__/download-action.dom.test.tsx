// @vitest-environment jsdom
/**
 * The `download` action: a file fetched through a connection with the visitor's
 * token and saved from a blob; a failure is said, never silent.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { DataBoundSurfaceRenderer, isSurfaceAction } from '../DataBoundSurfaceRenderer.js'
import { useSurfaceEvents, useSurfaceId } from '../../blocks/index.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const ACTION = { type: 'download', connection: 'billing', path: '/invoices/{{state.id}}/pdf', filename: 'fallback.pdf', errorKey: 'err', loadingKey: 'busy' }

const Button = ({ props }: { props: { label?: string } }) => {
  const { emit } = useSurfaceEvents()
  const sid = useSurfaceId()
  return (
    <button data-testid="dl" onClick={() => emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId: sid, blockId: 'dl' } as never)}>
      {props.label}
    </button>
  )
}
const Say = ({ props }: { props: { label?: string } }) => <p data-testid="err">{props.label}</p>
const components: Partial<BlockComponentRegistry> = { form: Button as never, text: Say as never }
const surface = {
  id: 'p',
  blocks: [
    { id: 'dl', type: 'form', layout: L, props: { label: 'Download', action: ACTION } },
    { id: 'err', type: 'text', layout: L, props: { label: '{{state.err}}' } },
  ],
  capabilities: [{ capability: 'platform/persistence', required: true, config: { initialState: { id: '42', err: '', busy: false } } }],
} as never

function engines(connector: unknown, state = 'ready') {
  return { getStatus: () => ({ state }), resolve: vi.fn(async () => connector) } as never
}
const connections = (e: unknown) => ({ connections: [], engines: e }) as never

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('download action', () => {
  it('is a surface action', () => {
    expect(isSurfaceAction(ACTION)).toBe(true)
    expect(isSurfaceAction({ type: 'download' })).toBe(true) // shape is the schema's to judge, the type is the runtime's
  })

  it('asks the connection for the resolved path and saves the file under the server\'s name', async () => {
    const download = vi.fn(async () => ({ success: true, blob: new Blob(['x']), filename: 'inv-42.pdf' }))
    const saved: string[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => undefined }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download)
    })
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} connections={connections(engines({ download }))} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('dl'))
    await waitFor(() => expect(saved).toEqual(['inv-42.pdf']))
    expect(download).toHaveBeenCalledWith('/invoices/42/pdf')
    expect(screen.getByTestId('err').textContent).toBe('')
  })

  it('uses the action\'s filename when the response names none', async () => {
    const download = vi.fn(async () => ({ success: true, blob: new Blob(['x']) }))
    const saved: string[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => undefined }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download)
    })
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} connections={connections(engines({ download }))} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('dl'))
    await waitFor(() => expect(saved).toEqual(['fallback.pdf']))
  })

  it.each([
    ['the connection refuses', { download: async () => ({ success: false, error: 'the download answered 403', code: 403 }) }, 'ready', /answered 403/],
    ['the connection cannot download', { query: async () => ({}) }, 'ready', /cannot download files/],
    ['the connection is not connected', null, 'unregistered', /is not connected/],
  ])('%s: the reason goes to the page\'s errorKey and the console, and nothing is saved', async (_name, connector, state, reason) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    render(<DataBoundSurfaceRenderer surface={surface} components={components as never} connections={connections(engines(connector, state))} interactionMode="live" />)
    fireEvent.click(await screen.findByTestId('dl'))
    await waitFor(() => expect(screen.getByTestId('err').textContent).toMatch(reason))
    expect(warn.mock.calls.some((c) => /download "\/invoices\/42\/pdf" through "billing" failed/.test(String(c[0])))).toBe(true)
    expect(click).not.toHaveBeenCalled()
  })
})
