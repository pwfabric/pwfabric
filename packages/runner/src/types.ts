/**
 * pwpack source-envelope types — the RUNTIME-read contract (the export
 * contract).
 *
 * Everything here is data the runner FETCHES from the pwpack folder/URL —
 * never compiled in. All paths are relative / base-independent; platform
 * publish paths (`/p/…`) never appear in the envelope.
 *
 * @module @pwfabric/runner/types
 */

import type { DynamicBlockDescriptor } from '@pwfabric/contracts'
import type { PreviewBridgeOptions } from './preview-bridge.js'

// ============================================================
// PROJECT ENVELOPE
// ============================================================

/**
 * Explicit surface receipt locations are required in every published app.
 */
export interface PwappProject {
  readonly schemaVersion?: string | number
  readonly id?: string
  readonly title?: string
  /**
   * The app's locale (BCP 47, `en-GB`), from `app/plan.json` `locale`: the
   * one dates and numbers on its pages are written in (expressions §6).
   * Absent: the visitor's.
   */
  readonly locale?: string
  /**
   * THE APP'S WORDS, from `app/plan.json` `messages`: message id → string, in
   * `locale` (envelope §2). Every word the runner draws (`gate.*`, `pill.*`,
   * `account.*`, `notFound.*`, `session.*`, `bridge.*`, `auth.error.*`) and
   * every word a block draws itself (`ui.*`) is read here; an id the app
   * does not set is drawn as nothing (the engine writes no visitor word).
   */
  readonly messages?: Readonly<Record<string, string>>
  /**
   * THE APP'S OWN ICONS, from `app/icons/<name>.svg`, sanitised by the build:
   * name → the drawing's elements, the shape of a pack's icon set. Handed to
   * every block as `context.icons`; a block that takes an icon name reads
   * them before its pack's set. Absent when the app draws none.
   */
  readonly icons?: Readonly<Record<string, readonly string[]>>
  /**
   * What the app is, in a sentence, for a visitor's search result or link
   * preview: the document's `<meta name="description">` wherever a page
   * states none of its own (envelope §2).
   */
  readonly description?: string
  /**
   * How a page's title becomes the document title (receipt §1.1), from
   * `app/plan.json` `titleTemplate`: exactly one `%s`, which the page's title
   * replaces; `%%` writes a `%`. Absent: `<app title> — <page title>`.
   */
  readonly titleTemplate?: string
  /**
   * The app's layout (receipt §4), relative to the envelope: the receipt every
   * page is drawn in. Absent: the app has none, and the runner asks for none.
   */
  readonly layoutReceiptFile?: string
  /** The app's languages (envelope §2.3), from `app/plan.json`. Absent: one language, `locale`. */
  readonly locales?: readonly string[]
  /** The language at the app's root; one of `locales`. */
  readonly defaultLocale?: string
  /** The address table: `{ <lang>: { <key>: address } }`, each from the base (envelope §2.3). */
  readonly addresses?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** The per-locale receipts the app has: `{ <lang>: { <key>: path } }`, relative to the envelope. */
  readonly localeReceiptFiles?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /**
   * Each page's words per locale: `{ <lang>: { <key>: path } }`, the ids the
   * page, its layout and the runner read, the locale's over the default's.
   * A page fetches its own file instead of the catalogues.
   */
  readonly pageMessages?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** The pages that read a word by an id they compute: they fetch the catalogues too. */
  readonly pageMessagesDynamic?: readonly string[]
  /**
   * The app's public origin (`https://example.com`), from `app/plan.json`
   * `origin`: a page's canonical address is this origin and the page's path
   * (envelope §4). Absent: the app names no canonical address.
   */
  readonly origin?: string
  /**
   * The picture a link preview shows for the app (`og:image`), from
   * `app/plan.json` `image`: an absolute `http(s)` address, or the app's own
   * file (`pwpack/media/<file>`).
   */
  readonly image?: string
  /**
   * Third-party scripts the app loads once the visitor consents to their
   * category (envelope §2.2): `{ key, src, integrity?, origins?, consent }[]`,
   * from `app/plan.json` `scripts`. The runner loads them (consent.ts).
   */
  readonly scripts?: readonly unknown[]
  /** The app's public files as served (`favicon.ico`, `docs/guide.pdf`): file links, not pages. */
  readonly publicFiles?: readonly string[]
  readonly entrySurfaceId: string
  readonly surfaceOrder: readonly string[]
  readonly surfaceReceiptFiles: Readonly<Record<string, string>>
  /**
   * Key of the app's own not-found page — its receipt is in
   * `surfaceReceiptFiles`, and it is not in `surfaceOrder` (not a route).
   * Drawn like any page, inside the app's shell, when the location names no
   * page or a page's record is not there. Absent: the runner's own page.
   */
  readonly notFoundSurfaceId?: string
  /**
   * Key of the app's own sign-in screen — in `surfaceReceiptFiles`, not in
   * `surfaceOrder` (not a route). Drawn like any page, inside the app's
   * shell, in front of every page while an app that requires sign-in has no
   * visitor, and when the page asks to sign in with nothing to send. It reads
   * `{{__auth.*}}` and fires `auth:*` actions. Absent: the runner's own dialog.
   */
  readonly signInSurfaceId?: string
  /**
   * WHO THE VISITOR IS — frozen at export.
   *
   * `authRequired` lived in the plan, was drawn on the canvas card and never
   * left the platform: nothing in a published app could read it, so an app
   * that "requires sign-in" shipped with no sign-in and served every page to
   * anyone with the URL. This is the half that travels.
   */
  readonly identity?: {
    readonly required: boolean
    readonly topology?: 'app' | 'external'
    readonly methods?: readonly string[]
    /** Who may make an account, as declared (`definitions/auth.json`); the first frame's `__auth.registration`. */
    readonly registration?: 'open' | 'invite' | 'closed'
    /**
     * `false` when the envelope ships no `auth.json` — the app declares who
     * may enter but has no way in (a build no host serves). The runner then
     * asks for no `auth.json`, which would only 404. Absent: it has one.
     */
    readonly door?: boolean
  }
}

/** Which shell block carries the visitor's account control. */
export type AccountPlacement = 'navbar' | 'bottom-bar' | 'app-rail'

/** One entry of an account menu. `href` is an app route or an absolute URL. */
export interface PwappAccountLink {
  readonly label: string
  readonly href: string
}

/**
 * THE ACCOUNT BELONGS TO THE APP'S SHELL.
 *
 * Declared in `navigation.json`, next to the links it sits beside. The runner
 * injects an `account` prop (see `AccountProp`) into every block of the type
 * `placement` names (each type, when it is a list) on the rendered page; the
 * block draws sign-in, the signed-in visitor and sign-out in the app's own
 * appearance, and dispatches
 * `{ type: 'auth:signIn' }` / `{ type: 'auth:signOut' }` back.
 *
 * Absent, the runner falls back to the floating session pill.
 */
export interface PwappAccountDeclaration {
  /** The block type that carries the control, or a list of them: each listed type gets it. */
  readonly placement: AccountPlacement | readonly AccountPlacement[]
  /** App route of the profile page, e.g. `/profile/`. */
  readonly profileHref?: string
  readonly links?: readonly PwappAccountLink[]
}

/** One link of a footer column — hrefs root-relative to the app, like the navbar's. */
export interface PwappFooterLink {
  readonly label: string
  readonly href: string
  /**
   * Where the link opens. Unset, an absolute `http(s):` or protocol-relative
   * `//` address opens in a new tab and everything else in the same one.
   */
  readonly target?: '_self' | '_blank'
}

/** `navigation.footer` — link columns the runner draws as the page's footer band. */
export interface PwappFooterDeclaration {
  readonly columns?: readonly {
    readonly heading?: string
    readonly links?: readonly PwappFooterLink[]
  }[]
  /** Page keys that carry no footer band. */
  readonly excludeSurfaces?: readonly string[]
}

/** `navigation.json` — assembly source for empty navbar links and the footer band. */
export interface PwappNavigation {
  readonly navbar?: {
    readonly links?: readonly unknown[]
  }
  readonly account?: PwappAccountDeclaration
  readonly footer?: PwappFooterDeclaration
  /** Where each sibling app lives when this app runs on a page of its own: `{ <appId>: <base address> }` (links `app:<appId>/<page>`). */
  readonly apps?: Readonly<Record<string, string>>
}

/**
 * The prop the runner injects into the declared shell block. Hrefs are
 * already in the active router's form; labels in the app's content locale.
 */
export interface AccountProp {
  /**
   * `unknown`: the page is drawn before the session is known (the static first
   * frame and the render that adopts it). The prop then carries nothing else: a
   * block draws no sign-in and no visitor, and may keep the control's space.
   */
  readonly state: 'signed-in' | 'signed-out' | 'unknown'
  readonly name?: string
  readonly email?: string
  readonly avatarSrc?: string
  readonly profileHref?: string
  readonly links?: readonly PwappAccountLink[]
  readonly signInLabel?: string
  readonly signOutLabel?: string
  readonly profileLabel?: string
  /** `account.greeting` with the visitor's name (`Welcome, Ada`); signed in only. */
  readonly greetingLabel?: string
}

/**
 * `auth.json` — the app's identity binding (data layer; the runner is
 * mechanism).
 *
 * `tenantId` is gone. It named one provider's tenant, and the runner turned it into
 * that provider's authorize address by string
 * concatenation — which meant one vendor was the only identity a published app
 * could ever have, and "let people sign in with another provider" had no place to be
 * written down. What sits here now is an ISSUER: an address the app was told,
 * the same way a data source is an address the app was told. The runner does
 * not know whose it is, and the platform's own door arrives here as a URL like
 * anyone else's — which is what keeps a published app free of any dependency
 * on us beyond the endpoints it was handed.
 */
export interface PwappAuth {
  /** `oauth2-pkce` for an issuer flow, `password` for the platform door. */
  readonly provider: string
  /** The `iss` value tokens carry, and the OIDC discovery base. */
  readonly issuer: string
  readonly clientId: string
  readonly scopes: readonly string[]
  /**
   * Stated endpoints win over discovery. The exporter fills these in at
   * publish time so the login path costs no extra round trip; hand-written
   * `auth.json` may omit them and the runner discovers them once.
   */
  readonly authorizeUrl?: string
  readonly tokenUrl?: string
  /**
   * Signing out also ends the session at the issuer (OpenID Connect
   * RP-Initiated Logout): `true`, at the `end_session_endpoint` of its
   * discovery document; an address, at that one. Absent or `false`: signing
   * out ends the app's session only.
   */
  readonly endSession?: boolean | string
  /**
   * THE APP'S OWN API AT ITS ISSUER — its Application ID URI.
   *
   * An external-topology app signs its visitor in at the owner's issuer and
   * gets tokens for the DATA it reads. None of those is a
   * credential for the platform door: an ID token is for the client, and a
   * data token names the data API as its audience. The door wants a token minted
   * FOR THIS APP — `aud` = this app — which is what OAuth resource servers
   * accept and nothing else. So the owner exposes an API on the same
   * registration, pre-authorizes the client for it, and declares it here
   * together with the scope that names it (`doorScope`); the runner then redeems
   * the refresh token for that scope when a receipt is fetched. Never on the
   * authorize request. Absent, the app cannot present itself to a gated door.
   */
  readonly audience?: string
  /** The scope the door token is redeemed for at the token endpoint (see `audience`). Absent: no door token. */
  readonly doorScope?: string
  /** The resource a host-supplied token (`window.__pwfabric_getToken`) is asked for when the caller names none. */
  readonly resource?: string
  /**
   * THE PLATFORM DOOR, as addresses.
   *
   * Present when the project signs people in HERE — email and password posted
   * to a URL, no redirect and no discovery document. The runner never knows a
   * platform hostname: it posts to whatever the export handed it, exactly as it
   * does with an external issuer's endpoints.
   */
  readonly loginUrl?: string
  readonly registerUrl?: string
  /**
   * Who may make an account (auth.json `registration`): `open` — anyone;
   * `invite` — only with an invitation, sent as `invitation` to `registerUrl`;
   * `closed` — nobody registers (no `registerUrl`). The runner offers to sign
   * up only when it is `open`.
   */
  readonly registration?: 'open' | 'invite' | 'closed'
  readonly logoutUrl?: string
  readonly sessionUrl?: string
  /**
   * THE SOCIAL BUTTONS OF THE APP DOOR — names only.
   *
   * The browser no longer spends a code, so it needs nothing about a provider
   * but which one to ask for: the gateway starts the flow at
   * `{startUrl}/{method}`, the API holds every client id, secret and token
   * address, and the session comes back as a cookie on the app's own origin.
   * A package therefore carries no OAuth registration at all.
   *
   * Filtered before it was written: a method the project did not declare, or
   * one the deployment cannot serve, is absent rather than present and broken.
   * Empty or absent, the door is password-only.
   */
  readonly providers?: readonly PwappProviderButton[]
  /**
   * THE GATEWAY'S SIGN-IN ADDRESSES, on the app's own origin.
   *
   * Defaults: `/_auth/start`, `/_auth/session`, `/_auth/logout`. Declared so
   * an app served under a sub-path can be told where its gateway listens.
   */
  readonly startUrl?: string
  readonly gatewaySessionUrl?: string
  readonly gatewayLogoutUrl?: string
  /**
   * THE APP'S OWN API BASE — where its records live (`<apiBase>/records/…`).
   *
   * Optional: absent, the runner reads it back out of the door addresses
   * (`loginUrl` without `/login`, `startUrl` without `/_auth/start`, …; see
   * api-base.ts). A host states it when nothing else names the base, e.g. a
   * provider-only door whose gateway listens on the app's own origin. Data
   * sources whose `authProviderRef` equals it carry the visitor's session as
   * `Authorization: Bearer`.
   */
  readonly apiBase?: string
}

/** One social sign-in button: a provider. */
export interface PwappProviderButton {
  /** The declared provider's `id`: the gateway starts the flow at `{startUrl}/{method}`. */
  readonly method: string
  /** The words on the button, when the app words none under `labelKey`. */
  readonly label?: string
  /** The app's message id for the button's words; wins over `label` when the app sets it. */
  readonly labelKey?: string
}

/** One configured connection inside `connections.json`. */
export interface PwappConnection {
  readonly name: string
  readonly connector?: string
  readonly config?: Record<string, unknown>
  /**
   * The resource indicator (RFC 8707) or audience this connection's API
   * verifies access tokens for. The runner obtains one token per resource
   * (refresh grant with `resource=`) and sends the right one with this
   * connection's requests; a host token seam receives it. Absent: the app's own
   * `auth.json` `resource`, as before. A resource that is an absolute address
   * also authorises a `rest` source under it (no `authProviderRef` needed).
   */
  readonly resource?: string
}

/** `connections.json` — connector engine bindings for this tenant. */
export interface PwappConnections {
  readonly connections?: readonly PwappConnection[]
}

/** One entry of `engines/manifest.json` — a shipped connector/provider engine
 * bundle. `connection` is the name `connections.json` /
 *  `dataSources[].connector` references; `moduleUrl` is export-relative;
 *  `integrity` is the SHA-256 verified before evaluation. */
export interface PwappEngineDescriptor {
  readonly connection: string
  readonly atomId: string
  readonly kind: 'connector' | 'provider'
  /**
   * BUNDLED — export-relative module and the hash verified before evaluation.
   * Absent when the engine is declared.
   */
  readonly moduleUrl?: string
  readonly integrity?: string
  /**
   * A provider facet: the named export of `moduleUrl` that is its factory.
   * A vendor's facets share one module (envelope §6).
   */
  readonly export?: string
  /**
   * DECLARED — the engine travels as DATA and no file is written.
   *
   * The assembler writes this form, so the reader's type must express it:
   * `moduleUrl`/`integrity` (bundled) and `engine` (declared) are
   * alternatives.
   */
  readonly engine?: unknown
}

/** `engines/manifest.json` — the export's shipped connector-engine list. */
export type PwappEngineManifest = readonly PwappEngineDescriptor[]

// ============================================================
// SURFACE RECEIPT
// ============================================================

/** A node in a receipt's block tree (free-form JSON, walked structurally). */
export interface SurfaceBlockNode {
  type?: string
  props?: Record<string, unknown>
  children?: SurfaceBlockNode[]
  [key: string]: unknown
}

/** `surfaces/<key>.receipt.json` — the per-page render input. */
export interface SurfaceReceipt {
  readonly title?: string
  /** The page in a sentence: its `<meta name="description">` (receipt §1). */
  readonly description?: string
  /** `false`: the page's `title` is the whole document title (receipt §1.1). */
  readonly titleTemplate?: boolean
  /** `false`: the page is drawn without the app's layout (receipt §4). */
  readonly layout?: boolean
  /** `true`: the page asks search engines not to index it (receipt §1): a robots meta, and no sitemap or llms.txt entry. */
  readonly noindex?: boolean
  readonly blocks: SurfaceBlockNode[]
  readonly appearance?: unknown
  readonly capabilities?: readonly {
    readonly capability?: string
    readonly config?: Record<string, unknown>
  }[]
  readonly [key: string]: unknown
}

// ============================================================
// BLOCK MANIFEST
// ============================================================

/** `blocks/manifest.json` — pinned block bundle descriptors (type → module). */
export type BlockManifest = readonly DynamicBlockDescriptor[]

// ============================================================
// RENDER ENGINE (provided by embed.js, NOT this package)
// ============================================================

/**
 * embed.js defines `window.PWFabric.render`. The runner only calls it — the
 * render engine is never bundled here — and loads it itself, the first time a
 * page is drawn ({@link RunAppOptions.renderer}).
 */
export interface PWFabricGlobal {
  render(
    target: HTMLElement | string,
    source: { surface: { blocks: unknown; appearance?: unknown; capabilities?: unknown } },
    options: Record<string, unknown>
  ): Promise<unknown> | unknown
  /**
   * Loads the modules of every block type `blocks` places, all at once, and
   * settles when they are in (or a cap has passed); never rejects.
   */
  loadBlocks(blocks: unknown, descriptors: BlockManifest): Promise<void>
  /**
   * Loads and verifies the app's capability modules (5.0), and answers with the app's own scope of them, which
   * `render` is given as `capabilityScope`. A renderer older than the scope answers nothing.
   */
  loadCapabilities?(list: readonly import('@pwfabric/contracts').CapabilityModuleDescriptor[]): Promise<import('@pwfabric/runtime').CapabilityScope | void>
}

declare global {
  interface Window {
    PWFabric?: PWFabricGlobal
    /**
     * Host token seam: a host that signs the person in itself (an embedding page,
     * a shell) supplies access tokens through this function. `resource` is the
     * address the token is for (`auth.json` `resource`, or the one a caller asks for);
     * no PKCE flow runs when it answers.
     */
    __pwfabric_getToken?: (resource: string | undefined) => Promise<string | undefined>
  }
}

// ============================================================
// PUBLIC API OPTIONS
// ============================================================

export type RouterMode = 'hash' | 'path' | 'auto'

export interface RunAppOptions {
  readonly manifestLocks?: { readonly blocks: string; readonly engines: string; readonly capabilities?: string }
  /**
   * Host-owned trust decision for each fetched executable block. Default
   * (`defaultBlockDecision`): a module with an integrity is trusted (the
   * renderer verifies the bytes before evaluating them), one without is
   * blocked. `isolated` is treated as blocked until an isolation adapter is
   * integrated. With `manifestLocks`, the manifest itself is verified first.
   */
  readonly authorizeBlock?: (descriptor: import('@pwfabric/contracts').DynamicBlockDescriptor) => import('./block-registry.js').BlockLoadDecision | Promise<import('./block-registry.js').BlockLoadDecision>
  readonly interaction?: import('./interaction/controller.js').InteractionOptions
  /** Trusted boot caller receives the mounted handle, not a global. */
  readonly onInstance?: (instance: import('./host-types.js').AppInstance) => void
  /** pwpack folder path OR absolute URL. Default `'./pwpack'`. */
  readonly source?: string
  /**
   * The publish this page belongs to. When set, every file the runner reads
   * under {@link source} (`project.json`, `auth.json`, `navigation.json`,
   * `appearance.json`, `connections.json`, the receipts) is asked for as
   * `<file>?v=<version>` (`&v=` when the address has a query already), so a
   * page never mixes two publishes' envelope files out of a cache. Absent:
   * the addresses carry no version, as before.
   */
  readonly version?: string | number
  /**
   * The renderer (`embed.js`, a classic script defining `window.PWFabric`),
   * relative to the document. The runner adds it to the page the first time it
   * draws one, so a visitor held at the sign-in gate never downloads it; a
   * page that has loaded it already (`window.PWFabric` is defined) keeps its
   * own. Default `'./assets/embed.js'`.
   */
  readonly renderer?: string
  /** Folder containing `manifest.json`. Default `'./blocks/'`. */
  readonly blocks?: string
  /** Folder containing the connector-engine `manifest.json`.
   *  Default `'./engines'`. */
  readonly engines?: string
  /**
   * `'hash'` (default — works on every static host), `'path'` (host with SPA
   * fallback), or `'auto'` = `'path'` iff `history.pushState` works AND the
   * server declared SPA fallback via `<meta name="pw-router" content="path">`.
   */
  readonly router?: RouterMode
  /** Mount container selector. Default `'#root'`. */
  readonly mount?: string
  /**
   * PREVIEW ONLY. Lets the framing page push the page it holds in memory and
   * the project theme into this app, re-rendered without a rebuild (see
   * `preview-bridge.ts` and spec/hosting-security.md §5). Absent — the default,
   * and always the case for a published app — no message listener is added.
   */
  readonly previewBridge?: PreviewBridgeOptions
}
