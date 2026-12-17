// @vitest-environment node
/**
 * A `mount` container's children in the static first frame: the server
 * writes them beside the block, `inlineMountChildren` moves them into the
 * place the block's `html()` names.
 */
import { describe, it, expect } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { SurfaceRenderer } from '../renderer.js'
import type { BlockComponentRegistry } from '../types.js'
import { componentFromMount, inlineMountChildren } from '../mount-adapter.js'

const panel = componentFromMount({
  html: (props) => `<section class="panel"><h2>${String(props['title'])}</h2><pw-children></pw-children></section>`,
  mount: () => {},
})
const bare = componentFromMount({ html: () => '<div class="bare"></div>', mount: () => {} })
const text = (({ props }: { props: Record<string, unknown> }) => <p className="child">{String(props['content'])}</p>) as never
const components = { panel, bare, text } as Partial<BlockComponentRegistry>
const leaf = (id: string, content: string) => ({ id, type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content } })

function serve(blocks: unknown[]): string {
  return inlineMountChildren(renderToString(<SurfaceRenderer surface={{ blocks } as never} components={components as BlockComponentRegistry} />))
}

describe('the first frame of a mount container', () => {
  it('draws its children inside the place html() names, and leaves no template behind', () => {
    const html = serve([{ id: 'p', type: 'panel', layout: DEFAULT_BLOCK_LAYOUT, props: { title: 'Plans' }, children: [leaf('a', 'one'), leaf('b', 'two')] }])
    expect(html).not.toContain('<template')
    const inside = /<section class="panel"><h2>Plans<\/h2><pw-children data-pw-for="p">([\s\S]*?)<\/pw-children><\/section>/.exec(html)?.[1] ?? ''
    expect(inside).toContain('one')
    expect(inside).toContain('two')
  })

  it('nests: a container inside a container lands in its parent', () => {
    const html = serve([{ id: 'outer', type: 'panel', layout: DEFAULT_BLOCK_LAYOUT, props: { title: 'Outer' }, children: [
      { id: 'inner', type: 'panel', layout: DEFAULT_BLOCK_LAYOUT, props: { title: 'Inner' }, children: [leaf('x', 'deep')] },
    ] }])
    expect(html).not.toContain('<template')
    const outer = html.indexOf('data-pw-for="outer"')
    const inner = html.indexOf('data-pw-for="inner"')
    const deep = html.indexOf('deep')
    expect(outer).toBeGreaterThan(-1)
    expect(inner).toBeGreaterThan(outer)
    expect(deep).toBeGreaterThan(inner)
  })

  it('a container whose html() names no place keeps no children in the first frame', () => {
    const html = serve([{ id: 'b', type: 'bare', layout: DEFAULT_BLOCK_LAYOUT, props: {}, children: [leaf('c', 'hidden')] }])
    expect(html).not.toContain('<template')
    expect(html).not.toContain('hidden')
  })

  it('leaves a page without mount containers as it was', () => {
    const page = '<div><p>plain</p></div>'
    expect(inlineMountChildren(page)).toBe(page)
  })
})
