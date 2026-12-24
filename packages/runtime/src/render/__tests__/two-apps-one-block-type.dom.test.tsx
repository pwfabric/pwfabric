// @vitest-environment jsdom
/**
 * Two apps in one page may each have a block of the same type with other code
 * (`card` in both, or two versions of one pack). The loader kept modules by
 * type alone, so the second app was drawn with the first one's module and its
 * own was never run or checked against its integrity.
 */
import '../../__tests__/dom-test-setup.js'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import type { DynamicBlockDescriptor } from '@pwfabric/contracts'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { BlockModuleLoader } from '../dynamic-block-loader.js'
import { DynamicBlockWrapper } from '../DynamicBlockWrapper.js'
import { DynamicArtifactProvider } from '../dynamic-artifact-context.js'
import { SurfaceRenderer } from '../renderer.js'

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const code = (app: string): string => `export function Component() { return ${JSON.stringify(`card of ${app}`)} }`
const descriptor = (app: string, over: Partial<DynamicBlockDescriptor> = {}): DynamicBlockDescriptor => ({
  blockType: 'card',
  moduleUrl: `https://${app}.example/blocks/card.mjs`,
  integrity: sha(code(app)),
  publisher: app,
  publisherVerified: false,
  definition: { name: 'card', props: [] },
  ...over,
})
const drawn = (C: unknown): unknown => (C as () => unknown)()

let fetched: string[]
beforeEach(() => {
  BlockModuleLoader.invalidate()
  fetched = []
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    return new Response(code(new URL(url).hostname.split('.')[0] as string))
  })
  // Node imports a data: URL where a browser imports a blob: one.
  const blobs: string[] = []
  vi.stubGlobal('Blob', class { constructor(parts: ArrayBuffer[]) { blobs.push(Buffer.from(parts[0] as ArrayBuffer).toString('base64')) } })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `data:text/javascript;base64,${blobs.pop() ?? ''}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  BlockModuleLoader.invalidate()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('two apps with a block of the same type', () => {
  it('each gets its own module, one after the other and at the same time', async () => {
    expect(drawn(await BlockModuleLoader.load(descriptor('a')))).toBe('card of a')
    expect(drawn(await BlockModuleLoader.load(descriptor('b')))).toBe('card of b')
    BlockModuleLoader.invalidate()
    const both = await Promise.all([BlockModuleLoader.load(descriptor('a')), BlockModuleLoader.load(descriptor('b'))])
    expect(both.map(drawn)).toEqual(['card of a', 'card of b'])
  })

  it('a loaded module does not stand in for one whose bytes fail their integrity', async () => {
    await BlockModuleLoader.load(descriptor('a'))
    await expect(BlockModuleLoader.load(descriptor('b', { integrity: 'f'.repeat(64) }))).rejects.toThrow()
    expect(BlockModuleLoader.isLoaded(descriptor('b', { integrity: 'f'.repeat(64) }))).toBe(false)
  })

  it('the same bytes are fetched once, from whichever app asked first', async () => {
    const a = await BlockModuleLoader.load(descriptor('a'))
    expect(await BlockModuleLoader.load(descriptor('a', { moduleUrl: 'https://b.example/blocks/card.mjs' }))).toBe(a)
    expect(fetched).toEqual(['https://a.example/blocks/card.mjs'])
  })

  it('a slow address does not decide for another address of the same bytes', async () => {
    vi.stubGlobal('fetch', async (url: string) => (url.includes('down') ? new Response('', { status: 503 }) : new Response(code('a'))))
    const [down, up] = await Promise.allSettled([
      BlockModuleLoader.load(descriptor('a', { moduleUrl: 'https://down.example/card.mjs' })),
      BlockModuleLoader.load(descriptor('a')),
    ])
    expect([down.status, up.status]).toEqual(['rejected', 'fulfilled'])
  })

  it('a retry of one app forgets its own module only', async () => {
    await Promise.all([BlockModuleLoader.load(descriptor('a')), BlockModuleLoader.load(descriptor('b'))])
    BlockModuleLoader.invalidate(descriptor('b'))
    expect(BlockModuleLoader.isLoaded(descriptor('a'))).toBe(true)
    expect(BlockModuleLoader.isLoaded(descriptor('b'))).toBe(false)
    BlockModuleLoader.invalidate('card')
    expect(BlockModuleLoader.isLoaded('card')).toBe(false)
    expect(BlockModuleLoader.isLoaded(descriptor('a'))).toBe(false)
  })

  it('are drawn side by side, each as its own, sizing included', async () => {
    const Wide = Object.assign(() => <b>a</b>, { sizing: 'fill' as const })
    const Small = Object.assign(() => <b>b</b>, { sizing: 'intrinsic' as const })
    BlockModuleLoader.register('card', { Component: Wide as never, definition: null }, descriptor('a'))
    BlockModuleLoader.register('card', { Component: Small as never, definition: null }, descriptor('b'))
    const surface = { id: 's', blocks: [{ id: 'row', type: 'row', layout: DEFAULT_BLOCK_LAYOUT, props: {}, children: [{ id: 'c', type: 'card', layout: DEFAULT_BLOCK_LAYOUT, props: {} }] }] } as never
    const Row = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
    const app = (name: string) => (
      <div data-testid={name}>
        <DynamicArtifactProvider dynamicBlocks={[descriptor(name)]}>
          <SurfaceRenderer surface={surface} components={{ row: Row as never }} />
        </DynamicArtifactProvider>
      </div>
    )
    render(<>{app('a')}{app('b')}</>)
    expect(screen.getByTestId('a').querySelector('b')?.textContent).toBe('a')
    expect(screen.getByTestId('b').querySelector('b')?.textContent).toBe('b')
  })

  it('a wrapper kept in place draws the module of the descriptor it is given now', () => {
    BlockModuleLoader.register('card', { Component: (() => <i>a</i>) as never, definition: null }, descriptor('a'))
    BlockModuleLoader.register('card', { Component: (() => <i>b</i>) as never, definition: null }, descriptor('b'))
    const el = (app: string) => <DynamicBlockWrapper descriptor={descriptor(app)} block={{ id: 'c', type: 'card' } as never} context={{} as never} />
    const r = render(el('a'))
    expect(r.container.textContent).toBe('a')
    r.rerender(el('b'))
    expect(r.container.textContent).toBe('b')
  })
})

describe('a module registered by type alone', () => {
  it('answers for every descriptor of the type that has no module of its own (the static first paint)', () => {
    const C = (() => null) as never
    BlockModuleLoader.register('card', { Component: C, definition: null })
    expect(BlockModuleLoader.getSync(descriptor('a'))).toBe(C)
    expect(BlockModuleLoader.getSync('card')).toBe(C)
  })
})
