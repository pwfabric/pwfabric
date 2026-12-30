/**
 * What an environment gives `mountApp`: where the app's files, blocks, session and address come from,
 * and what it wants told. Nothing here is read from `window`, `document` or `location` by the app.
 *
 * @module @pwfabric/runner/host-types
 */
import type { AppInteraction } from '@pwfabric/contracts'
import type { InteractionOptions, RegisterInteraction } from './interaction/controller.js'
import type { PreviewBridgeOptions } from './preview-bridge.js'
import type { AuthBridge } from './auth.js'
import type { BlockRegistry } from './block-registry.js'
import type { AddressAdapter } from './address-adapters.js'
import type { HostAppearance } from './color-scheme.js'
import type { RouterHandle, RouterLocales } from './router.js'
import type { PwappEngineManifest } from './types.js'

/** The app's definition files (`project.json`, receipts, …), read by path relative to the app's `pwpack/`. */
export interface AppSource {
  /** The JSON file at `path`; rejects when it cannot be had. `headers` carry a door credential, when the app has one. */
  read<T = unknown>(path: string, headers?: Record<string, string>): Promise<T>
}

/** Builds the router of a page-owning app (a standalone page: `location` and `history`). */
export type RouterFactory = (input: {
  readonly pages: readonly string[]
  readonly entry: string
  readonly locales: RouterLocales | undefined
  readonly root: HTMLElement
}) => RouterHandle

/** The document-level things only a page-owning environment may write; a hosted app has none of them. */
export interface PageOwner {
  readonly document: Document
  /** `previewBridge` and the sign-in redirect belong to the page too. */
  readonly previewBridge?: PreviewBridgeOptions
}

/** Links between sibling apps (`app:<appId>/<page>`): how a host addresses another app. */
export interface AppLinks {
  /** The href a link to `address` (`/page?q`) of app `appId` carries. */
  href(appId: string, address: string): string
  /** The sibling app and address an href names, or null when it is not a link to another app. */
  resolve(href: string): { readonly appId: string; readonly address: string } | null
  /** Takes the host to that address of that app. */
  go(appId: string, address: string): void
}

export interface MountAppOptions {
  readonly authorizeBlock?: import('./types.js').RunAppOptions['authorizeBlock']
  readonly authorizeEngine?: (entry: PwappEngineManifest[number]) => boolean
  /**
   * Whether a token of {@link session} may be sent to `address` (absolute). `resource` is the resource the token is
   * for (undefined: the session's own). Asked for every address the app's files name: a connection's host, `apiBase`,
   * a connection's `resource`, the source of `edit-policy.json`. Refused: the request carries no token, and one of a
   * connection or an app file is not sent. Absent: every declared address, for an app whose files the host trusts.
   */
  readonly authorizeTokenAddress?: (address: string, resource?: string) => boolean
  /**
   * The capability modules the app uses (`capabilities/manifest.json`, 5.0),
   * loaded and verified before the first page is drawn. Absent: none.
   */
  readonly capabilities?: () => Promise<readonly import('@pwfabric/contracts').CapabilityModuleDescriptor[] | null>
  /** Opt-in interaction API. Omit for unchanged behavior. */
  readonly interaction?: InteractionOptions
  /** The element the app draws into. Its theme, page attributes and chrome live inside it. */
  readonly target: HTMLElement
  readonly source: AppSource
  readonly blocks: BlockRegistry
  /** The declared connector engines (data only for a hosted app); `null`: none. */
  readonly engines: () => Promise<PwappEngineManifest | null>
  /** An adapter (hosted) or a router factory (standalone page). */
  readonly address: AddressAdapter | RouterFactory
  /** The host's session. Absent: the app signs in by itself (standalone only). */
  readonly session?: AuthBridge
  /** The renderer (`embed.js`) address. */
  readonly renderer: string
  readonly version?: string | number
  /**
   * What the app's browser storage is kept under, for a host that opens several apps on one origin: two of them may
   * carry the same `project.id`. Give the same name for the same app each time. Absent: `project.id`.
   */
  readonly storageScope?: string
  /** The colour scheme the host chooses for this app (light, dark, system); the app's own choice is then ignored. */
  readonly appearance?: HostAppearance
  /** Opaque services the embedding environment gives the blocks of this instance (`hostOf(el).services`). */
  readonly services?: Readonly<Record<string, unknown>>
  /** The document title the page asks for (the app's title and the page's), for a host to show. */
  readonly onTitle?: (title: string) => void
  /** Called with the app-relative address after every navigation inside the app. */
  readonly onNavigate?: (address: string) => void
  readonly onError?: (error: unknown) => void
  /** How links to sibling apps are addressed. Absent: `navigation.json` `apps` (base addresses), else such links stay inert. */
  readonly appLinks?: AppLinks
  /** Present only for a page-owning app (`runApp`): the document the app may write. */
  readonly page?: PageOwner
}

export interface AppInstance {
  readonly interaction?: AppInteraction
  /** Trusted host-only registration; not an agent tool. */
  readonly registerInteraction?: RegisterInteraction
  /** A unique id of this instance (`data-pw-app` on the target). */
  readonly id: string
  /** Takes the app off the page: listeners, timers, host registry entry; empties the target. */
  unmount(): void
}
