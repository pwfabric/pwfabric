/**
 * `pwpack.json` — the identity file at the root of a pwpack folder.
 *
 * A pwpack folder is the unit the engine reads: `pwpack.json` at the root,
 * `app/` (an app's own composition) and `atoms/` (reusable parts). This file
 * says which pack the folder is, how it is listed (`name`, `description`,
 * `category`), what it stands on (`engines`, `requires`, and the host theme
 * `tokens` its blocks read), what its publisher allows, where an app starts,
 * and which exact pack builds it was made against.
 *
 * NOT THE DERIVED MANIFEST. {@link PwpackManifest} in ./atom.ts is what a
 * build DERIVES from the folder (`atoms[]`, `contentHash`, `storageRef`); it
 * is never written by hand. `pwpack.json` is the hand-written input. Its
 * `requires` lists the packs this one stands on. Each entry is `{ id, range }`
 * (the shape first-party packs write) or, in older files, a bare pack name.
 * It is not the derived manifest's `{ tokens, packs }` object.
 *
 * TWO VERSIONS, TWO MEANINGS. `version` is the pack's own semver.
 * `formatVersion` is the version of THIS FILE'S CONTRACT and of the folder
 * layout it describes — it changes when the folder format changes, never
 * because the pack's content did. `engines.pwfabric` is a third, separate
 * thing: which engine releases can run the pack. `runtime` is the preferred
 * way to say that: the runtime contract the pack binds to (see
 * ./pwpack-runtime.ts).
 *
 * The schema strips unknown keys (it does not reject them), so a file written
 * against a newer format still parses here; check `formatVersion` to know
 * whether you understand everything it says.
 *
 * @module @pwfabric/contracts/fabric/pwpack-json
 */

import type { PwpackManifest } from './atom.js'

// ============================================================
// TYPES
// ============================================================

/** One pinned pack: the exact version and content hash the folder was built against. */
export interface PwpackIdentityPin {
  readonly id: string
  readonly version: string
  readonly hash: string
}

/** Present only when the folder is an app: its entry surface and page order. */
export interface PwpackIdentityApp {
  /** Key of the entry surface under `app/surfaces/`. */
  readonly entry: string
  /** Surface keys in navigation order; each names an `app/surfaces/<key>.receipt.json`. */
  readonly surfaceOrder: readonly string[]
  /**
   * Key of the app's own not-found surface (`app/surfaces/<key>.receipt.json`),
   * drawn inside the app's shell like any page when the address names a page
   * the app does not have, or a record a page cannot find. It is not a route:
   * it is not listed in `surfaceOrder`. Absent: the runner's own not-found page.
   */
  readonly notFound?: string
  /**
   * Key of the app's own sign-in surface (`app/surfaces/<key>.receipt.json`),
   * drawn inside the app's shell like `notFound` wherever the visitor has to,
   * or asks to, sign in: in front of every page of an app that requires
   * sign-in, and when an `auth:signIn` / `auth:register` action has no
   * credentials to send. The page reads `{{__auth.*}}` and fires `auth:*`
   * actions. It is not a route: not listed in `surfaceOrder`. Absent: the
   * runner's own sign-in dialog.
   */
  readonly signIn?: string
  /** Display name of the app. */
  readonly title?: string
  /** One-line description of the app. */
  readonly description?: string
  /** Icon name or asset key for the app. */
  readonly icon?: string
}

/** Which engine releases a pack runs on. */
export interface PwpackEngines {
  /**
   * Semver range of PWFabric engine versions the pack runs on, e.g.
   * `">=1.0.0 <2"`. Absent means the pack states no constraint.
   */
  readonly pwfabric?: string
}

/**
 * What a pack is (engine 5.0): the kind of knowledge it carries. A pack may
 * hold atoms of several kinds; its category says what it is for.
 *
 * - `foundation`: the primitive blocks every app stands on
 * - `widgets`: richer functional components (charts, calendars, editors)
 * - `themes`: visual identity (colours, type, spacing, dark mode)
 * - `patterns`: how blocks compose (heroes, dashboards, checkouts); used while an app is made, not at runtime
 * - `connectors`: links to outside systems (a REST API, a database, a vendor's service)
 * - `capabilities`: reusable functions an app calls (actions, expression helpers)
 * - `solutions`: ready answers to one business need (a team portal, a shop, an event)
 */
export const PWPACK_CATEGORIES = ['foundation', 'widgets', 'themes', 'patterns', 'connectors', 'capabilities', 'solutions'] as const
export type PwpackCategory = (typeof PWPACK_CATEGORIES)[number]

/** A lowercase slug. Kept for readers of the slug shape; a 5.0 category is one of {@link PWPACK_CATEGORIES}. */
export const PWPACK_CATEGORY_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** A CSS custom property name: `--pw-color-primary-ink`. What each {@link PwpackIdentity.tokens} entry must look like. */
export const PWPACK_TOKEN_PATTERN = /^--[a-z0-9-]+$/

/** The parsed `pwpack.json` at the root of a pwpack folder. */
export interface PwpackIdentity {
  /** `@pwpack/<publisher>/<name>` for a published pack. */
  readonly id: string
  /** The pack's own semver. */
  readonly version: string
  /**
   * Version of the folder / `pwpack.json` contract, independent of the pack's
   * `version` and of the engine version — `MAJOR.MINOR`, e.g. `"1.0"`.
   * ABSENT MEANS THE PRE-VERSIONED LAYOUT: the format as it was before this
   * field existed. A reader treats an absent value as that layout, not as
   * "latest".
   */
  readonly formatVersion?: string
  /**
   * The pack's display name, e.g. `"Acme Foundation"`. Format 1.1. Absent:
   * a host shows the id.
   */
  readonly name?: string
  /** One or two sentences on what the pack is for. Format 1.1. */
  readonly description?: string
  /**
   * What the pack is: one of {@link PWPACK_CATEGORIES} (engine 5.0; a 4.x
   * reader took any slug). A market files the pack by it.
   */
  readonly category?: PwpackCategory
  /**
   * Engine releases the pack runs on. Absent: no constraint is stated. Kept
   * for packs that predate `runtime`; ignored when `runtime` is present.
   */
  readonly engines?: PwpackEngines
  /**
   * The runtime contract the pack binds to: `"4"` (the major) or `"4.2"` (the
   * major and the lowest minor that has a feature the pack uses). A pack runs
   * on an engine whose contract has the same major and at least that minor
   * (see `isRuntimeCompatible`). Format 1.3. When present it wins over
   * `engines`.
   */
  readonly runtime?: string
  /** Names of what the pack needs from the host or from other packs. */
  readonly requires?: readonly (string | { readonly id: string; readonly range: string })[]
  /**
   * CSS custom properties the pack's blocks read from the host theme, e.g.
   * `["--pw-color-primary-ink"]`. Format 1.1. An installer may check that the
   * host theme provides them. List only those whose absence would be wrong,
   * not ones the pack defines itself.
   */
  readonly tokens?: readonly string[]
  /**
   * What the publisher allows others to do with the pack's atoms. Same shape
   * as {@link PwpackManifest.license}; absent is not "both off" — the
   * consumer applies its own default.
   */
  readonly license?: NonNullable<PwpackManifest['license']>
  /** Present only when the folder is an app. A folder without it is a pack. */
  readonly app?: PwpackIdentityApp
  /** Declared pins: the exact pack builds this folder was made against. */
  readonly packs?: readonly PwpackIdentityPin[]
}

// ============================================================
// SCHEMAS
// ============================================================

// ============================================================

export type PwpackIdentityValidation =
  { readonly ok: true; readonly value: PwpackIdentity } | { readonly ok: false; readonly issues: readonly string[] }

