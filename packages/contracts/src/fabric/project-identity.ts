/**
 * Project Identity — who the visitor is, declared the way a connection is.
 *
 * WHY THIS EXISTS. A project could already declare where its DATA lives, in
 * full: address, engine, auth scheme, scopes, collections. Identity had one
 * boolean — `authRequired` — which was asked in the plan, stored on the
 * project, shown on the card, and enforced nowhere. Everything past that
 * boolean was hardcoded: the runner built its authorize URL by concatenating
 * one provider's hostname, so the only identity a generated app could have
 * was that provider's, and "let people sign in with another provider" had no
 * answer at any layer.
 *
 * THE DISTINCTION THIS CONTRACT KEEPS. Identity says WHO THE VISITOR IS. A
 * connection's credential says WHAT THE APP MAY REACH. Today one provider token
 * does both jobs, which is why they were never separable: signing in and
 * getting read access to a calendar were the same act. They are declared apart
 * here on purpose — a project can require sign-in and reach nothing, or reach
 * three APIs and ask nobody to sign in.
 *
 * TWO TOPOLOGIES, AND THE PROJECT PICKS ONE.
 *
 *  - `app` — the app keeps its own accounts, and the host brokers the sign-in.
 *    `methods` is the list of built-in login buttons (`password`); `providers`
 *    declares the third-party sign-ins (OpenID Connect or plain OAuth 2.0) by
 *    configuration. The code exchange always happens on the server; the browser
 *    never spends a code. A provider's client secret, when it has one, is
 *    stored encrypted on the server and never enters this contract.
 *
 *  - `external` — the project names its own OIDC issuer, and the host is not in
 *    the login path at all. The API validates the presented token against the
 *    issuer's JWKS. This is what makes an app portable: an enterprise pointing
 *    at its own identity provider does not depend on the host to authenticate,
 *    only to store.
 *
 * NO PROVIDER HOSTNAME APPEARS IN THIS FILE. An issuer is an address the
 * project supplies; endpoints are either stated or discovered at
 * `{issuer}/.well-known/openid-configuration`. That rule is the whole reason
 * a provider-specific string concatenation could exist for as long as it did —
 * there was no shape that could hold anyone else's address.
 *
 * @module @pwfabric/contracts/fabric/project-identity
 */


// ============================================================
// TOPOLOGY
// ============================================================

import type { IdentityProvider } from './identity-provider.js'

export const IDENTITY_TOPOLOGIES = ['app', 'external'] as const

/** Who runs the login: the host, or an issuer the project names. */
export type IdentityTopology = (typeof IDENTITY_TOPOLOGIES)[number]

// ============================================================

/**
 * What the visitor clicks at the HOST's door, besides the declared providers.
 *
 * `password` is the one built-in method: the app's own accounts. Every
 * third-party sign-in is a declared {@link IdentityProvider} (see
 * `identity-provider.ts`), never a name the engine knows.
 */
export const IDENTITY_METHODS = ['password'] as const

export type IdentityMethod = (typeof IDENTITY_METHODS)[number]

// ============================================================

// ============================================================
// EXTERNAL ISSUER
// ============================================================

/**
 * An OIDC issuer the project supplies.
 *
 * `authorizeUrl` / `tokenUrl` / `jwksUri` are optional because the standard
 * already answers them: absent, they come from the issuer's discovery
 * document. Stated, they win — some deployments sit behind a gateway whose
 * discovery document points somewhere the browser cannot reach.
 */
export interface ProjectIdentityIssuer {
  /** The `iss` value tokens will carry. Also the discovery base. */
  readonly issuer: string
  /** The app's own registration at that issuer. Public client, PKCE. */
  readonly clientId: string
  readonly scopes: readonly string[]
  /** Expected `aud`. Absent, `clientId` is expected. */
  readonly audience?: string | undefined
  /** The scope the app's door token is redeemed for at the token endpoint (see the runner's `PwappAuth.doorScope`). */
  readonly doorScope?: string | undefined
  /**
   * The resource indicator (RFC 8707) the app's own access token is for. The
   * runner sends it on the authorize and code requests, and a connection that
   * names no `resource` of its own takes it.
   */
  readonly resource?: string | undefined
  /**
   * The base address of the app's API. A `rest` source whose address is under
   * it carries the visitor's access token, with no `authProviderRef` written.
   */
  readonly apiBase?: string | undefined
  /** `false`: do not add `offline_access` to `scopes` (no refresh token is asked for). Default: refresh is wanted. */
  readonly refresh?: boolean | undefined
  readonly authorizeUrl?: string | undefined
  readonly tokenUrl?: string | undefined
  readonly jwksUri?: string | undefined
  /**
   * Signing out of the app also ends the person's session at the issuer
   * (OpenID Connect RP-Initiated Logout 1.0). `true`: at the
   * `end_session_endpoint` of the issuer's discovery document. An address: at
   * that one. Absent or `false`: signing out ends the app's session only, and
   * the issuer may let the next sign-in pass without a question.
   *
   * The issuer sends the person back to the app's base, the address it knows as
   * the redirect URI: register that as a post-logout address too, or it shows
   * a page of its own. That is why this is asked for and not the default.
   */
  readonly endSession?: boolean | string | undefined
}

/**
 * Where the endpoints come from when the issuer did not state them.
 *
 * One function rather than three concatenations at three call sites, which is
 * the shape the old hardcode took.
 */
export function discoveryUrlOf(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`
}

// ============================================================
// CLAIM MAPPING
// ============================================================

/**
 * Which claim carries what.
 *
 * Defaulted to the OIDC standard names, so a conforming issuer needs none of
 * this. It exists because `roles` in particular is where issuers disagree, and
 * row-level access asks a real question of the token: is this visitor the
 * owner of the record they are editing?
 */
export interface ProjectIdentityClaims {
  readonly subject: string
  readonly email: string
  readonly name: string
  /** Absent means the app has authenticated visitors but no roles. */
  readonly roles?: string | undefined
}

// ============================================================

/**
 * WHO MAY MAKE AN ACCOUNT, said once by the app.
 *
 *  - `open`: anyone may register (a shop's customers, a conference's
 *    attendees).
 *  - `invite`: an account is made only with an invitation the owner sent —
 *    the register door takes the invitation's token and refuses without one.
 *  - `closed`: nobody registers through the app; the accounts are the ones
 *    the owner made or assigned.
 *
 * `member` in an access rule means "any signed-in account", so an app whose
 * members are a team is only private if not just anyone can become one. That
 * is why registration is a declaration and not a runner habit.
 */
export const IDENTITY_REGISTRATIONS = ['open', 'invite', 'closed'] as const
export type IdentityRegistration = (typeof IDENTITY_REGISTRATIONS)[number]

/**
 * The registration an app has: the one it declares, else `closed` when sign-in
 * is required and `open` when it is not.
 *
 * WHY THAT DEFAULT. An app that requires sign-in is a members' space — a
 * team's dashboard, a staff portal — and an open door would make every `member`
 * rule public to whoever registers. An app with optional sign-in is a public
 * app whose visitors make their own accounts. Roles do not decide it: a shop
 * declares `staff` and still takes customers. Roles are never granted by
 * registering; they are assigned by the owner (or carried by an invitation).
 */
export function registrationOf(declaration: { readonly required?: unknown; readonly registration?: unknown }): IdentityRegistration {
  const r = declaration.registration
  if (typeof r === 'string' && (IDENTITY_REGISTRATIONS as readonly string[]).includes(r)) return r as IdentityRegistration
  return declaration.required === true ? 'closed' : 'open'
}

// ============================================================
// THE DECLARATION
// ============================================================

export interface ProjectIdentity {
  /** Sign-in is required to open the app at all. */
  readonly required: boolean
  readonly topology: IdentityTopology
  /** `app` only — the built-in buttons the visitor sees (`password`). */
  readonly methods: readonly IdentityMethod[]
  /** `app` only — the third-party sign-ins, each a button whose `method` is its `id`. */
  readonly providers: readonly IdentityProvider[]
  /** `app` only — who may make an account; absent: see `registrationOf`. */
  readonly registration?: IdentityRegistration | undefined
  /** `external` only. */
  readonly issuer?: ProjectIdentityIssuer | undefined
  readonly claims: ProjectIdentityClaims
}

/**
 * A project that asks nobody to sign in.
 *
 * Named rather than written inline, because "identity was never declared" and
 * "identity was declared as anonymous" are the same runtime state and must not
 * be two different objects in storage.
 */
export const ANONYMOUS_IDENTITY: ProjectIdentity = {
  required: false,
  topology: 'app',
  methods: [],
  providers: [],
  claims: { subject: 'sub', email: 'email', name: 'name' },
}
