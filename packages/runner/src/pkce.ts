/**
 * PKCE helpers — pure, storage-injected, unit-testable.
 *
 * Ported from the proven flow in an earlier React AuthProvider.tsx
 * + @pwfabric/runtime's OAuth2PkceAuthProvider, with ONE
 * deliberate structural change: the runner uses a FULL-PAGE redirect (the
 * shell itself is the redirect_uri — works on any static host with no
 * registered server callback route), so the code_verifier CANNOT live in an
 * in-memory instance field (the redirect destroys the JS heap — the exact
 * reason that provider had to use a popup). Instead the pending
 * {state, verifier, redirectUri} triple is persisted in sessionStorage across
 * the redirect and consumed exactly once on return.
 *
 * @module @pwfabric/runner/pkce
 */

import { insecureTokenUrlReason } from '@pwfabric/contracts/secure-url'
import type { SignInRecord } from './auth-tabs.js'
import type { PwappAuth } from './types.js'

/** Minimal storage seam (sessionStorage in the browser; a stub in tests). */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

// ============================================================
// SCOPED STORAGE KEYS
// ============================================================

/**
 * Storage keys are scoped by the token's REAL identity — (tenant, client,
 * scopes) — never by app name and never a fixed literal. A fixed key leaks a
 * refresh token between apps sharing one origin (live-caught in that provider:
 * one app silently reused another's token and every scope mismatch surfaced
 * as "empty panels", not errors). FNV-1a produces the namespace only — no
 * secret in the key, the token itself is the value.
 */
export function authScopeKey(auth: Pick<PwappAuth, 'issuer' | 'clientId' | 'scopes'>): string {
  const id = `${auth.issuer}|${auth.clientId}|${[...(auth.scopes ?? [])].sort().join(' ')}`
  let h = 2166136261 // FNV-1a
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

export const pendingKeyFor = (scopeKey: string): string => `pwapp_pkce_pending:${scopeKey}`
export const signOutKeyFor = (scopeKey: string): string => `pwapp_pkce_signout:${scopeKey}`
export const refreshTokenKeyFor = (scopeKey: string): string => `pwapp_pkce_rt:${scopeKey}`

// ============================================================
// VERIFIER / CHALLENGE (RFC 7636, S256)
// ============================================================

/** Cryptographically random code verifier — 64 lowercase-hex chars. */
export function generateCodeVerifier(): string {
  const buffer = new Uint8Array(32)
  crypto.getRandomValues(buffer)
  return Array.from(buffer, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** S256 code challenge — base64url(SHA-256(verifier)), no padding. */
export async function generateCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

// ============================================================
// ENDPOINTS — STATED, OR DISCOVERED. NEVER GUESSED.
// ============================================================

/**
 * The two endpoints a PKCE flow needs.
 *
 * These used to be two template literals containing a vendor's hostname, which
 * is why an app could only ever authenticate against that vendor. An issuer
 * that states its endpoints is believed; one that does not is ASKED, at the
 * address the standard reserves for the question. Neither branch invents a URL
 * shape — the moment you derive `{issuer}/oauth2/v2.0/authorize` you have
 * hardcoded one vendor again, just with an extra step.
 */
export interface OAuthEndpoints {
  readonly authorizeUrl: string
  readonly tokenUrl: string
}

/**
 * How long the issuer may take to answer a request of the runner's (ms). Long:
 * an issuer that rotates has used the token up before its answer comes, and an
 * answer not waited for is a person signed out. No page waits for it that long
 * (auth.ts `DRAWN_WITHIN_MS`). Not for ever: the other tabs wait their turn.
 */
const ISSUER_ANSWERS_WITHIN_MS = 30_000
/** The same for the question where to sign out (ms). Short: the person reads the page meanwhile, and it must not be taken away late. */
const SIGN_OUT_ASKS_WITHIN_MS = 5_000

/** Runs a request to the issuer, its answer's body included, within that time; aborted, it rejects. (`AbortSignal.timeout` is missing in older Safari.) */
export async function askIssuer<T>(run: (signal: AbortSignal) => Promise<T>, within = ISSUER_ANSWERS_WITHIN_MS): Promise<T> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), within)
  try {
    return await run(limit.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** `{issuer}/.well-known/openid-configuration` — the standard's own answer. */
export function discoveryUrlOf(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`
}

/**
 * Resolved documents, keyed by issuer.
 *
 * Module-level rather than per-bridge: two surfaces of one app build two
 * bridges against the same issuer, and asking twice for a document that cannot
 * change within a page load is a round trip the login button waits on.
 */
const discovered = new Map<string, Promise<OAuthEndpoints>>()

/** Test seam — a resolved document must not leak between test files. */
export function clearDiscoveryCache(): void {
  discovered.clear()
}

const fetchDiscovery = (issuer: string): Promise<OAuthEndpoints> => askIssuer((signal) => readDiscovery(issuer, signal))

async function readDiscovery(issuer: string, signal: AbortSignal): Promise<OAuthEndpoints> {
  const res = await fetch(discoveryUrlOf(issuer), { signal })
  if (!res.ok) {
    throw new Error(`[pwapp] issuer discovery ${res.status} at ${discoveryUrlOf(issuer)}`)
  }
  const doc = (await res.json()) as {
    authorization_endpoint?: string
    token_endpoint?: string
  }
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error(`[pwapp] issuer ${issuer} published no authorize/token endpoint`)
  }
  return { authorizeUrl: doc.authorization_endpoint, tokenUrl: doc.token_endpoint }
}

/**
 * Both endpoints for this binding. Stated pair short-circuits; otherwise one
 * discovery per issuer per page load.
 *
 * EACH STATED ENDPOINT WINS BY ITSELF. An `authorizeUrl` carries what the app
 * asks of the issuer (`?prompt=login`); taken from the issuer's document
 * because no `tokenUrl` stood beside it, that was lost without a word.
 */
export async function resolveEndpoints(auth: PwappAuth): Promise<OAuthEndpoints> {
  const found = await resolveEndpointsUnchecked(auth)
  // A host on the app's own origin may state its issuer as a path (`/_host/oidc`, as `pwf run` does): read against the page, as `fetch` reads it.
  const page = typeof location === 'undefined' ? undefined : location.href
  const endpoints = { authorizeUrl: absoluteUrl(found.authorizeUrl, page), tokenUrl: absoluteUrl(found.tokenUrl, page) }
  // NO TOKEN OVER PLAIN HTTP: the code and the refresh token are posted to the token endpoint, the visitor goes to the authorize one.
  for (const [what, value] of [['the issuer', auth.issuer], ['the authorize endpoint', endpoints.authorizeUrl], ['the token endpoint', endpoints.tokenUrl]] as const) {
    const refusal = value ? insecureTokenUrlReason(value, what, page) : undefined
    if (refusal) throw new Error(`[pwapp] sign-in refused: ${refusal}`)
  }
  return endpoints
}

// ============================================================
// SIGNING OUT AT THE ISSUER (OpenID Connect RP-Initiated Logout 1.0)
// ============================================================

/** Whether the app asks for its sign-out to end the issuer's session too. */
export const endsAtIssuer = (auth: Pick<PwappAuth, 'endSession'>): boolean => auth.endSession === true || (typeof auth.endSession === 'string' && auth.endSession !== '')

/**
 * Where the issuer ends a session: the address the app states, else the
 * `end_session_endpoint` of the issuer's discovery document. Rejects when there
 * is none, it is not one an ID token may be sent to, or the issuer does not answer.
 *
 * The document is asked for anew, not taken from {@link resolveEndpoints}: the
 * browser is about to leave the app for the issuer, and one that does not answer
 * now would leave the person on the browser's error page.
 */
export async function resolveEndSession(auth: PwappAuth): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('[pwapp] the browser is offline')
  const page = typeof location === 'undefined' ? undefined : location.href
  const safe = (value: string, what: string): string => {
    const refusal = insecureTokenUrlReason(value, what, page)
    if (refusal) throw new Error(`[pwapp] sign-out at the issuer refused: ${refusal}`)
    return absoluteUrl(value, page)
  }
  if (typeof auth.endSession === 'string') return safe(auth.endSession, 'the end-session endpoint')
  const document = safe(discoveryUrlOf(auth.issuer), 'the issuer')
  const found = await askIssuer(async (signal) => {
    const res = await fetch(document, { signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`[pwapp] issuer discovery ${res.status} at ${document}`)
    return ((await res.json()) as { end_session_endpoint?: unknown } | null)?.end_session_endpoint
  }, SIGN_OUT_ASKS_WITHIN_MS)
  if (typeof found !== 'string' || !found) throw new Error(`[pwapp] issuer ${auth.issuer} published no end_session_endpoint`)
  return safe(found, 'the end-session endpoint')
}

/** The address that ends the issuer's session and brings the person back. Query parameters the endpoint has of its own are kept. */
export function buildEndSessionUrl(
  auth: Pick<PwappAuth, 'clientId'>,
  params: {
    readonly endSessionUrl: string
    /** Matched exactly by the issuer, so always the one address the app registers: its base, as for the sign-in. */
    readonly postLogoutRedirectUri: string
    readonly state?: string | undefined
    readonly idToken?: string | undefined
    readonly uiLocales?: string | undefined
  }
): string {
  const url = new URL(params.endSessionUrl)
  // Both: the hint may be missing (it is in memory only), and the client says whose registered addresses count.
  if (params.idToken) url.searchParams.set('id_token_hint', params.idToken)
  url.searchParams.set('client_id', auth.clientId)
  url.searchParams.set('post_logout_redirect_uri', params.postLogoutRedirectUri)
  if (params.state) url.searchParams.set('state', params.state)
  if (params.uiLocales && !url.searchParams.has('ui_locales')) url.searchParams.set('ui_locales', params.uiLocales)
  return url.toString()
}

/**
 * A sign-out the issuer has not confirmed yet, in this tab's `sessionStorage`:
 * the `state` it sends back, and the page the person was on. No token, nobody's
 * name. While it is there, the next sign-in asks who it is ({@link buildAuthorizeUrl} `anew`).
 */
export interface PendingSignOut {
  readonly state: string
  readonly returnTo: string
}

export function readPendingSignOut(storage: KeyValueStorage, key: string): PendingSignOut | undefined {
  try {
    const pending = JSON.parse(storage.getItem(key) ?? 'null') as PendingSignOut | null
    return typeof pending?.state === 'string' && typeof pending.returnTo === 'string' ? pending : undefined
  } catch {
    return undefined
  }
}

/** `value` read against `base`; as written when it is no address, for the check to refuse. */
function absoluteUrl(value: string, base: string | undefined): string {
  try {
    return new URL(value, base).href
  } catch {
    return value
  }
}

async function resolveEndpointsUnchecked(auth: PwappAuth): Promise<OAuthEndpoints> {
  if (auth.authorizeUrl && auth.tokenUrl) {
    return { authorizeUrl: auth.authorizeUrl, tokenUrl: auth.tokenUrl }
  }
  if (!auth.issuer) throw new Error('[pwapp] auth.json states no issuer and not both endpoints')
  let pending = discovered.get(auth.issuer)
  if (!pending) {
    // A failed lookup must not be cached: the visitor presses "Sign in" again
    // after the network comes back, and a stored rejection makes that button
    // permanently dead for the rest of the page load.
    pending = fetchDiscovery(auth.issuer)
    pending.catch(() => discovered.delete(auth.issuer))
    discovered.set(auth.issuer, pending)
  }
  const found = await pending
  return { authorizeUrl: auth.authorizeUrl || found.authorizeUrl, tokenUrl: auth.tokenUrl || found.tokenUrl }
}

/**
 * The scope that yields a token for the app's own API — the DOOR token.
 *
 * The scope string is whatever the issuer calls the app's own API: the app
 * declares it (`auth.json` `doorScope`), the runner does not build it. Used on
 * the TOKEN endpoint only (refresh grant), never on the authorize request.
 * Nothing when the app declares none.
 */
export function doorScopeOf(auth: Pick<PwappAuth, 'doorScope'>): string | undefined {
  const scope = auth.doorScope?.trim()
  return scope ? scope : undefined
}

export function buildAuthorizeUrl(
  auth: PwappAuth,
  params: {
    readonly challenge: string
    readonly state: string
    readonly redirectUri: string
    readonly authorizeUrl: string
    /**
     * OpenID Connect's replay guard: the issuer copies it into the ID token,
     * and the runner refuses an ID token that does not carry it. Some
     * issuers require it when `openid` is asked for.
     */
    readonly nonce?: string
    /** The locale the page is drawn in (BCP 47), for the issuer's own pages (OpenID Connect `ui_locales`). */
    readonly uiLocales?: string
    /** A silent sign-in: the issuer answers at once, or says it cannot. Only for an address that {@link asksOfThePerson} nothing. */
    readonly silent?: boolean
    /** The person signed out and the issuer may not know: it asks who signs in now, unless the app's address has its own say. */
    readonly anew?: boolean
  }
): string {
  const url = new URL(params.authorizeUrl)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', auth.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  // THE DATA SCOPES ONLY. The door scope (`doorScope`) is not asked for on the
  // authorize request: an issuer may refuse it beside resource-specific
  // scopes. It is redeemed from the
  // refresh token instead — see AuthBridge.getDoorToken — which needs no
  // consent screen when the owner pre-authorized the client for its API.
  url.searchParams.set('scope', (auth.scopes ?? []).join(' '))
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (params.nonce) url.searchParams.set('nonce', params.nonce)
  // RFC 8707: the app's own resource, when `auth.json` names one (`resource`),
  // so the session's access token is issued for it.
  if (auth.resource) url.searchParams.set('resource', auth.resource)
  // The issuer's pages in the language the visitor reads. An authorize address
  // that names `ui_locales` itself is the author's choice, and kept.
  if (params.uiLocales && !url.searchParams.has('ui_locales')) url.searchParams.set('ui_locales', params.uiLocales)
  if ((params.silent || params.anew) && !asksOfThePerson(params.authorizeUrl)) url.searchParams.set('prompt', params.silent ? 'none' : 'login')
  return url.toString()
}

/**
 * Whether the app's own authorize address says how the issuer treats the
 * person: `prompt` (`login`: a shared computer never opens the last person's
 * account) or `max_age`, in any case an issuer may read them in, or a request
 * object (`request`, `request_uri`) that may hold them unseen. That is the app's
 * decision, kept as written: nothing replaces it, takes it out or adds to it,
 * and no silent sign-in is tried.
 */
export function asksOfThePerson(authorizeUrl: string): boolean {
  return [...new URL(authorizeUrl).searchParams.keys()].some((name) => /^(?:prompt|max_age|request|request_uri)$/i.test(name.trim()))
}

// ============================================================
// PENDING FLOW STATE (roundtrips the redirect)
// ============================================================

export interface PkcePending {
  readonly state: string
  readonly verifier: string
  readonly redirectUri: string
  /**
   * The in-app location (path + search + hash) the user was on when login
   * started. The redirect always lands on the app BASE (one registered URI
   * per app); after the code exchange the shell restores this location so
   * the user resumes on the page where they pressed "Sign in". Optional —
   * records written by older shells simply resume on the base.
   */
  readonly returnTo?: string
  /** The `nonce` the authorize request carried; the ID token must echo it. */
  readonly nonce?: string
  /**
   * A sign-in the runner started by itself (`prompt=none`), for the sign-in it
   * stands in for and goes on with (auth-tabs.ts). Its failure is no error the
   * visitor is told of.
   */
  readonly silent?: SignInRecord & { readonly who: string }
}

/** Whether the pending record for `state` is a silent sign-in's. Reads it, takes nothing. */
export function pendingIsSilent(storage: KeyValueStorage, key: string, state: string): boolean {
  try {
    const pending = JSON.parse(storage.getItem(key) ?? 'null') as PkcePending | null
    return pending?.state === state && pending.silent !== undefined
  } catch {
    return false
  }
}

export function savePendingPkce(storage: KeyValueStorage, key: string, pending: PkcePending): void {
  storage.setItem(key, JSON.stringify(pending))
}

/**
 * Consumes the pending PKCE state — returns it only when `state` matches the
 * stored value, and ALWAYS removes the record (single-use: a mismatched or
 * replayed callback must not leave a usable verifier behind).
 */
export function takePendingPkce(storage: KeyValueStorage, key: string, state: string): PkcePending | null {
  const raw = storage.getItem(key)
  if (raw === null) return null
  storage.removeItem(key)
  try {
    const pending = JSON.parse(raw) as PkcePending
    if (!pending || typeof pending !== 'object') return null
    return pending.state === state && typeof pending.verifier === 'string' ? pending : null
  } catch {
    return null
  }
}
