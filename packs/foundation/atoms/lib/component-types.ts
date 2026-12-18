/**
 * Block Component Types
 *
 * Minimal type definitions for block React components.
 * These types are structurally compatible with @pwfabric/runtime's
 * BlockComponent and BlockComponentRegistry types.
 *
 * @module @pwfabric/runtime/blocks/component-types
 */

import type { ReactNode } from 'react'
import type { Block } from '@pwfabric/contracts'
import type { BreakpointName } from '@pwfabric/core'

// ============================================================
// SURFACE EVENTS (minimal subset used by block components)
// ============================================================

/**
 * Surface event types emitted by block components: `<namespace>:<name>`
 * (`block:click`). Engine 5 drops an event whose type has no colon.
 */
export type BlockSurfaceEventType = `${string}:${string}`

/**
 * Surface event emitted by block components
 */
export interface BlockSurfaceEvent {
  /** Event type */
  readonly type: BlockSurfaceEventType
  /** Block ID that triggered the event */
  readonly blockId: string
  /** Event payload */
  readonly payload?: unknown
  /** Original DOM event (if applicable) */
  readonly originalEvent?: Event
}

// ============================================================
// BLOCK CONTEXT (minimal subset needed by block components)
// ============================================================

/**
 * Minimal block rendering context available to block components.
 * Structurally compatible with @pwfabric/runtime's BlockContext.
 */
export interface BlockComponentContext {
  /** Event handler for block events */
  readonly onEvent?: ((event: BlockSurfaceEvent) => void) | undefined
  /** Current viewport breakpoint */
  readonly viewport?: BreakpointName
  /** Image adapter (optional, runtime-provided) */
  readonly imageAdapter?: unknown
  /** Capabilities (optional, runtime-provided) */
  readonly capabilities?: Map<string, unknown>
  /**
   * Interaction mode. `onEvent` is a pure
   * notification and always fires; `interactionMode` gates real SIDE-EFFECTS.
   * Blocks that perform real navigation or data writes (e.g.
   * `window.location.href`) MUST skip those when `interactionMode === 'inert'`
   * so editor/preview renders don't navigate or mutate. Defaults to `live`.
   */
  readonly interactionMode?: 'live' | 'inert'
  /**
   * The app's locale (BCP 47, `en-GB`): what a block writes numbers, prices
   * and dates in. Absent when the host names none; the visitor's formats then
   * apply. Read here, never off the document.
   */
  readonly locale?: string
  /**
   * An app page's root-relative path (`/webhooks?x=1`) in the host's router
   * form: `#/webhooks?x=1` in hash mode, `<base>/webhooks?x=1` in path mode.
   * A link a block BUILDS itself — a markdown link in a prose prop, a table
   * cell from a `hrefTemplate` — is written through it; an `href`/`*Href` prop
   * has been rewritten by the host already. Absolute URLs, fragments, media
   * links and `""` come back as given. Absent outside a runtime: write the
   * path as given.
   */
  readonly appHref?: (path: string) => string
  /**
   * The visitor's colour scheme: `light`, `dark`, or `system` when none is
   * chosen. `system` in the first frame and the hydrating render (the build
   * knows no visitor); the stored choice arrives in the update right after.
   * Read here, never from storage. Engine 3.5.
   */
  readonly colorScheme?: 'light' | 'dark' | 'system'
  /** Records the visitor's colour scheme; a host without a store ignores it. Engine 3.5. */
  readonly setColorScheme?: (scheme: 'light' | 'dark' | 'system') => void
  /** The app's locales in order (`[locale]` for a single-language app). Engine 3.5. */
  readonly locales?: readonly string[]
  /**
   * The app's own icons (`app/icons/<name>.svg`, sanitised by the build):
   * name → the drawing's elements, the shape of ICON_PATHS. A block that
   * takes an icon name reads them first (`iconOf`). Engine 3.5.
   */
  readonly icons?: Readonly<Record<string, readonly string[]>>
  /**
   * The current page's address in every locale, `{ <lang>: address }`, written
   * as a link to it is (`<base>de/preise/`). Engine 3.5.
   */
  readonly alternates?: Readonly<Record<string, string>>
  /**
   * The consent categories the app's `scripts` name, each once, in
   * declaration order (envelope §2.2). Empty in the first frame.
   */
  readonly consentCategories?: readonly string[]
  /**
   * The visitor's answers so far, `{ <category>: true | false }`; a category
   * not answered is absent. `{}` in the first frame and the hydrating render;
   * the stored answers arrive in the update after hydration.
   */
  readonly consent?: Readonly<Record<string, boolean>>
  /** Records answers, merged over the previous ones; a category not in consentCategories is ignored. */
  readonly setConsent?: (answers: Readonly<Record<string, boolean>>) => void
}

// ============================================================
// BLOCK COMPONENT TYPES
// ============================================================

/**
 * Props passed to block components
 */
export interface BlockComponentProps<T = Record<string, unknown>> {
  /** Block instance */
  readonly block: Block
  /** Resolved props (validated and defaulted) */
  readonly props: T
  /** Rendered children (for container blocks) */
  readonly children?: ReactNode
  /** Block context */
  readonly context: BlockComponentContext
}

/**
 * Block component type
 */
export type BlockComponent<T = Record<string, unknown>> = (
  props: BlockComponentProps<T>
) => ReactNode

/**
 * Block component registry — maps block type strings to React component implementations
 */
export type BlockComponentRegistry = Record<string, BlockComponent>
