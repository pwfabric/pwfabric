/**
 * A form's `onSubmitAction` is read like a button's `action`: its expressions
 * see the page's state as it is when the visitor submits, in foundation and in
 * foundation-lit. The whole page is
 * drawn through the engine's renderer with the blocks' own manifests, since
 * the manifest (`bindable`) decides whether an expression is read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DataBoundSurfaceRenderer, DynamicArtifactProvider } from '@pwfabric/runtime'
import { LIT, REACT } from '../../foundation-lit/test/support/draw.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const PACKS = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const manifestOf = (pack: string, type: string) =>
  JSON.parse(readFileSync(join(PACKS, pack, 'atoms', 'blocks', 'form', type, 'manifest.json'), 'utf8')) as { definition: { props: { name: string; bindable?: boolean }[] } }
const descriptor = (pack: string, type: string) => ({
  blockType: type, moduleUrl: `blocks/${type}.mjs`, integrity: '0'.repeat(64), publisher: 'test', publisherVerified: false,
  definition: { name: type, props: manifestOf(pack, type).definition.props },
})
/** The host's router form (hash routing) of an address known only once its expression is read. */
const linkHref = (href: string): string => `#${href}`

function drawPage(pack: string, onSubmitAction: unknown, options: { entityFacade?: unknown; state?: Record<string, unknown>; dataSources?: unknown[] } = {}) {
  const went: string[] = []
  const events: { type: string; payload?: Record<string, unknown> }[] = []
  const blocks = [
    {
      id: 'f', type: 'form', props: { submitLabel: 'Go', onSubmitAction },
      children: [{ id: 'q', type: 'input', props: { name: 'q', stateKey: 'q', value: '{{state.q}}' } }],
    },
  ]
  render(
    <DynamicArtifactProvider dynamicBlocks={[descriptor(pack, 'form'), descriptor(pack, 'input')] as never}>
      <DataBoundSurfaceRenderer
        surface={{ id: 's', blocks, capabilities: [{ capability: 'platform/persistence', config: { initialState: { q: 'first', ...options.state }, dataSources: options.dataSources ?? [] } }] } as never}
        components={(pack === 'foundation' ? REACT : LIT) as never}
        interactionMode="live"
        loadingStrategy="immediate"
        linkHref={linkHref}
        onNavigateAction={(url: string) => (went.push(url), true)}
        onEvent={((e: never) => events.push(e)) as never}
        {...(options.entityFacade ? { entityFacade: options.entityFacade as never } : {})}
      />
    </DynamicArtifactProvider>
  )
  return { went, events }
}
const type = (value: string) => fireEvent.change(document.querySelector('input[name="q"]') as HTMLElement, { target: { value } })
const submit = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Go' })))

describe.each(['foundation', 'foundation-lit'])('a form’s onSubmitAction (%s)', (pack) => {
  const page = (action: unknown, options?: Parameters<typeof drawPage>[2]) => drawPage(pack, action, options)

  it('goes to the address with the state as it is at the submit', async () => {
    const { went } = page({ type: 'navigate', url: '#/search?q={{state.q}}' })
    type('çay')
    await submit()
    expect(went).toEqual(['#/search?q=çay'])
  })

  it('checks an address that is an expression like any link from data, and writes it in the router’s form', async () => {
    const ok = page({ type: 'navigate', url: '{{state.to}}' }, { state: { to: '/search?q=tea' } })
    await submit()
    expect(ok.went).toEqual(['#/search?q=tea'])
    cleanup()
    const bad = page({ type: 'navigate', url: '{{state.to}}' }, { state: { to: 'javascript:alert(1)' } })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await submit()
    expect(bad.went.filter((u) => u !== undefined)).toEqual([])
  })

  it('never reads what the visitor typed as an expression', async () => {
    const { events } = page({ type: 'setState', key: 'said', value: '{{state.q}}' }, { state: { secret: 'hidden' } })
    type('{{state.secret}}')
    await submit()
    const sent = events.find((e) => e.type === 'form:submit')
    expect(sent?.payload?.['action']).toEqual({ type: 'setState', key: 'said', value: '{{state.secret}}' })
  })

  it('an action without an expression goes through as written', async () => {
    const { events } = page({ type: 'auth:signIn', method: 'password' })
    await submit()
    expect(events.find((e) => e.type === 'form:submit')?.payload?.['action']).toEqual({ type: 'auth:signIn', method: 'password' })
  })

  it('a write sends the state’s values, and its onSuccess reads the record it wrote', async () => {
    const create = vi.fn(async (_type: string, values: Record<string, unknown>) => ({ success: true, id: 'r-7', data: values }))
    const { went } = page(
      { type: 'write', sourceId: 'notes', op: 'create', values: { text: '{{state.q}}' }, onSuccess: [{ type: 'navigate', url: '#/note?id={{result.id}}' }] },
      { dataSources: [{ id: 'notes', kind: 'entity', entityType: 'Note' }], entityFacade: { store: { create }, resolveBinding: async () => ({ success: true, data: [] }) } }
    )
    type('tea')
    await submit()
    await waitFor(() => expect(went).toEqual(['#/note?id=r-7']))
    expect(JSON.stringify(create.mock.calls[0])).toContain('"text":"tea"')
  })
})

describe('both foundations', () => {
  it('declare onSubmitAction bindable, as secondaryAction is', () => {
    for (const pack of ['foundation', 'foundation-lit']) {
      const props = manifestOf(pack, 'form').definition.props
      expect([pack, props.find((p) => p.name === 'onSubmitAction')?.bindable, props.find((p) => p.name === 'secondaryAction')?.bindable]).toEqual([pack, true, true])
    }
  })
})
