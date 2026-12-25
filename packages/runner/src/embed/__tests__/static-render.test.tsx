// @vitest-environment jsdom
/**
 * The static first paint (pwapp-format §2.5): `renderStatic` writes a page's
 * first frame as HTML, and the renderer HYDRATES that HTML — the same nodes
 * stay on screen — with the first render the build rendered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import type { DynamicBlockDescriptor, RenderableSurface } from '@pwfabric/contracts'
import type { BlockComponentProps } from '@pwfabric/runtime'
import { BlockModuleLoader } from '@pwfabric/runtime'
import { rawStyleText, registerBlocks, registerCapabilities, renderStatic } from '../static-render.js'
import { renderFat } from '../fat.js'
import { autoload } from '../index.js'

async function until(ok: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
}

/** True while the page is rendered "outside a browser" in these tests. */
let onServer = false

function Note({ props }: BlockComponentProps): React.ReactElement {
  return React.createElement('p', { 'data-testid': `note-${String(props.id)}` }, String(props.text ?? ''))
}

/** Reads `window` while rendering — the rule a block must not break. */
function Measured(): React.ReactElement {
  if (onServer) throw new Error('window is not defined')
  return React.createElement('p', { 'data-testid': 'measured' }, 'measured in the browser')
}

const descriptor = (blockType: string): DynamicBlockDescriptor =>
  ({ blockType, moduleUrl: `blocks/${blockType}.js`, integrity: '0'.repeat(64) }) as unknown as DynamicBlockDescriptor

const blocks = [descriptor('note'), descriptor('measured')]

function surface(withMeasured = false): RenderableSurface {
  return {
    blocks: [
      { id: 'a', type: 'note', props: { id: 'a', text: 'First' }, layout: { span: { xs: 4 } } },
      ...(withMeasured ? [{ id: 'm', type: 'measured', props: {}, layout: { span: { xs: 4 } } }] : []),
      { id: 'b', type: 'note', props: { id: 'b', text: 'Second' }, layout: { span: { xs: 4 } } },
    ],
  } as unknown as RenderableSurface
}

const options = { mode: 'fat', blocks, viewport: 'xs', loadingStrategy: 'immediate' } as const

function serverRender(s: RenderableSurface): ReturnType<typeof renderStatic> {
  onServer = true
  try {
    return renderStatic(s, options)
  } finally {
    onServer = false
  }
}

let container: HTMLDivElement
beforeEach(() => {
  BlockModuleLoader.invalidate()
  registerBlocks([
    { blockType: 'note', module: { Component: Note } },
    { blockType: 'measured', module: { Component: Measured } },
  ])
  container = document.createElement('div')
  container.id = 'pw-root'
  document.body.appendChild(container)
})
afterEach(() => {
  container.remove()
  vi.restoreAllMocks()
})

describe('renderStatic', () => {
  it('writes the page from registered block modules, as the browser would draw it', () => {
    const { html, failed } = serverRender(surface())
    expect(failed).toEqual([])
    expect(html).toContain('data-testid="note-a"')
    expect(html).toContain('>First<')
    expect(html).toContain('>Second<')
    // No script reaches the HTML: a Content Security Policy that allows no
    // inline script still paints it.
    expect(html).not.toMatch(/<script/i)
  })

  it('a block that reads the browser while rendering is named, and the rest of the page is still written', () => {
    const { html, failed } = serverRender(surface(true))
    expect(failed).toEqual([{ blockType: 'measured', message: 'window is not defined' }])
    expect(html).toContain('>First<')
    expect(html).toContain('>Second<')
    expect(html).not.toContain('measured in the browser')
  })
})

describe('hydrating the static first paint', () => {
  it('keeps the very nodes the build wrote, and reports the first commit once', async () => {
    container.innerHTML = serverRender(surface()).html
    const first = container.querySelector('[data-testid="note-a"]')
    const warn = vi.spyOn(console, 'warn')
    const onHydrated = vi.fn()
    const handle = renderFat(container, { surface: surface(), ...options, hydrate: true, onHydrated })
    await until(() => onHydrated.mock.calls.length > 0)
    expect(onHydrated).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-testid="note-a"]')).toBe(first)
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('did not match'))).toEqual([])
    // An update after the first commit is an update of the same tree.
    handle.update({ surface: surface(), ...options, viewport: 'lg' })
    await until(() => container.querySelector('[data-viewport="lg"]') !== null)
    expect(container.querySelector('[data-testid="note-a"]')).toBe(first)
    handle.unmount()
  })

  it('the block the build could not render is drawn by the browser, beside the kept nodes', async () => {
    container.innerHTML = serverRender(surface(true)).html
    const first = container.querySelector('[data-testid="note-a"]')
    const handle = renderFat(container, { surface: surface(true), ...options, hydrate: true })
    await until(() => container.querySelector('[data-testid="measured"]') !== null)
    expect(container.querySelector('[data-testid="measured"]')?.textContent).toBe('measured in the browser')
    expect(container.querySelector('[data-testid="note-a"]')).toBe(first)
    handle.unmount()
  })

  it('HTML that is not the first render is drawn again, and the host is told', async () => {
    container.innerHTML = serverRender(surface()).html.replace('>First<', '>Stale<')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const handle = renderFat(container, { surface: surface(), ...options, hydrate: true })
    await until(() => container.querySelector('[data-testid="note-a"]')?.textContent === 'First')
    expect(container.querySelector('[data-testid="note-a"]')?.textContent).toBe('First')
    await until(() => warn.mock.calls.some((c) => String(c[0]).includes('did not match')))
    expect(warn.mock.calls.some((c) => String(c[0]).includes('static first paint did not match'))).toBe(true)
    handle.unmount()
  })
})

describe('autoload', () => {
  it('does not take a rendered surface (static first paint) for an embed placeholder', () => {
    container.innerHTML = serverRender(surface()).html
    expect(container.querySelector('[data-pw-surface]')).not.toBeNull()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    autoload(container)
    expect(warn).not.toHaveBeenCalled()
    expect(container.querySelector('[data-pw-hydrated]')).toBeNull()
  })
})

describe('a stylesheet in the first frame', () => {
  it('is written as its text: an entity in <style> is not decoded by the browser', () => {
    expect(rawStyleText('<style data-x="a&quot;">[a=&quot;1&quot;]&gt;b{} &amp;:hover{} &#39;q&#39; &lt;/style></style><p>&quot;</p>')).toBe(
      '<style data-x="a&quot;">[a="1"]>b{} &:hover{} \'q\' &lt;/style></style><p>&quot;</p>'
    )
  })
})

describe('registering what the first frame needs', () => {
  it('a capability module the renderer refuses is skipped, not thrown', () => {
    expect(() => registerCapabilities([{ namespace: 'Bad Name!', module: {} }, { namespace: 'ok', module: { helpers: { one: () => 1 } } }])).not.toThrow()
  })

  it('takes a block from Component, default, component or render, a mount module, and skips one without a function', () => {
    class Legacy extends React.Component { render() { return React.createElement('p', { 'data-testid': 'legacy' }, 'class') } }
    const mount = { mount: () => ({}), html: () => '<p data-testid="mounted">mounted</p>' }
    registerBlocks([
      { blockType: 'by-default', module: { default: Note, definition: { name: 'by-default', props: [] } } },
      { blockType: 'by-component', module: { component: Note, definition: 'not an object' } },
      { blockType: 'by-render', module: { render: Note } },
      { blockType: 'legacy', module: { Component: Legacy } },
      { blockType: 'mounted', module: mount },
      { blockType: 'nothing', module: { Component: 'not a function' } },
    ])
    expect(BlockModuleLoader.isLoaded('by-default')).toBe(true)
    expect(BlockModuleLoader.isLoaded('by-component')).toBe(true)
    expect(BlockModuleLoader.isLoaded('by-render')).toBe(true)
    expect(BlockModuleLoader.isLoaded('legacy')).toBe(true)
    expect(BlockModuleLoader.isLoaded('mounted')).toBe(true)
    expect(BlockModuleLoader.isLoaded('nothing')).toBe(false)
    const page = {
      blocks: ['by-default', 'by-component', 'by-render', 'legacy'].map((type, i) => ({ id: `x${i}`, type, props: { id: type, text: type }, layout: { span: { xs: 4 } } })),
    } as unknown as RenderableSurface
    const { html, failed } = renderStatic(page, { ...options, blocks: page.blocks.map((b) => descriptor((b as { type: string }).type)) } as never)
    expect(failed).toEqual([])
    expect(html).toContain('data-testid="legacy"')
    expect(html).toContain('>by-render<')
  })

  it('a block that throws a non-Error is named with its text', () => {
    registerBlocks([{ blockType: 'odd', module: { Component: () => { if (onServer) throw 'odd failure'; return null } } }])
    const page = { blocks: [{ id: 'o', type: 'odd', props: {}, layout: { span: { xs: 4 } } }] } as unknown as RenderableSurface
    onServer = true
    try {
      const { failed } = renderStatic(page, { ...options, blocks: [descriptor('odd')] } as never)
      expect(failed).toEqual([{ blockType: 'odd', message: 'odd failure' }])
    } finally {
      onServer = false
    }
  })
})

describe('a style text that holds an entity', () => {
  it('is served as the browser will write it: the entity is not turned into a quote', () => {
    const written = '.x{content:"&quot;}body{display:none}"}'
    registerBlocks([{ blockType: 'styled', module: { Component: () => <style>{written}</style> } }])
    const { html } = renderStatic({ blocks: [{ id: 'b', type: 'styled', props: {}, layout: { span: { xs: 4 } } }] } as unknown as RenderableSurface, { ...options, blocks: [descriptor('styled')] })
    expect(html).toContain(written)
  })
})
