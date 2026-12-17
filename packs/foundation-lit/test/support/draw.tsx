/**
 * Draws blocks THROUGH THE ENGINE'S RENDERER, as a page does.
 *
 * A Lit block is never called directly here: each block module goes through
 * `componentFromMount(module)` into a `SurfaceRenderer` registry, so what the
 * tests see is what the engine hosts (the wrapper, the `data-pw-mount` host,
 * `ctx.word`, `ctx.emit`, `ctx.placeChildren`). The same receipt can be drawn
 * with foundation's React blocks (`react: true`) for a parity check.
 *
 * Props are applied from the manifests first (defaults, coercion), as the
 * runtime applies them before a block renders on a page.
 */
import './dom-setup.js'
import * as React from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { AppLocaleContext, AppMessagesContext, BlockSurfaceRenderer as SurfaceRenderer, componentFromMount, isMountModule, type MountModule } from '@pwfabric/runtime'
import { DEFAULT_BLOCK_LAYOUT, type Block } from '@pwfabric/core'
import { applied } from '../../../test-support/applied-props.js'
import { TEST_APP_WORDS } from '../../../test-support/app-words.js'

type Registry = Record<string, unknown>

/** The block name (manifest `name`, the type a receipt writes) of a component path. */
function nameOf(path: string): string {
  const m = /blocks\/[^/]+\/([^/]+)\/component\.tsx$/.exec(path)
  if (!m) throw new Error(`not a block component path: ${path}`)
  return m[1] as string
}

const litModules = import.meta.glob('../../atoms/blocks/*/*/component.tsx', { eager: true }) as Record<string, Record<string, unknown>>
const reactModules = import.meta.glob('../../../foundation/atoms/blocks/*/*/component.tsx', { eager: true }) as Record<string, Record<string, unknown>>

export const LIT: Registry = {}
for (const [path, mod] of Object.entries(litModules)) {
  if (!isMountModule(mod)) throw new Error(`${path} is not a mount block (it exports no mount, or a Component)`)
  LIT[nameOf(path)] = componentFromMount(mod as unknown as MountModule)
}

/** foundation's React component for every block foundation-lit ports. */
export const REACT: Registry = {}
for (const [path, mod] of Object.entries(reactModules)) {
  const name = nameOf(path)
  if (!(name in LIT)) continue
  const component = Object.entries(mod).find(([k, v]) => /Block$/.test(k) && typeof v === 'function')?.[1]
  if (!component) throw new Error(`no *Block export in ${path}`)
  REACT[name] = component
}

/** A receipt block, as a test writes it: `{ id, type, props, children }`. */
export interface Placed {
  readonly id: string
  readonly type: string
  readonly props?: Record<string, unknown>
  readonly children?: readonly Placed[]
  readonly layout?: Record<string, unknown>
  readonly style?: Record<string, unknown>
}

function toBlock(b: Placed): Block {
  return {
    id: b.id,
    type: b.type,
    layout: (b.layout ?? DEFAULT_BLOCK_LAYOUT) as Block['layout'],
    props: applied(b.type, b.props ?? {}),
    ...(b.style ? { style: b.style } : {}),
    ...(b.children ? { children: b.children.map(toBlock) } : {}),
  } as Block
}

export interface DrawOptions {
  /** foundation's React blocks instead of the Lit ones. */
  readonly react?: boolean
  readonly onEvent?: (e: { type: string; blockId?: string; payload?: unknown }) => void
  /** The app's words; default the stand-in app's (test-support/app-words.ts). */
  readonly words?: Readonly<Record<string, string>>
  readonly locale?: string
  readonly inert?: boolean
  readonly viewport?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  /** Another registry merged over the chosen one (a stand-in child block). */
  readonly extra?: Registry
}

/** The element tree a draw() renders (for rerender). */
export function page(blocks: readonly Placed[], o: DrawOptions = {}): React.ReactElement {
  const components = { ...(o.react ? REACT : LIT), ...(o.extra ?? {}) }
  return (
    <AppMessagesContext.Provider value={o.words ?? TEST_APP_WORDS}>
      <AppLocaleContext.Provider value={o.locale}>
        <SurfaceRenderer
          surface={{ id: 'test', blocks: blocks.map(toBlock) }}
          components={components as never}
          {...(o.onEvent ? { onEvent: o.onEvent as never } : {})}
          {...(o.inert ? { interactionMode: 'inert' as const } : {})}
          {...(o.locale ? { locale: o.locale } : {})}
          {...(o.viewport ? { viewport: o.viewport } : {})}
        />
      </AppLocaleContext.Provider>
    </AppMessagesContext.Provider>
  )
}

export interface Drawn extends RenderResult {
  /** Every event the page's blocks sent, in order. */
  readonly events: { type: string; blockId?: string; payload?: unknown }[]
  /** Draws new blocks into the same page (props change: Lit blocks update in place). */
  redraw(blocks: readonly Placed[]): void
}

/** Draws `blocks` on a test page through the engine's renderer. */
export function draw(blocks: readonly Placed[] | Placed, o: DrawOptions = {}): Drawn {
  const list = Array.isArray(blocks) ? blocks : [blocks as Placed]
  const events: Drawn['events'] = []
  const opts = { ...o, onEvent: (e: { type: string; blockId?: string; payload?: unknown }) => { events.push(e); o.onEvent?.(e) } }
  const result = render(page(list, opts))
  return Object.assign(result, {
    events,
    redraw: (next: readonly Placed[]) => result.rerender(page(next, opts)),
  })
}

/** The block's own root element (inside the wrapper and the mount host). */
export function rootOf(container: HTMLElement, id: string): HTMLElement {
  const own = container.querySelector(`[id="${id}"]`) ?? container.querySelector(`[data-block-id="${id}"]:not([data-block-wrapper]):not([data-pw-mount])`)
  if (!own) throw new Error(`no block "${id}" drawn`)
  return own as HTMLElement
}
