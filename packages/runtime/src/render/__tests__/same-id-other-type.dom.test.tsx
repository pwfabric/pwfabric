// @vitest-environment jsdom
/**
 * A block whose id is the same as a block of ANOTHER type at the same place
 * on the page before (a layout keeps the page slot mounted across a link
 * press) is drawn as its own type. The wrapper kept the component it loaded
 * for the first type: `head`, a container on one page and a heading on the
 * next, was drawn as the container (and back, as a heading with no children).
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, vi, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen } from '@testing-library/react'
import type { DynamicBlockDescriptor } from '@pwfabric/contracts'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DynamicArtifactProvider } from '../dynamic-artifact-context.js'
import { SurfaceRenderer } from '../renderer.js'

const Container = ({ children }: { children?: React.ReactNode }) => <div data-testid="container">{children}</div>
const Heading = ({ props }: { props: Record<string, unknown> }) => <h1 data-testid="heading">{String(props['text'] ?? '')}</h1>
const MODULES: Record<string, unknown> = { container: Container, heading: Heading }

vi.mock('../dynamic-block-loader.js', () => ({
  BlockModuleLoader: {
    preload: vi.fn(),
    load: vi.fn(async (d: { blockType: string }) => MODULES[d.blockType]),
    loadAtom: vi.fn(),
    isLoaded: vi.fn(() => true),
    getSync: vi.fn((b: string | { blockType: string }) => MODULES[typeof b === 'string' ? b : b.blockType] ?? null),
    subscribeSized: vi.fn(() => () => {}),
    invalidate: vi.fn(),
  },
}))

afterEach(() => cleanup())
const L = DEFAULT_BLOCK_LAYOUT
const descriptor = (blockType: string, canHaveChildren: boolean): DynamicBlockDescriptor => ({
  blockType,
  moduleUrl: `https://x.example/${blockType}.mjs`,
  integrity: 'sha256-x',
  publisher: 'p',
  publisherVerified: true,
  definition: { name: blockType, category: 'content', defaultProps: {}, canHaveChildren, propertySchema: [] },
})
const CATALOG = [descriptor('container', true), descriptor('heading', false)]
const one = { id: 'one', blocks: [{ id: 'head', type: 'container', layout: L, props: {}, children: [{ id: 'h', type: 'heading', layout: L, props: { text: 'One' } }] }] } as never
const two = { id: 'two', blocks: [{ id: 'head', type: 'heading', layout: L, props: { text: 'Two' } }] } as never
const page = (surface: never) => (
  <DynamicArtifactProvider dynamicBlocks={CATALOG}>
    <SurfaceRenderer surface={surface} components={{}} />
  </DynamicArtifactProvider>
)

describe('the same block id with another type, in the same place', () => {
  it('container → heading draws the heading', () => {
    const r = render(page(one))
    expect(screen.getByTestId('container').textContent).toBe('One')
    r.rerender(page(two))
    expect(screen.queryByTestId('container')).toBeNull()
    expect(screen.getByTestId('heading').textContent).toBe('Two')
  })
  it('heading → container draws the container with its child', () => {
    const r = render(page(two))
    expect(screen.getByTestId('heading').textContent).toBe('Two')
    r.rerender(page(one))
    expect(screen.getByTestId('container').textContent).toBe('One')
  })
})

describe('DynamicBlockWrapper kept in place with another type (a host wrapper keyed by id)', () => {
  it('drops what it loaded for the type before', async () => {
    const { DynamicBlockWrapper } = await import('../DynamicBlockWrapper.js')
    const el = (type: string) => (
      <DynamicBlockWrapper key="head" descriptor={CATALOG.find((d) => d.blockType === type)!} block={{ id: 'head', type, layout: L, props: { text: 'Two' } } as never} context={{} as never}>
        {type === 'container' ? <span>child</span> : null}
      </DynamicBlockWrapper>
    )
    const r = render(el('container'))
    expect(screen.getByTestId('container').textContent).toBe('child')
    r.rerender(el('heading'))
    expect(screen.queryByTestId('container')).toBeNull()
    expect(screen.getByTestId('heading').textContent).toBe('Two')
  })
})

describe('a block finds its children by their React key, which is their id', () => {
  it('child.key is the block id (a navbar places its named children by it)', () => {
    const seen: unknown[] = []
    const Parent = ({ children }: { children?: React.ReactNode }) => {
      React.Children.forEach(children, (c) => seen.push((c as { key?: unknown }).key))
      return <nav>{children}</nav>
    }
    const Item = ({ block }: { block: { id: string } }) => <span>{block.id}</span>
    const surface = { id: 'p', blocks: [{ id: 'bar', type: 'parent', layout: L, props: {}, children: [{ id: 'menu-a', type: 'item', layout: L, props: {} }, { id: 'drawer-b', type: 'item', layout: L, props: {} }] }] } as never
    render(<SurfaceRenderer surface={surface} components={{ parent: Parent as never, item: Item as never }} />)
    expect(seen).toEqual(['menu-a', 'drawer-b'])
  })
})
