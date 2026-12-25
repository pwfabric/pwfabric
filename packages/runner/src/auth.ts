/**
 * Auth bridge — framework-free PKCE session, ported from an earlier React
 * AuthProvider.tsx with plain
 * module state + change listeners instead of React context.
 *
 * Differences from that provider, all deliberate:
 * - FULL-PAGE redirect instead of a popup: redirect_uri is the app BASE
 *   (passed in via options by run-app from the router's base; falls back to
 *   `location.origin + location.pathname`), so the flow works on any static
 *   host without a registered `/auth/callback` route AND needs only ONE
 *   registered SPA redirect URI per app even under the path router, where
 *   every page has its own pathname. The pending record's `returnTo`
 *   restores the page login started from. The PKCE verifier is persisted
 *   across the redirect (see pkce.ts) instead of living in an in-memory
 *   provider field. The pending record stores the redirect_uri that started
 *   the flow.
 * - Token exchange / refresh are implemented directly against the issuer's
 *   token endpoint rather than through runtime's OAuth2PkceAuthProvider —
 *   the provider's `exchangeCode()` requires its own in-memory verifier
 *   (destroyed by our redirect) and isn't on the public AuthProvider
 *   interface anyway (a known upstream gap).
 * - Session/user/token SHAPES stay aligned with
 *   `@pwfabric/runtime/auth` types (type-only import).
 *
 * Kept identical to that provider: refresh-token persistence in
 * sessionStorage under a (tenant|client|scopes)-scoped key, silent restore on
 * boot with single-flight + rotation, `window.__pwfabric_getToken` host token seam.
 *
 * THE ACCESS TOKEN IS NEVER STORED. It lives in this page's memory, so every
 * full load renews it. That costs a request, and a page left while its renewal
 * is under way loses the token the issuer has just put in its place: the next
 * page then holds a used one. Nothing in a page that is gone can receive the
 * answer, so that is mended afterwards, by one silent sign-in ({@link
 * AuthBridge.init}), where the app and its issuer allow it.
 *
 * @module @pwfabric/runner/auth
 */

import type { AuthSession, AuthToken, UserIdentity } from '@pwfabric/runtime/auth'
import { isLoopbackHost } from '@pwfabric/contracts/secure-url'
import { tokenDigest } from './session-state.js'
import { createAuthTabs, digestOf, newSignIn, type SignInRecord } from './auth-tabs.js'
import type { PwappAuth } from './types.js'
import { NO_MESSAGES, type RunnerMessages } from './messages.js'
import { jwtPartJson } from './helpers.js'
import {
  askIssuer,
  asksOfThePerson,
  buildEndSessionUrl,
  endsAtIssuer,
  readPendingSignOut,
  resolveEndSession,
  signOutKeyFor,
  authScopeKey,
  buildAuthorizeUrl,
  generateCodeChallenge,
  generateCodeVerifier,
  pendingIsSilent,
  pendingKeyFor,
  refreshTokenKeyFor,
  doorScopeOf,
  savePendingPkce,
  takePendingPkce,
  resolveEndpoints,
  revocationUrlOf,
  type PkcePending,
} from './pkce.js'

// ============================================================
// TOKEN RESPONSE PARSING
// ============================================================

interface TokenEndpointResponse {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_in: number
  scope?: string
}

/** Decode user identity from JWT claims (port of OAuth2PkceAuthProvider). */
function decodeUserFromToken(token: AuthToken): UserIdentity | undefined {
  const jwt = token.idToken ?? token.accessToken
  try {
    const parts = jwt.split('.')
    if (parts.length !== 3) return undefined
    const encoded = parts[1]
    if (!encoded) return undefined
    const payload = jwtPartJson(encoded) as {
      sub?: string
      name?: string
      email?: string
      preferred_username?: string
      roles?: string[]
    }
    const email = payload.email ?? payload.preferred_username
    return {
      // A token that names nobody says so: a made-up name would be one name for everybody.
      id: payload.sub ?? '',
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(payload.roles !== undefined ? { roles: payload.roles } : {}),
    }
  } catch {
    return undefined
  }
}

function toAuthToken(data: TokenEndpointResponse, fallbackScopes: readonly string[]): AuthToken {
  return {
    accessToken: data.access_token,
    ...(data.refresh_token !== undefined ? { refreshToken: data.refresh_token } : {}),
    ...(data.id_token !== undefined ? { idToken: data.id_token } : {}),
    expiresAt: Date.now() + data.expires_in * 1000,
    scopes: data.scope?.split(' ') ?? fallbackScopes,
  }
}

/**
 * Whether an ID token carries the `nonce` the authorize request sent. No ID
 * token (a plain OAuth answer) has nothing to check; an ID token without the
 * nonce, or with another, is a replayed or injected answer and is refused.
 * The token came straight from the token endpoint over TLS, so its claims are
 * read, not its signature checked (OpenID Connect Core §3.1.3.7, 6).
 */
export function idTokenNonceMatches(idToken: string | undefined, nonce: string | undefined): boolean {
  if (!nonce || idToken === undefined) return true
  try {
    const encoded = idToken.split('.')[1]
    if (!encoded) return false
    const claims = jwtPartJson(encoded) as { nonce?: unknown }
    return claims.nonce === nonce
  } catch {
    return false
  }
}

/** Who an ID token is about. Only an ID token says it for the app: an access token's `sub` may be another for each API. */
function subjectOf(token: AuthToken | undefined): string | undefined {
  if (!token?.idToken) return undefined
  return decodeUserFromToken(token)?.id || undefined
}

/**
 * The session's id is its sign-in's (auth-tabs.ts), as a digest: the same after
 * a renewal and a reload, another one for whoever signs in next. It tells two
 * people apart whose tokens name nobody.
 */
function toSession(token: AuthToken, signIn: SignInRecord | undefined, previous?: AuthSession): AuthSession {
  // A renewal without an ID token says nothing new about the person.
  const user = !token.idToken && previous?.user ? previous.user : (decodeUserFromToken(token) ?? previous?.user)
  return {
    id: previous?.id ?? `session_${signIn ? tokenDigest(signIn.id) : Date.now()}`,
    state: 'authenticated',
    ...(user !== undefined ? { user } : {}),
    token,
    provider: 'oauth2',
    createdAt: previous?.createdAt ?? Date.now(),
    expiresAt: token.expiresAt,
  }
}

/** The `error` member of a token endpoint's refusal (RFC 6749 §5.2). */
function errorCodeOf(body: string): string | undefined {
  try {
    const { error } = JSON.parse(body) as { error?: unknown }
    return typeof error === 'string' ? error : undefined
  } catch {
    return undefined
  }
}

/** When a restore the network stopped is tried again, after the browser is online (ms, one after the other). */
const ONLINE_TRIES_AFTER_MS = [0, 1000, 5000] as const

/**
 * How long a page waits for its sign-in to be settled before it is drawn (ms):
 * for an issuer that is slow, for the other tabs' turn, for a silent sign-in to
 * leave. What is still under way then is not given up; its session comes to the
 * drawn page. Only the silent redirect is: it would take the page away.
 */
const DRAWN_WITHIN_MS = 10_000

// ============================================================
// AUTH BRIDGE
// ============================================================

export interface AuthBridge {
  /** Current session, undefined when logged out. */
  readonly session: AuthSession | undefined
  /**
   * Last user-visible auth failure, or undefined when there is none.
   *
   * Exists because a failed callback used to be a `console.warn` and nothing
   * else: the user pressed "Sign in", came back from the issuer, and landed on the
   * same anonymous page with no indication anything had gone wrong. Set on a
   * rejected callback (stale/replayed `state`) and on a failed code exchange;
   * cleared when a new login starts or a session is established. An expired
   * refresh token on boot is NOT an error — it degrades to the login button,
   * which is already the correct thing to show.
   */
  readonly lastError: string | undefined
  /**
   * Handle a redirect callback and/or silently restore a session.
   *
   * A stored refresh token the issuer refuses (`invalid_grant`) is followed by
   * ONE silent sign-in, a full redirect with `prompt=none`, before the visitor
   * is shown as signed out; `init` does not settle meanwhile, so nothing is
   * drawn. It settles after ten seconds at the latest, and a session that comes
   * later is told to the subscribers. The redirect happens only here, at the
   * start of a page: a redirect in the
   * middle of a visit would lose what is typed. It is not tried when
   *  - the app's authorize address has a `prompt` or a `max_age` of its own, or
   *    a request object that may;
   *  - the person signed out, in any tab, since they signed in, or the browser
   *    keeps no note of it (`localStorage`);
   *  - who was signed in is not known, or the scopes have no `openid`;
   *  - the app runs on a loopback address or inside a frame.
   * An issuer that cannot be reached is no refusal: the token is kept.
   */
  init(): Promise<void>
  /** Start the PKCE flow — full-page redirect to the issuer's authorize URL. */
  loginWithPkce(): void
  /**
   * Signs out: here at once, and in every tab of the sign-in. In an app whose
   * `auth.json` says `endSession` the page then leaves for the issuer, which
   * ends its own session and sends the person back to the page they were on. An
   * issuer that has no such endpoint or does not answer changes nothing about
   * the sign-out here; the next sign-in in this tab then asks it for `prompt=login`.
   * Not from inside a frame, nor where a host brokers the tokens: those pages stay.
   * The refresh token is revoked at an issuer whose discovery document names a
   * `revocation_endpoint` and that the page has asked for its endpoints.
   */
  logout(): void
  /**
   * Fresh access token (host token seam first, then session, then refresh).
   * `resource` (RFC 8707) names the API the token is for: absent, or the
   * app's own `auth.json` `resource`, it is the session's token; any other
   * resource has a token of its own, redeemed from the refresh token and
   * kept until it nears expiry. A resource that cannot be had because there
   * is no refresh token, or the issuer refused it, ends the session.
   */
  getAccessToken(resource?: string): Promise<string | undefined>
  /**
   * The token this app presents to ITS OWN door — `aud` = the app's audience.
   *
   * Distinct from `getAccessToken`, which is for the data the app reads: a
   * data token names the data API, and the platform door rightly refuses it. This
   * one is redeemed from the refresh token for `doorScope` on
   * first use and kept until it nears expiry. Undefined when the app
   * declares no audience, or when nobody is signed in.
   */
  getDoorToken(): Promise<string | undefined>
  /** Subscribe to login/logout; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
}

export interface AuthBridgeOptions {
  /**
   * Fixed redirect URI for the PKCE flow — the app's base URL (origin +
   * router base). One app = one registered SPA redirect URI at the issuer,
   * regardless of which page login starts from; the pending record's
   * `returnTo` restores the starting page after the exchange. When omitted,
   * falls back to the historical per-location behavior (origin + pathname).
   */
  readonly redirectUri?: string
  /** The app's words, for the errors the bridge reports (`bridge.*`). Default: none (every word empty). */
  readonly messages?: RunnerMessages
  /**
   * The locale the page is drawn in, asked when the visitor starts a sign-in
   * and sent as `ui_locales`. Nothing is sent without it, or when it answers
   * `undefined` (an app that declares no locale).
   */
  readonly locale?: () => string | undefined
}

/** `resource=<value>` for a token request, or nothing when the app names none. */
function resourceParam(resource: string | undefined): Record<string, string> {
  return resource ? { resource } : {}
}

/**
 * What the console says about an `auth.json` the runner draws no issuer
 * bridge for, or null when there is nothing to say. Only an `oauth2-pkce`
 * declaration without an issuer and a client id is a mistake. Any other
 * `provider` value is the app door (session-protocol §2: read from its
 * members, not from the value) — a password app used to be told its provider
 * was "unsupported, falling back to anonymous" while sign-in worked.
 */
export function authDeclarationNote(auth: PwappAuth): string | null {
  if (auth.provider !== 'oauth2-pkce' || (auth.issuer && auth.clientId)) return null
  return '[pwapp] auth.json declares oauth2-pkce without an issuer and a clientId, so the issuer sign-in is off'
}

export function createAuthBridge(auth: PwappAuth, options?: AuthBridgeOptions): AuthBridge {
  const scopeKey = authScopeKey(auth)
  const pendingKey = pendingKeyFor(scopeKey)
  const signOutKey = signOutKeyFor(scopeKey)
  const rtKey = refreshTokenKeyFor(scopeKey)
  const say = options?.messages ?? NO_MESSAGES

  let session: AuthSession | undefined
  let lastError: string | undefined
  const listeners = new Set<() => void>()
  /**
   * The session's last ID token, for the issuer to know whose session a
   * sign-out ends. IN MEMORY ONLY, like every token but the refresh token, and
   * gone with the session. A renewal need not bring one, so it is kept beside it.
   */
  let idToken: string | undefined
  /** The sign-out this page is about to take to the issuer; undefined when there is none, or it was overtaken. */
  let takingOut: object | undefined

  /** The sign-in this page is in: its session's, or while it boots the one its stored token belongs to. */
  let record: SignInRecord | undefined

  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  const setSession = (next: AuthSession | undefined): void => {
    session = next
    idToken = next ? (next.token?.idToken ?? idToken) : undefined
    if (next) lastError = undefined // a live session supersedes any past failure
    notify()
  }

  const setError = (message: string | undefined): void => {
    if (lastError === message) return
    lastError = message
    notify()
  }

  /**
   * A host that brokers the tokens (`window.__pwfabric_getToken`: a web part, a page that mounts
   * the app) is asked for them, always. Its page shares this origin with other scripts, so the
   * refresh token is not written to `sessionStorage` there: it stays in this bridge's memory.
   */
  const hostBrokersTokens = (): boolean => typeof window !== 'undefined' && typeof window.__pwfabric_getToken === 'function'

  const storedToken = (): string | undefined => {
    if (hostBrokersTokens()) return undefined
    try {
      return sessionStorage.getItem(rtKey) ?? undefined
    } catch {
      return undefined // no storage to read: a message of another tab finds nothing here
    }
  }

  const persistRefreshToken = (s: AuthSession | undefined): void => {
    const rt = s?.token?.refreshToken
    if (!rt) return
    if (hostBrokersTokens()) {
      sessionStorage.removeItem(rtKey)
      return
    }
    sessionStorage.setItem(rtKey, rt)
    if (record) tabs.store(record)
  }

  /** Nothing of a sign-in is left in this tab's storage. */
  const forgetStored = (): void => {
    try {
      sessionStorage.removeItem(rtKey)
    } catch {
      /* no storage to reach: what this page holds in memory is still dropped */
    }
    tabs.forget()
  }

  /** The refresh token this page holds: its session's, or while it boots the stored one. */
  const heldToken = (): string | undefined => (session ? session.token?.refreshToken : storedToken())

  /** Holds `token` from now on, in the session and beside it. */
  const take = (token: string, next: SignInRecord): void => {
    record = next
    try {
      if (session?.token) {
        session = { ...session, token: { ...session.token, refreshToken: token } }
        persistRefreshToken(session)
      } else if (!hostBrokersTokens()) {
        sessionStorage.setItem(rtKey, token)
        tabs.store(next)
      }
    } catch {
      /* no storage to write: the token is kept in memory */
    }
  }

  // The other tabs of this app (auth-tabs.ts): a rotated token is told to them, a missed one asked for.
  const tabs = createAuthTabs(scopeKey, {
    off: hostBrokersTokens,
    held: () => {
      const token = heldToken()
      const of = record ?? tabs.stored()
      return token && of ? { token, record: of } : undefined
    },
    onRotated: (from, to, turn) => {
      // Only the tab that still holds the replaced token is the same sign-in.
      if (heldToken() !== from) return
      const of = record ?? tabs.stored() ?? newSignIn()
      take(to, { ...of, turn: turn ?? of.turn + 1 })
    },
    onRenewed: (id, token, turn) => {
      const of = record ?? tabs.stored()
      if (of?.id === id && turn > of.turn && heldToken()) take(token, { ...of, turn })
    },
    onSignedOut: (id) => {
      if ((record ?? tabs.stored())?.id === id) endSession()
    },
  })

  /**
   * Why the last token request brought nothing: the issuer's error code, or
   * `refused` for a 4xx that names none; undefined when it answered, or could
   * not (a network error, a 5xx, a 408 or a 429), which refuses nothing.
   */
  let refusal: string | undefined

  async function postTokenEndpoint(body: Record<string, string>): Promise<TokenEndpointResponse | null> {
    refusal = undefined
    try {
      // Resolved here rather than at construction: the endpoints may come from
      // the issuer's discovery document, and building a bridge must not become
      // an async act — `run-app` constructs one before it has a chance to
      // await anything, and every surface would pay the round trip.
      const { tokenUrl } = await resolveEndpoints(auth)
      return await askIssuer(async (signal) => {
        const res = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(body),
          signal,
        })
        if (res.ok) return (await res.json()) as TokenEndpointResponse
        const text = await res.text()
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) refusal = errorCodeOf(text) ?? 'refused'
        console.error(`[pwapp] token endpoint ${res.status}:`, text.slice(0, 300))
        return null
      })
    } catch (err) {
      console.error('[pwapp] token endpoint unreachable:', err)
      return null
    }
  }

  /**
   * Signs in with the code a redirect brought back.
   *
   * THE SIGN-IN HAS ITS ID BEFORE THE ISSUER IS ASKED, here and in the tab's
   * storage, in place of the one before. The answer may come long after, to a
   * page whose person has signed out, or that was left and comes back out of
   * the back/forward cache after somebody else signed in: it counts only while
   * this is still the tab's sign-in.
   */
  async function exchangeCode(code: string, pending: PkcePending): Promise<void> {
    const { silent } = pending
    // The person signed out in another tab while this one was at the issuer.
    if (silent && !tabs.stayed(silent)) return
    // A silent one goes on, in this tab and in those that share it: one id, so a sign-out anywhere still ends it everywhere.
    const of: SignInRecord = silent ?? { ...newSignIn(), ...tabs.reserve() }
    forgetStored()
    record = of
    if (!hostBrokersTokens()) tabs.store(of)
    // Without a storage that keeps it, the page's memory alone decides.
    const noted = tabs.stored()?.id === of.id
    const isCurrent = (): boolean => record?.id === of.id && (!noted || tabs.stored()?.id === of.id) && (silent ? tabs.stayed(of) : !tabs.ended(of))
    const next = await askForCode(code, pending, of)
    const samePerson = next !== undefined && (!silent || (await isSamePerson(silent, next.token)))
    const current = isCurrent()
    if (!next || !samePerson || !current) {
      if (tabs.stored()?.id === of.id) forgetStored()
      if (record?.id === of.id) record = undefined
      setError(current && !silent ? say('bridge.exchangeFailed') : undefined)
      return
    }
    if (silent) record = { ...of, turn: Math.max(of.turn, tabs.turnOf(of.id)) + 1 }
    // The issuer has let somebody in since the last sign-out: that one is done with.
    sessionStorage.removeItem(signOutKey)
    persistRefreshToken(next)
    if (silent && next.token?.refreshToken) tabs.renewed(record as SignInRecord, next.token.refreshToken)
    setSession(next)
    await noteWho()
  }

  /** The session the issuer gives for a code; undefined when it gives none, or one that is not for this request. */
  async function askForCode(code: string, pending: PkcePending, of: SignInRecord): Promise<AuthSession | undefined> {
    const data = await postTokenEndpoint({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      client_id: auth.clientId,
      code_verifier: pending.verifier,
      ...resourceParam(auth.resource),
    })
    if (!data) return undefined
    if (!idTokenNonceMatches(data.id_token, pending.nonce)) {
      console.error('[pwapp] the ID token does not carry the nonce this sign-in sent; refused')
      return undefined
    }
    return toSession(toAuthToken(data, auth.scopes), of)
  }

  /** Whether a redemption's answer is the person's who is signed in: a token of somebody else's sign-in may have got in. True when it does not say. */
  async function isStillThePerson(token: AuthToken): Promise<boolean> {
    const sub = subjectOf(token)
    if (sub === undefined) return true
    const before = subjectOf(session?.token)
    if (before !== undefined) return before === sub
    return !record?.who || isSamePerson(record, token)
  }

  /** Whether an ID token is about the person `of` began with. False when either is not known. */
  async function isSamePerson(of: SignInRecord, token: AuthToken | undefined): Promise<boolean> {
    const sub = subjectOf(token)
    return sub !== undefined && of.who !== undefined && (await digestOf(of, sub)) === of.who
  }

  /** Notes who the sign-in is, once: after the token is safe, never before. */
  async function noteWho(): Promise<void> {
    const of = record
    const sub = subjectOf(session?.token)
    if (!of || of.who || !sub || hostBrokersTokens()) return
    try {
      const who = await digestOf(of, sub)
      // Meanwhile another tab may have rotated the token, or the person signed out.
      if (record?.id !== of.id) return
      record = { ...record, who }
      tabs.store(record)
    } catch {
      /* no digest here (not a secure context): no silent sign-in later */
    }
  }

  /**
   * The refresh token to send now. This tab may hold a used one: another tab
   * rotated it unheard, or this page comes back out of the browser's
   * back/forward cache after the tab went on. The newer one is taken from the
   * tab's storage, else asked of the other tabs. Undefined when there is a newer
   * one and nobody hands it over: a token known to be used is NEVER sent, since
   * an issuer that detects reuse ends the sign-in in every tab.
   */
  async function usableToken(): Promise<string | undefined> {
    const kept = tabs.stored()
    const keptToken = storedToken()
    if (record && kept && keptToken && kept.id === record.id && kept.turn > record.turn) take(keptToken, kept)
    if (record && tabs.behind(record)) {
      const newer = await tabs.ask(record)
      if (newer && newer.record.turn > record.turn) take(newer.token, newer.record)
      // Looked at once more: nobody answered, or the tabs went on meanwhile, or this one was told in the ordinary way.
      if (!record || tabs.behind(record)) return undefined
    }
    return heldToken()
  }

  /** Redeems the refresh token with `params`, and carries the one that replaces it into the session. Runs in {@link serially}. */
  async function redeem(params: Record<string, string>): Promise<{ readonly data: TokenEndpointResponse; readonly refreshToken: string } | null> {
    const of = record
    let sent: string | undefined
    // Twice at most: refused, and another tab turns out to have rotated the token meanwhile (a browser without locks).
    for (let turn = 0; turn < 2; turn++) {
      const refreshToken = await usableToken()
      if (!refreshToken || refreshToken === sent) {
        refusal = 'invalid_grant'
        return null
      }
      sent = refreshToken
      const data = await postTokenEndpoint({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: auth.clientId, ...params })
      // Signed out while the issuer answered, here or in another tab: the answer belongs to nobody.
      if (record?.id !== of?.id || (of && tabs.signedOutOf(of))) {
        refusal = 'signed_out'
        return null
      }
      if (data) {
        // An issuer MAY rotate; without a new token the old one stays good.
        const replaced = data.refresh_token ?? refreshToken
        // Kept at once: a page may be left at any moment.
        const next = replaced === refreshToken ? undefined : { ...(record ?? newSignIn()), turn: (record?.turn ?? 0) + 1 }
        if (next) take(replaced, next)
        if (!(await isStillThePerson(toAuthToken(data, auth.scopes)))) {
          console.error('[pwapp] the renewed session is another person\'s; refused')
          endSession()
          refusal = 'other_person'
          return null
        }
        if (next) tabs.rotated(next, refreshToken, replaced)
        return { data, refreshToken: replaced }
      }
      if (refusal !== 'invalid_grant') return null
    }
    return null
  }

  async function renewSession(): Promise<boolean> {
    const answer = await redeem(resourceParam(auth.resource))
    if (!answer) return false
    const token = toAuthToken({ ...answer.data, refresh_token: answer.refreshToken }, auth.scopes)
    // Signed out while that was looked at.
    if (!record || tabs.signedOutOf(record)) {
      refusal = 'signed_out'
      return false
    }
    const next = toSession(token, record, session)
    persistRefreshToken(next)
    setSession(next)
    await noteWho()
    return true
  }

  // Single-flight the silent restore (mirrors that provider's restorePromise
  // guard — a refresh token is single-use, two racing calls would burn it).
  let restorePromise: Promise<SignInRecord | undefined> | null = null

  // THE DOOR TOKEN IS A SECOND TOKEN, NOT A SECOND SESSION.
  //
  // The session's token is for the data the app reads. The door token is for
  // the app itself, minted from the same refresh token for a different
  // audience. Kept beside the session, never inside it: `getAccessToken`
  // must keep returning the data token, and a sign-out drops both.
  let doorToken: { readonly value: string; readonly expiresAt: number } | undefined
  let doorPromise: Promise<string | undefined> | null = null

  // EVERY REDEMPTION OF THE REFRESH TOKEN RUNS ONE AT A TIME. An issuer that
  // rotates refresh tokens retires the one it was given, so two requests for
  // two resources (or the door and a resource) racing on the same token would
  // burn it: the second would be refused and the visitor signed out.
  //
  // AND ACROSS TABS. A duplicated tab starts with a copy of this tab's
  // sessionStorage, so two tabs hold one refresh token. When one redeems it,
  // the other's copy is retired, and its next renewal would be reuse: an
  // issuer that detects reuse revokes the session in both. So every tab of an
  // app takes one lock (the Web Locks API) around a redemption, and a tab that
  // rotates the token tells the others (BroadcastChannel); a tab still holding
  // the token it replaced takes the new one. A tab of another sign-in holds
  // another token and ignores the message. A tab that was not there to hear it
  // finds the note (auth-tabs.ts) and asks, inside its turn.
  let redeemChain: Promise<unknown> = Promise.resolve()
  const lockName = `pwapp-auth:${scopeKey}`
  const locks = typeof navigator !== 'undefined' ? (navigator as { locks?: { request<T>(name: string, task: () => Promise<T>): Promise<T> } }).locks : undefined
  const acrossTabs = <T>(task: () => Promise<T>): Promise<T> =>
    locks
      ? locks.request(lockName, async () => {
          // A message the last holder posted before letting go is read first.
          await new Promise((resolve) => setTimeout(resolve, 0))
          return task()
        })
      : task()
  const serially = <T>(task: () => Promise<T>): Promise<T> => {
    const run = redeemChain.then(
      () => acrossTabs(task),
      () => acrossTabs(task)
    )
    redeemChain = run.catch(() => undefined)
    return run
  }

  async function redeemDoorToken(scope: string): Promise<string | undefined> {
    return serially(async () => {
      if (!session?.token?.refreshToken) return undefined
      const answer = await redeem({ scope })
      if (!answer) return undefined
      doorToken = { value: answer.data.access_token, expiresAt: Date.now() + (answer.data.expires_in ?? 3600) * 1000 }
      return doorToken.value
    })
  }

  // ONE ACCESS TOKEN PER RESOURCE (RFC 8707).
  //
  // A connection may name the `resource` its API verifies tokens for. The
  // session's own token is for `auth.resource`; any other resource's token is
  // redeemed from the refresh token (`resource=` on the refresh grant) the
  // first time it is needed, kept until it nears expiry, and dropped on
  // sign-out. A token that cannot be had because the session holds no refresh
  // token, or because the issuer refused the refresh grant (4xx), ends the
  // session: the visitor is asked to sign in again, never left with requests
  // that go out anonymous. An issuer that was merely unreachable is not an
  // end of session.
  const resourceTokens = new Map<string, { readonly value: string; readonly expiresAt: number }>()
  const resourcePromises = new Map<string, Promise<string | undefined>>()
  const SKEW_MS = 30_000

  /** The visitor can no longer be kept signed in: back to the sign-in button. */
  function endSession(): void {
    forgetStored()
    record = undefined
    restorePromise = null
    doorToken = undefined
    doorPromise = null
    resourceTokens.clear()
    resourcePromises.clear()
    setSession(undefined)
  }

  function redeemResourceToken(resource: string): Promise<string | undefined> {
    return serially(async () => {
      const kept = resourceTokens.get(resource)
      if (kept && kept.expiresAt - SKEW_MS > Date.now()) return kept.value
      if (!session) return undefined
      if (!session.token?.refreshToken) {
        endSession()
        return undefined
      }
      const answer = await redeem({ resource })
      if (!answer) {
        if (refusal) endSession()
        return undefined
      }
      resourceTokens.set(resource, { value: answer.data.access_token, expiresAt: Date.now() + (answer.data.expires_in ?? 3600) * 1000 })
      return answer.data.access_token
    })
  }

  async function tokenForResource(resource: string): Promise<string | undefined> {
    const kept = resourceTokens.get(resource)
    if (kept && kept.expiresAt - SKEW_MS > Date.now()) return kept.value
    let pending = resourcePromises.get(resource)
    if (!pending) {
      pending = redeemResourceToken(resource).finally(() => {
        resourcePromises.delete(resource)
      })
      resourcePromises.set(resource, pending)
    }
    return pending
  }

  /**
   * The session of the stored refresh token. Answers the sign-in that was
   * refused (`invalid_grant`), for {@link silently} to stand in for; undefined
   * in every other case.
   */
  async function restore(): Promise<SignInRecord | undefined> {
    if (session || !storedToken()) return undefined
    // Without a record it is a sign-in from before there was one.
    const of = tabs.stored() ?? { ...newSignIn(), ...tabs.reserve() }
    record = of
    // Signed out in another tab while this one slept.
    if (tabs.over(of)) {
      endSession()
      return undefined
    }
    if (await renewSession()) return undefined
    // A page that is being left ends here too: what is stored is the next page's.
    if (!refusal) {
      setError(say('bridge.issuerUnreachable'))
      whenOnline()
      return undefined
    }
    const wasRefused = refusal === 'invalid_grant'
    forgetStored()
    record = undefined
    // The issuer was slow, and has answered after all.
    if (lastError === say('bridge.issuerUnreachable')) setError(undefined)
    return wasRefused ? of : undefined
  }

  /**
   * Tries again when the browser says it is online. It says so a moment before
   * a request gets through, so more than once; then at the next time it says it.
   */
  let awaitingOnline = false
  function whenOnline(): void {
    if (awaitingOnline) return
    awaitingOnline = true
    const again = async (): Promise<void> => {
      for (const wait of ONLINE_TRIES_AFTER_MS) {
        await new Promise((resolve) => setTimeout(resolve, wait))
        await serially(restore)
        if (session || !storedToken()) break
      }
      awaitingOnline = false
      if (!session && storedToken()) whenOnline()
    }
    globalThis.addEventListener?.('online', () => void again(), { once: true })
  }

  /** Leaves for the issuer with `prompt=none`, in place of the sign-in `of`; returns when that is not done (see {@link AuthBridge.init}). */
  async function silently(of: SignInRecord): Promise<void> {
    if (drawn || !of.who || !auth.scopes?.includes('openid') || !tabs.stayed(of)) return
    if (isLoopbackHost(location.hostname) || isFramed()) return
    let authorizeUrl: string
    try {
      authorizeUrl = (await resolveEndpoints(auth)).authorizeUrl
    } catch {
      return
    }
    if (drawn || asksOfThePerson(authorizeUrl)) return
    const request = await authorizeRequest(authorizeUrl, { ...of, who: of.who })
    if (drawn) {
      sessionStorage.removeItem(pendingKey)
      return
    }
    leaving = true
    // In place of this page: Back does not lead to it, and the person comes back to where they were.
    location.replace(request)
    // Nothing is drawn while the page is on its way out; `init` sees to it that this ends.
    await new Promise(() => undefined)
  }

  /** Whether the page has been given to the visitor: from then on nothing takes it away from them. */
  let drawn = false
  /** Whether the page is on its way to the issuer. */
  let leaving = false

  /** The page is drawn although its sign-in is not settled. */
  function drawAnyway(): void {
    drawn = true
    if (leaving) {
      // The issuer does not answer: the page stays, signed out.
      leaving = false
      if (typeof window !== 'undefined') window.stop?.()
      sessionStorage.removeItem(pendingKey)
    } else setError(say('bridge.issuerUnreachable'))
  }

  /** Writes the pending record of a sign-in and returns the address that starts it. */
  async function authorizeRequest(authorizeUrl: string, silent?: PkcePending['silent'], uiLocales?: string, anew = false): Promise<string> {
    const verifier = generateCodeVerifier()
    const state = generateCodeVerifier().slice(0, 32)
    const nonce = generateCodeVerifier().slice(0, 32)
    const challenge = await generateCodeChallenge(verifier)
    // The redirect target is the app BASE (options.redirectUri) — one
    // registered SPA redirect URI per app even under the path router,
    // where every page has its own pathname. `returnTo` brings the user
    // back to the page they pressed "Sign in" on. Without options the
    // shell's own location is the target (hash-router-era behavior).
    const redirectUri = appBase()
    savePendingPkce(sessionStorage, pendingKey, { state, verifier, redirectUri, returnTo: here(), nonce, ...(silent ? { silent } : {}) })
    return buildAuthorizeUrl(auth, { challenge, state, redirectUri, authorizeUrl, nonce, ...(uiLocales ? { uiLocales } : {}), ...(silent ? { silent: true } : {}), anew })
  }

  /** The page the person is on, to bring them back to it. */
  const here = (): string => location.pathname + location.search + location.hash

  /** Whether this page is inside another one: an issuer does not let itself be shown there. */
  const isFramed = (): boolean => window.top !== window.self

  /** The sign-out the issuer has not confirmed yet, in an app that takes it there. */
  const unconfirmed = () => (endsAtIssuer(auth) ? readPendingSignOut(sessionStorage, signOutKey) : undefined)

  /** The app's one registered address at the issuer, for coming back from a sign-in and from a sign-out. */
  const appBase = (): string => options?.redirectUri ?? location.origin + location.pathname

  /**
   * Leaves for the issuer to end its session too. The person is signed out here
   * already. The note is written first and stays until the issuer sends them
   * back with its `state`: whatever goes wrong, the next sign-in asks who it is.
   */
  async function endAtIssuer(hint: string | undefined): Promise<void> {
    const mine = {}
    takingOut = mine
    let state: string | undefined = generateCodeVerifier().slice(0, 32)
    try {
      sessionStorage.setItem(signOutKey, JSON.stringify({ state, returnTo: here() }))
    } catch {
      state = undefined // nothing to know it by when it comes back: the person lands on the app's base
    }
    if (isFramed()) return
    try {
      const endSessionUrl = await resolveEndSession(auth)
      // A sign-in began meanwhile, or the page was left: nothing takes the person away from that.
      if (takingOut !== mine) return
      location.assign(buildEndSessionUrl(endSessionUrl, { client_id: auth.clientId, post_logout_redirect_uri: appBase(), state, id_token_hint: hint, ui_locales: options?.locale?.() }))
    } catch (err) {
      console.error('[pwapp] signed out, but not at the issuer:', err)
    }
  }

  /**
   * Tells the issuer that a refresh token is done with (RFC 7009), so a copy of
   * it is worth nothing after the sign-out. Best effort, and nothing waits for
   * it: the person is signed out here already. It outlives the page.
   */
  async function revoke(token: string): Promise<void> {
    try {
      const address = await revocationUrlOf(auth)
      if (!address) return
      await fetch(address, { method: 'POST', keepalive: true, body: new URLSearchParams({ token, token_type_hint: 'refresh_token', client_id: auth.clientId }) })
    } catch (err) {
      console.error('[pwapp] signed out, but the refresh token was not revoked:', err)
    }
  }

  /**
   * Puts the address back to the page a sign-in started from. With the origin:
   * a path of two slashes (`//x/`) is an address on another host by itself, and
   * the browser refuses it.
   */
  function comeBackTo(path: string): void {
    try {
      history.replaceState(null, '', location.origin + path)
    } catch (err) {
      console.error('[pwapp] the address could not be put back:', err)
    }
  }

  /** Ends the session when the person signed out elsewhere and this page did not hear of it. */
  function endIfSignedOut(): void {
    if (record && tabs.signedOutOf(record)) endSession()
    else if (session) tabs.keep()
  }
  // A page that comes back out of the browser's back/forward cache heard nothing meanwhile: judged as at a page start, before it does anything else.
  globalThis.addEventListener?.('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted && tabs.over(record)) endSession()
  })
  // The next page finds the note, whatever the app did to the storage.
  globalThis.addEventListener?.('pagehide', () => {
    takingOut = undefined
    if (session) tabs.keep()
  })

  /** What {@link AuthBridge.init} does. */
  async function start(): Promise<void> {
    // 1) Redirect callback? (`?code=&state=` on the shell URL; the pending
    // record carries the redirect_uri that started the flow.)
    const params = new URLSearchParams(location.search)
    const code = params.get('code')
    const state = params.get('state')
    // Back from signing out at the issuer. Only the `state` this tab sent is one, and the page comes from the tab's note, never from the address.
    const signedOut = unconfirmed()
    if (!code && state && signedOut?.state === state) {
      sessionStorage.removeItem(signOutKey)
      comeBackTo(signedOut.returnTo)
    }
    // A silent sign-in that came back with anything but a code: signed out, with nothing to say about it.
    if (!code && state && pendingIsSilent(sessionStorage, pendingKey, state)) {
      const pending = takePendingPkce(sessionStorage, pendingKey, state)
      comeBackTo(pending?.returnTo ?? location.pathname + location.hash)
      return
    }
    if (code && state) {
      const pending = takePendingPkce(sessionStorage, pendingKey, state)
      if (pending) {
        // Restore the page login started from (the redirect landed on the
        // app base). Runs BEFORE the first route (run-app awaits init), so
        // the router's first render picks the restored path up, and before
        // the code is exchanged: a slow issuer does not hold the page back.
        // Fallback: clean the query string, keep path + hash so the router routes.
        comeBackTo(pending.returnTo ?? location.pathname + location.hash)
        await exchangeCode(code, pending)
        return
      }
      console.error('[pwapp] auth callback ignored — no matching PKCE state (stale or replayed)')
      setError(say('bridge.invalidCallback'))
    }

    // 2) Silent restore from a persisted refresh token — no user prompt.
    if (hostBrokersTokens()) {
      forgetStored()
      return
    }
    if (!sessionStorage.getItem(rtKey)) return
    // The token is read when this tab's turn comes, not before: a duplicated
    // tab booting beside its twin finds the token the twin just rotated.
    restorePromise ??= serially(restore)
    const refused = await restorePromise
    restorePromise = null
    if (refused) await silently(refused)
  }

  return {
    get session() {
      return session
    },

    get lastError() {
      return lastError
    },

    async init(): Promise<void> {
      drawn = false
      const settled = start().catch((err: unknown) => {
        // Whatever it was, the page is drawn: without a session, not blank.
        console.error('[pwapp] the sign-in could not be settled; the page goes on without it:', err)
      })
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          drawAnyway()
          resolve()
        }, DRAWN_WITHIN_MS)
      })
      await Promise.race([settled, late])
      clearTimeout(timer)
      drawn = true
    },

    loginWithPkce(): void {
      setError(undefined) // a fresh attempt clears the previous failure
      const uiLocales = options?.locale?.()
      takingOut = undefined
      // Signed out, and the issuer has not said that it knows: it might let the last person in again.
      const anew = !!unconfirmed()
      void (async () => {
        // The issuer is asked BEFORE the pending record is written: a failed
        // lookup must not leave a verifier in storage that no redirect will
        // ever come back to consume.
        let authorizeUrl: string
        try {
          authorizeUrl = (await resolveEndpoints(auth)).authorizeUrl
        } catch (err) {
          console.error('[pwapp] identity issuer unreachable:', err)
          setError(say('bridge.issuerUnreachable'))
          return
        }
        location.assign(await authorizeRequest(authorizeUrl, undefined, uiLocales, anew))
      })()
    },

    logout(): void {
      // Once per sign-out: with nobody signed in there is nothing to take to the issuer.
      const atIssuer = endsAtIssuer(auth) && !hostBrokersTokens() && !!(session || heldToken())
      const hint = idToken
      const refreshToken = hostBrokersTokens() ? undefined : heldToken()
      // Before anything is dropped: the other tabs of this sign-in end theirs, and none signs in again by itself.
      tabs.signedOut(record ?? tabs.stored())
      endSession()
      if (refreshToken) void revoke(refreshToken)
      if (atIssuer) void endAtIssuer(hint)
    },
    async getDoorToken(): Promise<string | undefined> {
      const scope = doorScopeOf(auth)
      endIfSignedOut()
      if (!scope || !session) return undefined
      if (doorToken && doorToken.expiresAt - 30_000 > Date.now()) return doorToken.value
      if (!doorPromise) {
        doorPromise = redeemDoorToken(scope).finally(() => {
          doorPromise = null
        })
      }
      return doorPromise
    },

    async getAccessToken(resource?: string): Promise<string | undefined> {
      // Host token seam: a host that signs the person in itself brokers the
      // tokens — no PKCE flow at all. Use it when present.
      const hostToken = window.__pwfabric_getToken
      if (typeof hostToken === 'function') {
        try {
          const t = await hostToken(resource ?? auth.resource)
          if (t) return t
        } catch {
          /* fall through to the PKCE session */
        }
      }
      endIfSignedOut()
      const token = session?.token
      if (!token) return undefined
      // A resource that is not the session's own has a token of its own.
      if (resource !== undefined && resource !== auth.resource) return tokenForResource(resource)
      // 30s clock-skew guard before the hard expiry.
      if (token.expiresAt - 30_000 > Date.now()) return token.accessToken
      if (!token.refreshToken) return undefined
      // The renewal reads the session when its turn comes, not when it was
      // asked for: a caller queued behind another renewal (or a resource or
      // door redemption) finds the token already renewed, or the refresh token
      // already rotated. Sending the retired one would be reuse, and an issuer
      // that detects reuse revokes the whole session.
      const renewed = await serially(async () => {
        const now = session?.token
        if (!now) return false
        if (now.expiresAt - 30_000 > Date.now()) return true
        if (!now.refreshToken) return false
        if (await renewSession()) return true
        // Refused in the middle of a visit: signed out, in place. Never a redirect here.
        if (refusal) endSession()
        return false
      })
      return renewed ? session?.token?.accessToken : undefined
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
