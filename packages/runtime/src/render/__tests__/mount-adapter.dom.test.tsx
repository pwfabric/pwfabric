// @vitest-environment jsdom
/**
 * A framework-neutral block (`mount`) under the React renderer: the engine
 * hands it an element, tells it about new props, and takes it off the page.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { render, cleanup, act } from '@testing-library/react'
import type { Block } from '@pwfabric/core'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { BlockMountContext } from '@pwfabric/contracts'
import { SurfaceRenderer } from '../renderer.js'
import type { BlockComponentRegistry, RenderableSurface } from '../types.js'
import { AppMessagesContext } from '../app-messages.js'
import { componentFromMount, isMountModule } from '../mount-adapter.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const counter = (props: Record<string, unknown>): Block => ({ id: 'c1', type: 'counter', layout: DEFAULT_BLOCK_LAYOUT, props })
const surface = (props: Record<string, unknown>): RenderableSurface => ({ blocks: [counter(props)] })

function counterModule(log: string[]) {
  return {
    sizing: 'intrinsic' as const,
    html: (props: Readonly<Record<string, unknown>>) => `<output>${String(props['start'] ?? 0)}</output>`,
    mount: (el: HTMLElement, props: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => {
      log.push(`mount ${String(props['start'])} ${ctx.blockId} interactive=${ctx.interactive}`)
      const button = document.createElement('button')
      button.textContent = `${ctx.word('ui.counter.label')} ${String(props['start'])}`
      button.addEventListener('click', () => ctx.emit('block:click', { start: props['start'] }), { signal: ctx.signal })
      el.replaceChildren(button)
      ctx.signal.addEventListener('abort', () => log.push('aborted'))
      return {
        update: (next: Readonly<Record<string, unknown>>) => {
          log.push(`update ${String(next['start'])}`)
          button.textContent = `${ctx.word('ui.counter.label')} ${String(next['start'])}`
        },
        unmount: () => log.push('unmount'),
      }
    },
  }
}

// One component per log, as a loaded module is one component for the page.
const registries = new WeakMap<string[], Partial<BlockComponentRegistry>>()
function draw(props: Record<string, unknown>, log: string[], onEvent?: (e: unknown) => void, inert = false) {
  let components = registries.get(log)
  if (!components) {
    components = { counter: componentFromMount(counterModule(log)) } as Partial<BlockComponentRegistry>
    registries.set(log, components)
  }
  return (
    <AppMessagesContext.Provider value={{ 'ui.counter.label': 'Count' }}>
      <SurfaceRenderer surface={surface(props)} components={components as BlockComponentRegistry} {...(onEvent ? { onEvent } : {})} {...(inert ? { interactionMode: 'inert' as const } : {})} />
    </AppMessagesContext.Provider>
  )
}

describe('a mount block in the renderer', () => {
  it('is told apart from a React block', () => {
    expect(isMountModule({ mount: () => {} })).toBe(true)
    expect(isMountModule({ mount: () => {}, Component: () => null })).toBe(false)
    expect(isMountModule({ Component: () => null })).toBe(false)
  })

  it('draws its first frame from html() without a DOM', () => {
    const html = renderToStaticMarkup(draw({ start: 4 }, []))
    expect(html).toContain('data-pw-mount=""')
    expect(html).toContain('<output>4</output>')
  })

  it('mounts into its own element, reads the app words, and sends namespaced events', () => {
    const log: string[] = []
    const onEvent = vi.fn()
    const { container } = render(draw({ start: 1 }, log, onEvent))
    const host = container.querySelector('[data-pw-mount]') as HTMLElement
    expect(host.getAttribute('data-block-id')).toBe('c1')
    expect(host.textContent).toBe('Count 1')
    expect(log).toEqual(['mount 1 c1 interactive=true'])
    act(() => (host.querySelector('button') as HTMLButtonElement).click())
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'block:click', blockId: 'c1', payload: { start: 1 } }))
  })

  it('updates in place when the props change, and leaves cleanly', () => {
    const log: string[] = []
    const { rerender, unmount, container } = render(draw({ start: 1 }, log))
    rerender(draw({ start: 2 }, log))
    expect(container.querySelector('[data-pw-mount]')?.textContent).toBe('Count 2')
    expect(log).toEqual(['mount 1 c1 interactive=true', 'update 2'])
    unmount()
    // The signal is aborted before unmount() runs.
    expect(log.slice(2)).toEqual(['aborted', 'unmount'])
  })

  it('mounts again when the block has no update()', () => {
    const log: string[] = []
    const mod = { mount: (el: HTMLElement, props: Readonly<Record<string, unknown>>) => { log.push(`mount ${String(props['n'])}`); el.textContent = String(props['n']) } }
    const components = { counter: componentFromMount(mod) } as Partial<BlockComponentRegistry>
    const view = (n: number) => <SurfaceRenderer surface={surface({ n })} components={components as BlockComponentRegistry} />
    const { rerender, container } = render(view(1))
    rerender(view(2))
    expect(log).toEqual(['mount 1', 'mount 2'])
    expect(container.querySelector('[data-pw-mount]')?.textContent).toBe('2')
  })

  it('props equal by value (a source asked again) neither update nor mount again (5.3)', () => {
    const log: string[] = []
    const { rerender } = render(draw({ start: 1, rows: [{ id: 'a' }] }, log))
    rerender(draw({ start: 1, rows: [{ id: 'a' }] }, log))
    expect(log).toEqual(['mount 1 c1 interactive=true'])
    const log2: string[] = []
    const mod = { mount: (el: HTMLElement, props: Readonly<Record<string, unknown>>) => { log2.push(`mount ${String(props['n'])}`); el.textContent = String(props['n']) } }
    const components = { counter: componentFromMount(mod) } as Partial<BlockComponentRegistry>
    const view = (rows: unknown) => <SurfaceRenderer surface={surface({ n: 1, rows })} components={components as BlockComponentRegistry} />
    const r = render(view([{ id: 'a' }]))
    r.rerender(view([{ id: 'a' }]))
    expect(log2).toEqual(['mount 1'])
  })

  it('a page change mounts the page\'s own blocks fresh; a layout block lives on; a query change keeps them (5.3)', () => {
    const log: string[] = []
    const mod = { mount: (el: HTMLElement, props: Readonly<Record<string, unknown>>) => { log.push(`mount ${String(props['n'])}`); el.textContent = String(props['n']); return { update: () => { log.push('update') } } } }
    const components = { clock: componentFromMount(mod), bar: componentFromMount({ mount: () => { log.push('bar') } }) } as Partial<BlockComponentRegistry>
    const page = (pageOf: string, n: number): RenderableSurface => ({
      blocks: [
        { id: 'bar', type: 'bar', layout: DEFAULT_BLOCK_LAYOUT, props: {} },
        { id: 'clock', type: 'clock', layout: DEFAULT_BLOCK_LAYOUT, props: { n }, pageOf } as Block,
      ],
    })
    const view = (s: RenderableSurface) => <SurfaceRenderer surface={s} components={components as BlockComponentRegistry} />
    const r = render(view(page('one', 1)))
    r.rerender(view(page('one', 2))) // same page, other value: update
    r.rerender(view(page('two', 3))) // another page: mounted fresh
    expect(log).toEqual(['bar', 'mount 1', 'update', 'mount 3'])
  })

  it('tells the block when the page is inert', () => {
    const log: string[] = []
    render(draw({ start: 1 }, log, undefined, true))
    expect(log[0]).toContain('interactive=false')
  })

  it('a 4.x event name is said, not sent', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onEvent = vi.fn()
    let emit!: BlockMountContext['emit']
    const mod = { mount: (_el: HTMLElement, _p: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => { emit = ctx.emit } }
    const components = { counter: componentFromMount(mod) } as Partial<BlockComponentRegistry>
    render(<SurfaceRenderer surface={surface({})} components={components as BlockComponentRegistry} onEvent={onEvent} />)
    emit('tap' as never)
    expect(onEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })

  it('a block whose mount throws leaves the rest of the page drawn', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const mod = { mount: () => { throw new Error('boom') } }
    const components = { counter: componentFromMount(mod) } as Partial<BlockComponentRegistry>
    const { container } = render(<SurfaceRenderer surface={surface({})} components={components as BlockComponentRegistry} />)
    expect(container.querySelector('[data-pw-mount]')).not.toBeNull()
    expect(error.mock.calls.some((c) => String(c[0]).includes('mount() failed'))).toBe(true)
  })
})

describe('a mount block that takes child blocks', () => {
  const panel = {
    mount: (el: HTMLElement, props: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => {
      el.innerHTML = `<section><h2></h2><div data-slot></div></section>`
      ;(el.querySelector('h2') as HTMLElement).textContent = String(props['title'] ?? '')
      ctx.placeChildren(el.querySelector('[data-slot]'))
      return { update: (next: Readonly<Record<string, unknown>>) => { (el.querySelector('h2') as HTMLElement).textContent = String(next['title'] ?? '') } }
    },
  }
  const text = (({ props }: { props: Record<string, unknown> }) => <p data-child>{String(props['content'] ?? '')}</p>) as never
  const components = { panel: componentFromMount(panel), text } as Partial<BlockComponentRegistry>
  const view = (title: string, content: string) => (
    <SurfaceRenderer
      surface={{ blocks: [{ id: 'p', type: 'panel', layout: DEFAULT_BLOCK_LAYOUT, props: { title }, children: [{ id: 't', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content } }] }] }}
      components={components as BlockComponentRegistry}
    />
  )

  it('draws its children into the element it names, and keeps them there across updates', () => {
    const { container, rerender } = render(view('Panel', 'first'))
    const slot = container.querySelector('[data-pw-mount] [data-slot]') as HTMLElement
    expect(slot.querySelector('[data-child]')?.textContent).toBe('first')
    rerender(view('Panel 2', 'second'))
    expect(container.querySelector('h2')?.textContent).toBe('Panel 2')
    expect(container.querySelector('[data-pw-mount] [data-slot] [data-child]')?.textContent).toBe('second')
  })
})

describe('a mount container hydrating its first frame', () => {
  it('takes over the static markup without a mismatch, and its live children replace the static copy', async () => {
    const { hydrateRoot } = await import('react-dom/client')
    const panelHtml = (props: Readonly<Record<string, unknown>>) => `<section><h2>${String(props['title'])}</h2><pw-children></pw-children></section>`
    const panel = componentFromMount({
      html: panelHtml,
      mount: (el: HTMLElement, _props: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => {
        // Take over the first frame as it is, and name its place for the children.
        ctx.placeChildren(el.querySelector('pw-children'))
      },
    })
    const text = (({ props }: { props: Record<string, unknown> }) => <p data-child>{String(props['content'] ?? '')}</p>) as never
    const components = { panel, text } as Partial<BlockComponentRegistry>
    const tree = (
      <SurfaceRenderer
        surface={{ blocks: [{ id: 'p', type: 'panel', layout: DEFAULT_BLOCK_LAYOUT, props: { title: 'T' }, children: [{ id: 't', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content: 'live' } }] }] }}
        components={components as BlockComponentRegistry}
      />
    )
    // What the static paint writes (the server tree, children moved into place):
    // the client's own render of the tree, with the static children inside the block's element.
    const host = document.createElement('div')
    document.body.appendChild(host)
    const { renderToString } = await import('react-dom/server')
    host.innerHTML = renderToString(tree).replace('<pw-children data-pw-for="p"></pw-children>', '<pw-children data-pw-for="p"><p data-child="">live</p></pw-children>')
    expect(host.querySelectorAll('[data-child]')).toHaveLength(1)
    const recoverable = vi.fn()
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => { root = hydrateRoot(host, tree, { onRecoverableError: recoverable }) })
    expect(recoverable).not.toHaveBeenCalled()
    const children = host.querySelectorAll('[data-pw-mount] pw-children [data-child]')
    expect(children).toHaveLength(1)
    expect(children[0]?.textContent).toBe('live')
    act(() => root.unmount())
    host.remove()
  })
})

describe('the mount context, complete (5.0)', () => {
  it('sends an event once, through the page bus, and names a part', () => {
    const onEvent = vi.fn()
    let emit!: BlockMountContext['emit']
    const mod = { mount: (_el: HTMLElement, _p: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => { emit = ctx.emit } }
    const components = { counter: componentFromMount(mod) } as Partial<BlockComponentRegistry>
    render(<SurfaceRenderer surface={surface({})} components={components as BlockComponentRegistry} onEvent={onEvent} />)
    act(() => emit('block:click', { n: 1 }))
    act(() => emit('form:submit', { values: {} }, { part: 'secondary' }))
    expect(onEvent).toHaveBeenCalledTimes(2)
    expect(onEvent.mock.calls[0]?.[0]).toMatchObject({ type: 'block:click', blockId: 'c1', payload: { n: 1 } })
    expect(onEvent.mock.calls[1]?.[0]).toMatchObject({ type: 'form:submit', blockId: 'c1-secondary' })
  })

  it('hands the block its children one by one, its style, the app icons and the viewport', () => {
    let seen!: BlockMountContext
    const tabs = componentFromMount({
      mount: (el: HTMLElement, _p: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => {
        seen = ctx
        el.innerHTML = '<div data-a></div><div data-b></div>'
        ctx.placeChildren(el.querySelector('[data-a]'), 0)
        ctx.placeChildren(el.querySelector('[data-b]'), 1)
      },
    })
    const text = (({ props }: { props: Record<string, unknown> }) => <p data-child>{String(props['content'])}</p>) as never
    const components = { tabs, text } as Partial<BlockComponentRegistry>
    const { container } = render(
      <SurfaceRenderer
        surface={{ blocks: [{ id: 't', type: 'tabs', layout: DEFAULT_BLOCK_LAYOUT, props: {}, style: { color: 'red' }, children: [
          { id: 'one', type: 'text', layout: { ...DEFAULT_BLOCK_LAYOUT, span: 6 }, props: { content: 'first' } },
          { id: 'two', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content: 'second' } },
        ] }] } as never}
        components={components as BlockComponentRegistry}
        icons={{ star: ['M0 0'] }}
      />
    )
    expect(container.querySelector('[data-a] [data-child]')?.textContent).toBe('first')
    expect(container.querySelector('[data-b] [data-child]')?.textContent).toBe('second')
    expect(seen.children.map((c) => [c.id, c.type])).toEqual([['one', 'text'], ['two', 'text']])
    expect(seen.children[0]?.layout).toMatchObject({ span: 6 })
    expect(seen.style).toMatchObject({ color: 'red' })
    expect(seen.icons).toMatchObject({ star: ['M0 0'] })
    expect(typeof seen.viewport === 'string' || seen.viewport === undefined).toBe(true)
  })

  it('makes the block element a contents box, so layout rules reach the block root', () => {
    const { container } = render(draw({ start: 1 }, []))
    expect(container.innerHTML).toContain('[data-pw-surface] [data-pw-mount]{display:contents}')
  })
})
