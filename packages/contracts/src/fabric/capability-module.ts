/**
 * The capability module (PWFabric 5.0): reusable functions a pack offers an
 * app, with no view of their own.
 *
 * A capability atom (`atoms/capabilities/<name>/handler.ts` +
 * `manifest.json`) names a `namespace` and exports:
 *
 * - `helpers`: pure, synchronous functions the app calls in an expression as
 *   `{{<namespace>.<helper>(…)}}` (formatting, validation, small sums). They
 *   run while a page is drawn, the static first paint included: no DOM, no
 *   network, no state.
 * - `actions`: functions a behavior or a block's action runs with
 *   `{ "type": "capability", "capability": "<namespace>", "action": "<name>",
 *   "input": { … } }` (an export, a QR code, a call to a host service). They
 *   may be async; their JSON result reaches `onSuccess` as `result`.
 *
 *   export const helpers = { format: (iban: unknown) => … }
 *   export const actions = { validate: async (input, ctx) => ({ valid: true }) }
 *
 * The manifest declares the same names (`helpers`, `actions`), so a builder
 * and a validator know them without running the module.
 *
 * @module @pwfabric/contracts/fabric/capability-module
 */

/** What an action gets besides its input. */
export interface CapabilityActionContext {
  /** Aborted when the page that started the action goes away. */
  readonly signal: AbortSignal
  /** The app's locale for this page (BCP 47), when it has one. */
  readonly locale?: string
  /** `false` on an inert page (editor, preview): an action must not write or send then. */
  readonly interactive: boolean
}

/** A capability's expression helper. */
export type CapabilityHelper = (...args: unknown[]) => unknown

/** A capability's action: input in, a JSON value (or nothing) out. */
export type CapabilityAction = (input: Readonly<Record<string, unknown>>, ctx: CapabilityActionContext) => unknown

/** What a compiled capability module exports. */
export interface CapabilityModule {
  readonly helpers?: Readonly<Record<string, CapabilityHelper>>
  readonly actions?: Readonly<Record<string, CapabilityAction>>
}

/** A capability's namespace: what an app writes before the dot. */
export const CAPABILITY_NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/
/** A helper's or an action's name. */
export const CAPABILITY_MEMBER_PATTERN = /^[a-z][A-Za-z0-9_]{0,63}$/

/** One capability module the build ships (`capabilities/manifest.json`). */
export interface CapabilityModuleDescriptor {
  readonly namespace: string
  readonly moduleUrl: string
  /** SHA-256 hex of the module's bytes; the runner verifies it before evaluating the module. */
  readonly integrity: string
  readonly helpers: readonly string[]
  readonly actions: readonly string[]
  /** The build's execution decision (see `decideExecution`). */
  readonly execution?: { readonly mode: 'trusted' | 'isolated'; readonly profile: import('./isolation.js').ExecutionProfile }
}
