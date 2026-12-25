/**
 * The static first paint: a page rendered to HTML outside a browser.
 *
 * `pwf build` writes each page's first frame into the shell (pwapp-format
 * §2.5), so a visitor sees the page before any script has run, and the
 * renderer then HYDRATES that HTML instead of drawing it again. Hydration
 * only works when the HTML is exactly what the renderer's first render in
 * the browser produces, so this module is built from the very sources of
 * `embed.js` — the same React, the same runtime, the same
 * `createSurfaceElement` — into `dist/static.js`, a script the build
 * evaluates in an isolated context (one context per build: the block loader
 * is a singleton, and one app's blocks must not reach another's render).
 *
 * The first frame is what the browser draws before anything arrives: the
 * receipt's own content and static sources, every fetched source loading
 * (one settled without a request — idle, or needing a session — settled), no
 * visitor signed in, nothing read from the address. Nothing is fetched here.
 *
 * A block whose render needs a browser (it reads `window` or `document`
 * while rendering) throws; its boundary (runtime BlockErrorBoundary) leaves
 * it to the browser, and {@link renderStatic} names it in `failed` so the
 * build can say which block broke the rule "render is pure; browser APIs
 * only in effects".
 *
 * @module @pwfabric/runner/embed/static-render
 */

// The page's globals first: the same seeding `embed.js` does, so a block's
// imports resolve to this bundle's React and runtime.
import './embed-global.js'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { BlockModuleLoader, componentFromMount, inlineMountChildrenOf, isMountModule, registerCapability } from '@pwfabric/runtime'
import type { CapabilityModule } from '@pwfabric/contracts'
import type { BlockDefinition } from '@pwfabric/core'
import type { RenderableSurface } from '@pwfabric/runtime'
import { createSurfaceElement } from './render-core.js'
import { fatCoreOptions } from './fat.js'
import { fatOptionsOf, type EmbedOptions } from './index.js'

/** A block module the host evaluated: its component and definition, by block type. */
export interface StaticBlock {
  readonly blockType: string
  /** The module's exports (`Component` + `definition`, the bundle wrapper's names). */
  readonly module: Readonly<Record<string, unknown>>
}

/** A block that could not be rendered outside a browser. */
export interface StaticRenderFailure {
  readonly blockType: string
  readonly message: string
}

export interface StaticRenderResult {
  /** The page's HTML, to be placed in the render root (`#pw-root`). */
  readonly html: string
  /** Every block type whose render threw, once each; the browser draws those. */
  readonly failed: readonly StaticRenderFailure[]
}

let failures = new Map<string, string>()

/**
 * Block types left out of the page's HTML: an empty place the browser fills.
 * React never needs it (a throw inside the block's `<Suspense>` already leaves
 * a client-rendered boundary); a string renderer with no such boundary
 * (preact-render-to-string) throws the whole page, so the page is written
 * again without the block that threw.
 */
let leftOut = new Set<string>()

/**
 * The component, called through a function that records a throw against its
 * block type. Calling the component from inside another function component
 * keeps its hooks where they were; the markup is the component's own.
 */
function recording(blockType: string, component: unknown): unknown {
  if (typeof component !== 'function') return component
  const Component = component as (props: unknown) => React.ReactNode
  // A class component cannot be called; it is rendered as it is.
  if ((Component as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) return component
  const wrapped = (props: unknown): React.ReactNode => {
    if (leftOut.has(blockType)) return null
    try {
      return Component(props)
    } catch (err) {
      if (!failures.has(blockType)) failures.set(blockType, err instanceof Error ? err.message : String(err))
      throw err
    }
  }
  // What the renderer reads off the component (its declared sizing).
  Object.assign(wrapped, Component)
  return wrapped
}

/** Puts each capability module on the page (5.0), so the first frame's expressions can call its helpers. */
export function registerCapabilities(list: readonly { readonly namespace: string; readonly module: Record<string, unknown> }[]): void {
  for (const { namespace, module } of list) {
    try {
      registerCapability(namespace, module as CapabilityModule)
    } catch {
      // A namespace the build refused never reaches here.
    }
  }
}

/** Puts each block module in the block loader, as a browser that loaded it would. */
export function registerBlocks(blocks: readonly StaticBlock[]): void {
  for (const { blockType, module } of blocks) {
    // A framework-neutral block (`mount`) draws its first frame from `html()`.
    const component = isMountModule(module) ? componentFromMount(module) : module['Component'] ?? module['default'] ?? module['component'] ?? module['render']
    if (typeof component !== 'function') continue
    const definition = module['definition']
    BlockModuleLoader.register(blockType, {
      Component: recording(blockType, component) as Parameters<typeof BlockModuleLoader.register>[1]['Component'],
      definition: definition && typeof definition === 'object' ? (definition as BlockDefinition) : null,
    })
  }
}

/**
 * A stylesheet's text as written. `<style>` is raw text to the HTML parser:
 * an entity in it is not decoded, so `[aria-disabled=&quot;true&quot;]` is a
 * selector that matches nothing. React writes the text as it is; a string
 * renderer that escapes it (preact-render-to-string) is undone here. `&lt;`
 * stays escaped, so no text can close the element early.
 */
export function rawStyleText(html: string): string {
  return html.replace(/(<style\b[^>]*>)([^<]*)(<\/style>)/g, (_m, open: string, css: string, close: string) =>
    open + css.replace(/&quot;|&#39;|&#x27;|&gt;|&amp;/g, (e) => ({ '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&gt;': '>', '&amp;': '&' })[e] as string) + close
  )
}

let escapesStyles: boolean | undefined

/**
 * Whether this renderer escapes a `<style>`'s text. React does not, and its text
 * is left as it is: an entity in it (`content: "&quot;"`) is the author's own.
 */
function rendererEscapesStyles(): boolean {
  escapesStyles ??= renderToString(React.createElement('style', null, '"')).includes('&')
  return escapesStyles
}

/**
 * The page's first frame as HTML. `surface` and `options` are what the
 * browser's first render is handed (`PWFabric.render(target, { surface },
 * options)` — the runner builds both from the same functions, first-frame.ts),
 * and they go through the same translation; the blocks must have been
 * registered.
 */
export function renderStatic(surface: RenderableSurface, options: EmbedOptions): StaticRenderResult {
  failures = new Map()
  // React reports a boundary it left to the client on the console; the
  // failure is reported once, by block type, in `failed`.
  const error = console.error
  console.error = (): void => {}
  leftOut = new Set()
  let html: string
  try {
    const write = (): string => inlineMountChildrenOf(() => renderToString(createSurfaceElement(fatCoreOptions(fatOptionsOf(surface, options)))))
    for (;;) {
      try {
        html = write()
        break
      } catch (err) {
        // The page threw: written again without each block that did, while that names a new one.
        const before = leftOut.size
        for (const blockType of failures.keys()) leftOut.add(blockType)
        if (leftOut.size === before) throw err
      }
    }
  } finally {
    console.error = error
    leftOut = new Set()
  }
  return { html: rendererEscapesStyles() ? rawStyleText(html) : html, failed: [...failures].map(([blockType, message]) => ({ blockType, message })) }
}
