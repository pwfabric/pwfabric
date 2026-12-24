// @vitest-environment jsdom
/**
 * Two apps in one page may each have a capability of the same namespace with
 * other code. The page kept them by namespace alone, so the module loaded last
 * answered for both. Each app now has its own scope (`loadCapabilities`), and
 * every place an expression or an action of its page is resolved reads it.
 *
 * App A is loaded first and drawn last: the page's registry holds app B's
 * module by then, so a place that forgets the scope answers as B.
 */
import '../../__tests__/dom-test-setup.js'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { Block } from '@pwfabric/core'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { CapabilityModuleDescriptor } from '@pwfabric/contracts'
import { capabilityHelper, clearCapabilities, loadCapabilities, type CapabilityScope } from '../../capability-modules.js'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import { dataSourceCacheKey } from '../data-cache.js'
import { resolveLinkTemplate, resolveValueIn } from '../resolve-expressions.js'
import type { BlockComponentRegistry } from '../types.js'

const L = DEFAULT_BLOCK_LAYOUT
const code = (app: string): string =>
  `export const helpers = { who: () => ${JSON.stringify(app)} }; export const actions = { run: async () => ({ who: ${JSON.stringify(app)} }) }`
const descriptor = (app: string): CapabilityModuleDescriptor =>
  ({
    namespace: 'tag',
    moduleUrl: `https://${app}.example/capabilities/tag.mjs`,
    integrity: createHash('sha256').update(code(app)).digest('hex'),
    helpers: ['who'],
    actions: ['run'],
    execution: { mode: 'trusted', profile: 'native' },
  }) as unknown as CapabilityModuleDescriptor

type P = { block: Block; props: Record<string, unknown>; context: { onEvent?: (e: unknown) => void } }
const Text = ({ block, props }: P) => <div data-testid={block.id}>{String(props.text ?? '')}</div>
const Btn = ({ block, props, context }: P) => (
  <button
    data-testid={block.id}
    onClick={() => context.onEvent?.({ type: 'block:click', surfaceId: 's', blockId: block.id, timestamp: Date.now(), payload: { action: props.action } })}
  >
    go
  </button>
)
const components = { text: Text, button: Btn } as unknown as BlockComponentRegistry

let asked: string[]
let a: CapabilityScope
let b: CapabilityScope
beforeEach(async () => {
  asked = []
  clearCapabilities()
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('/capabilities/')) return new Response(code(new URL(url).hostname.split('.')[0] as string))
    asked.push(url)
    return new Response(JSON.stringify([{ id: '1', app: 'a' }, { id: '2', app: 'b' }]), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  // Node imports a data: URL where a browser imports a blob: one.
  const blobs: string[] = []
  vi.stubGlobal('Blob', class { constructor(parts: ArrayBuffer[]) { blobs.push(Buffer.from(parts[0] as ArrayBuffer).toString('base64')) } })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `data:text/javascript;base64,${blobs.pop() ?? ''}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  a = await loadCapabilities([descriptor('a')])
  b = await loadCapabilities([descriptor('b')])
})
afterEach(() => {
  cleanup()
  clearCapabilities()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const page = (config: Record<string, unknown>, blocks: unknown[], title?: string) =>
  ({ id: 's', ...(title ? { title } : {}), blocks, capabilities: [{ capability: 'platform/persistence', config }] }) as never
const text = (id: string, t: string) => ({ id, type: 'text', layout: L, props: { text: t } })

describe('two apps with a capability of the same namespace', () => {
  it('each loads its own; the page registry holds the last one', () => {
    expect([a.helper('tag', 'who')?.(), b.helper('tag', 'who')?.()]).toEqual(['a', 'b'])
    expect(capabilityHelper('tag', 'who')?.()).toBe('b')
  })

  it('both draw with their own helper, side by side and when drawn again', async () => {
    const both = (n: number) => (
      <>
        <DataBoundSurfaceRenderer surface={page({ initialState: { n } }, [text('ta', '{{tag.who()}}')])} components={components} capabilityScope={a} />
        <DataBoundSurfaceRenderer surface={page({ initialState: { n } }, [text('tb', '{{tag.who()}}')])} components={components} capabilityScope={b} />
      </>
    )
    const { rerender } = render(both(1))
    await waitFor(() => expect([screen.getByTestId('ta').textContent, screen.getByTestId('tb').textContent]).toEqual(['a', 'b']))
    rerender(both(2))
    expect([screen.getByTestId('ta').textContent, screen.getByTestId('tb').textContent]).toEqual(['a', 'b'])
  })

  it('reads it in a map expression, a condition, a repeat, a seed and the title', async () => {
    const titles: (string | undefined)[] = []
    render(
      <DataBoundSurfaceRenderer
        surface={page(
          { initialState: { rows: [1], seed: '{{tag.who()}}' } },
          [
            text('map', "{{join(map(state.rows, 'tag.who()'), ',')}}"),
            { ...text('shown', 'shown'), visibleWhen: "{{tag.who() === 'a'}}" },
            { ...text('hidden', 'hidden'), visibleWhen: "{{tag.who() === 'b'}}" },
            { id: 'list', type: 'text', layout: L, props: {}, repeat: '{{state.rows}}', children: [text('row', '{{tag.who()}}')] },
            text('seed', '{{state.seed}}'),
          ],
          'Page of {{tag.who()}}'
        )}
        components={components}
        capabilityScope={a}
        onTitle={(t) => titles.push(t)}
      />
    )
    await waitFor(() => expect(screen.getByTestId('seed').textContent).toBe('a'))
    expect(screen.getByTestId('map').textContent).toBe('a')
    expect(screen.queryByTestId('shown')).not.toBeNull()
    expect(screen.queryByTestId('hidden')).toBeNull()
    expect(titles.at(-1)).toBe('Page of a')
  })

  it('reads it in what a source asks for: the address, the query and the record id', async () => {
    const dataSources = [
      { id: 'list', kind: 'rest', method: 'GET', endpoint: 'https://api.example/{{tag.who()}}/items', query: { filter: { field: 'app', operator: 'eq', value: '{{tag.who()}}' } } },
      { id: 'one', kind: 'rest', method: 'GET', endpoint: 'https://api.example/records', recordId: '{{tag.who()}}' },
    ]
    render(<DataBoundSurfaceRenderer surface={page({ dataSources }, [text('out', "{{join(pluck(list, 'app'), ',')}}")])} components={components} capabilityScope={a} />)
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a'))
    expect(asked.sort()).toEqual(['https://api.example/a/items', 'https://api.example/records/a'])
    const key = (scope: CapabilityScope) => dataSourceCacheKey(dataSources[0] as never, {}, null, scope)
    expect(key(a)).toContain('https://api.example/a/items')
    expect(key(b)).toContain('https://api.example/b/items')
  })

  it('runs its own action, and resolves what follows with its own helpers', async () => {
    const action = { type: 'capability', capability: 'tag', action: 'run', resultKey: 'ran', onSuccess: [{ type: 'setState', key: 'after', value: '{{result.who}}{{tag.who()}}' }] }
    render(<DataBoundSurfaceRenderer surface={page({ initialState: {} }, [{ id: 'go', type: 'button', layout: L, props: { action } }, text('out', '{{state.ran.who}} {{state.after}}')])} components={components} capabilityScope={a} />)
    await act(async () => screen.getByTestId('go').click())
    await waitFor(() => expect(screen.getByTestId('out').textContent).toBe('a aa'))
  })

  it('resolves a value and a link outside the page tree with the scope it is given', () => {
    expect(resolveValueIn('{{tag.who()}}', {}, { capabilityScope: a })).toBe('a')
    expect(resolveLinkTemplate('/done?by={{tag.who()}}', {}, undefined, a)).toBe('/done?by=a')
  })

  it('does not borrow a namespace the app does not have from another app', async () => {
    const none = await loadCapabilities([])
    expect(none.has('tag')).toBe(false)
    expect(resolveValueIn('{{tag.who()}}', {}, { capabilityScope: none })).not.toBe('b')
  })

  it('without a scope the page registry answers, as before', () => {
    expect(resolveValueIn('{{tag.who()}}', {})).toBe('b')
  })
})
