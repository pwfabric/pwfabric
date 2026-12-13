/**
 * Identity providers — third-party sign-in, declared by configuration.
 *
 * An app with `topology: "app"` lists its providers in `auth.json`
 * `providers`. Each one is a button at the door whose `method` is the
 * provider's `id`; the engine knows no provider by name.
 *
 * TWO KINDS, BOTH THE AUTHORIZATION CODE FLOW (RFC 6749 §4.1).
 *
 *  - `oidc` — an OpenID Connect issuer. Endpoints are discovered at
 *    `{issuer}/.well-known/openid-configuration` unless stated, and the profile
 *    comes from the ID token / userinfo with the standard claim names
 *    (`sub`, `email`, `name`) unless `profile` maps others.
 *  - `oauth2` — a plain OAuth 2.0 provider that has no discovery and no ID
 *    token: `authorizeUrl`, `tokenUrl` and `userinfoUrl` are stated, and
 *    `profile` says which fields of the userinfo response are the subject, the
 *    e-mail and the name (dotted or indexed paths: `data.id`, `emails[0].value`).
 *    When the profile carries no e-mail, `emailLookup` names a second request
 *    that returns a list of addresses; the primary verified one is taken.
 *
 * CLIENT TYPES (RFC 6749 §2.1).
 *
 *  - `public` — no client secret exists. The code is redeemed with PKCE
 *    (RFC 7636); `pkce: false` is refused for a public client.
 *  - `confidential` — the provider issued a secret. The secret is stored
 *    encrypted on the host/broker, which alone exchanges the code; it is NOT
 *    a field here, and `.strict()` makes writing one a parse error. PKCE is
 *    used as well when the provider supports it (`pkce`, default on).
 *
 * In both, the browser only starts the flow (`{startUrl}/{id}`) and the host
 * brokers the callback; the browser never spends a code.
 *
 * `state` is always sent and checked (RFC 6749 §10.12).
 *
 * @module @pwfabric/contracts/fabric/identity-provider
 */

export const IDENTITY_PROVIDER_KINDS = ['oidc', 'oauth2'] as const
export type IdentityProviderKind = (typeof IDENTITY_PROVIDER_KINDS)[number]

export const IDENTITY_PROVIDER_CLIENT_TYPES = ['public', 'confidential'] as const
export type IdentityProviderClientType = (typeof IDENTITY_PROVIDER_CLIENT_TYPES)[number]

/** How a confidential client proves itself at the token endpoint (RFC 6749 §2.3.1). */
export const IDENTITY_PROVIDER_CLIENT_AUTH = ['body', 'basic'] as const
export type IdentityProviderClientAuth = (typeof IDENTITY_PROVIDER_CLIENT_AUTH)[number]

/**
 * Where the visitor's facts are in the profile response: paths in the
 * connector-declaration syntax (`a.b`, `a[0].b`).
 */
export interface IdentityProviderProfile {
  /** The stable account id. Default `sub`. */
  readonly subject: string
  /** The e-mail. Default `email`. */
  readonly email: string
  /** The display name. Default `name`. */
  readonly name: string
}

/**
 * A second request for the e-mail, for a provider whose profile may carry none.
 * The response is a list; the entry flagged primary AND verified wins, and
 * with none flagged primary, the first verified one.
 */
export interface IdentityProviderEmailLookup {
  readonly url: string
  /** Path of the list inside the response; `''` (default): the response is the list. */
  readonly list: string
  /** Field of an entry holding the address. Default `email`. */
  readonly address: string
  /** Field of an entry that is true for the primary address. Default `primary`. */
  readonly primary: string
  /** Field of an entry that is true for a verified address. Default `verified`. */
  readonly verified: string
}

export interface IdentityProvider {
  /** The button's `method` and the path segment of `{startUrl}/{id}`: lower-case, 1..40 chars. */
  readonly id: string
  /** The words on the button, when the app words none under `labelKey`. */
  readonly label: string
  /** The app's message id for the button's words (`app/plan.json` `messages`); wins over `label` when the app sets it. */
  readonly labelKey?: string | undefined
  readonly kind: IdentityProviderKind
  readonly clientType: IdentityProviderClientType
  readonly clientId: string
  /** `oidc`: the issuer (`iss`, discovery base). */
  readonly issuer?: string | undefined
  /** `oauth2`: required; `oidc`: overrides discovery. */
  readonly authorizeUrl?: string | undefined
  readonly tokenUrl?: string | undefined
  readonly userinfoUrl?: string | undefined
  readonly scopes: readonly string[]
  /** What joins `scopes` in the `scope` parameter: a space (RFC 6749 §3.3, default) or a comma. */
  readonly scopeSeparator: ' ' | ','
  /** PKCE (RFC 7636, S256). Default true; required for a public client. */
  readonly pkce: boolean
  /** Extra authorize-request parameters (e.g. `prompt`, `allow_signup`); never `client_id`, `redirect_uri`, `state`, `response_type`, `scope`, `code_challenge*`. */
  readonly authorizeParams: Readonly<Record<string, string>>
  /** `body` (client_secret_post, default) or `basic` (client_secret_basic). Confidential only. */
  readonly clientAuth: IdentityProviderClientAuth
  /** Keep the refresh token when the provider issues one. Default true. */
  readonly refresh: boolean
  /** `oidc` only. Believe the profile's e-mail when the provider sends no `email_verified` claim. Default false: an e-mail with no such claim is NOT verified. */
  readonly trustEmail: boolean
  readonly profile: IdentityProviderProfile
  /** `oauth2` only. */
  readonly emailLookup?: IdentityProviderEmailLookup | undefined
}

/** The authorize parameters the flow owns; a declaration may not set them. */
export const RESERVED_AUTHORIZE_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'state',
  'scope',
  'code_challenge',
  'code_challenge_method',
] as const

export const DEFAULT_IDENTITY_PROVIDER_PROFILE: IdentityProviderProfile = { subject: 'sub', email: 'email', name: 'name' }
