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
 * @module @pwfabric/runner/auth
 */

import type { AuthSession, AuthToken, UserIdentity } from '@pwfabric/runtime/auth'
import type { PwappAuth } from './types.js'
import { NO_MESSAGES, type RunnerMessages } from './messages.js'
import {
  authScopeKey,
  buildAuthorizeUrl,
  generateCodeChallenge,
  generateCodeVerifier,
  pendingKeyFor,
  refreshTokenKeyFor,
  doorScopeOf,
  savePendingPkce,
  takePendingPkce,
  resolveEndpoints,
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
    const payload = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))) as {
      sub?: string
      name?: string
      email?: string
      preferred_username?: string
      roles?: string[]
    }
    const email = payload.email ?? payload.preferred_username
    return {
      id: payload.sub ?? 'unknown',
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
    const claims = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))) as { nonce?: unknown }
    return claims.nonce === nonce
  } catch {
    return false
  }
}

function toSession(token: AuthToken, previous?: AuthSession): AuthSession {
  const user = decodeUserFromToken(token) ?? previous?.user
  return {
    id: previous?.id ?? `session_${Date.now()}`,
    state: 'authenticated',
    ...(user !== undefined ? { user } : {}),
    token,
    provider: 'oauth2',
    createdAt: previous?.createdAt ?? Date.now(),
    expiresAt: token.expiresAt,
  }
}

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
  /** Handle a redirect callback and/or silently restore a session. */
  init(): Promise<void>
  /** Start the PKCE flow — full-page redirect to the issuer's authorize URL. */
  loginWithPkce(): void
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
  const rtKey = refreshTokenKeyFor(scopeKey)
  const say = options?.messages ?? NO_MESSAGES

  let session: AuthSession | undefined
  let lastError: string | undefined
  const listeners = new Set<() => void>()

  const notify = (): void => {
    for (const listener of listeners) listener()
  }

  const setSession = (next: AuthSession | undefined): void => {
    session = next
    if (next) lastError = undefined // a live session supersedes any past failure
    notify()
  }

  const setError = (message: string | undefined): void => {
    lastError = message
    notify()
  }

  /**
   * A host that brokers the tokens (`window.__pwfabric_getToken`: a web part, a page that mounts
   * the app) is asked for them, always. Its page shares this origin with other scripts, so the
   * refresh token is not written to `sessionStorage` there: it stays in this bridge's memory.
   */
  const hostBrokersTokens = (): boolean => typeof window !== 'undefined' && typeof window.__pwfabric_getToken === 'function'

  const persistRefreshToken = (s: AuthSession | undefined): void => {
    const rt = s?.token?.refreshToken
    if (!rt) return
    if (hostBrokersTokens()) {
      sessionStorage.removeItem(rtKey)
      return
    }
    sessionStorage.setItem(rtKey, rt)
  }

  // The other tabs of this app: a rotated refresh token is told to them (see `serially`).
  const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`pwapp-auth:${scopeKey}`) : null
  tabs?.addEventListener('message', (event: MessageEvent) => {
    const m = event.data as { type?: unknown; from?: unknown; to?: unknown } | null
    if (!m || m.type !== 'rotated' || typeof m.from !== 'string' || typeof m.to !== 'string') return
    // Only the tab that still holds the replaced token is the same sign-in:
    // in its session, or, while it is still booting, in its storage.
    try {
      if (session?.token) {
        if (session.token.refreshToken !== m.from) return
        session = { ...session, token: { ...session.token, refreshToken: m.to } }
        persistRefreshToken(session)
      } else if (!hostBrokersTokens() && sessionStorage.getItem(rtKey) === m.from) {
        sessionStorage.setItem(rtKey, m.to)
      }
    } catch {
      /* no storage to read or write: the token is kept in memory */
    }
  })
  /** Tells the other tabs that `from` was replaced by `to`. A host that brokers the tokens keeps them to itself. */
  const announceRotation = (from: string | undefined, to: string | undefined): void => {
    if (!from || !to || from === to || hostBrokersTokens()) return
    try {
      tabs?.postMessage({ type: 'rotated', from, to })
    } catch {
      /* a closed channel: the other tabs renew on their own */
    }
  }

  /** The status of the last token request the issuer REFUSED (a 4xx), or 0 when it answered or was not reached. */
  let lastRefusal = 0

  async function postTokenEndpoint(body: Record<string, string>): Promise<TokenEndpointResponse | null> {
    lastRefusal = 0
    try {
      // Resolved here rather than at construction: the endpoints may come from
      // the issuer's discovery document, and building a bridge must not become
      // an async act — `run-app` constructs one before it has a chance to
      // await anything, and every surface would pay the round trip.
      const { tokenUrl } = await resolveEndpoints(auth)
      const res = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body),
      })
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) lastRefusal = res.status
        console.error(`[pwapp] token endpoint ${res.status}:`, (await res.text()).slice(0, 300))
        return null
      }
      return (await res.json()) as TokenEndpointResponse
    } catch (err) {
      console.error('[pwapp] token endpoint unreachable:', err)
      return null
    }
  }

  async function exchangeCode(code: string, verifier: string, redirectUri: string, nonce?: string): Promise<boolean> {
    const data = await postTokenEndpoint({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: auth.clientId,
      code_verifier: verifier,
      ...resourceParam(auth.resource),
    })
    if (!data) return false
    if (!idTokenNonceMatches(data.id_token, nonce)) {
      console.error('[pwapp] the ID token does not carry the nonce this sign-in sent; refused')
      return false
    }
    const next = toSession(toAuthToken(data, auth.scopes))
    persistRefreshToken(next)
    setSession(next)
    return true
  }

  async function refreshWith(refreshToken: string): Promise<boolean> {
    const data = await postTokenEndpoint({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: auth.clientId,
      ...resourceParam(auth.resource),
    })
    if (!data) return false
    // SPA refresh tokens may ROTATE — keep the old one when none returned.
    const token = toAuthToken({ ...data, refresh_token: data.refresh_token ?? refreshToken }, auth.scopes)
    const next = toSession(token, session)
    persistRefreshToken(next)
    setSession(next)
    announceRotation(refreshToken, token.refreshToken)
    return true
  }

  // Single-flight the silent restore (mirrors that provider's restorePromise
  // guard — a refresh token is single-use, two racing calls would burn it).
  let restorePromise: Promise<boolean> | null = null

  // THE DOOR TOKEN IS A SECOND TOKEN, NOT A SECOND SESSION.
  //
  // The session's token is for the data the app reads. The door token is for
  // the app itself, minted from the same refresh token for a different
  // audience. Kept beside the session, never inside it: `getAccessToken`
  // must keep returning the data token, and a sign-out drops both.
  let doorToken: { readonly value: string; readonly expiresAt: number } | undefined
  let doorPromise: Promise<string | undefined> | null = null

  /** The refresh token was rotated by an answer: keep the new one, without touching the data token. */
  function adoptRotatedRefreshToken(data: TokenEndpointResponse): void {
    if (data.refresh_token && session?.token && data.refresh_token !== session.token.refreshToken) {
      const previous = session.token.refreshToken
      session = { ...session, token: { ...session.token, refreshToken: data.refresh_token } }
      persistRefreshToken(session)
      announceRotation(previous, data.refresh_token)
    }
  }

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
  // another token and ignores the message.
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
      const refreshToken = session?.token?.refreshToken
      if (!refreshToken) return undefined
      const data = await postTokenEndpoint({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: auth.clientId,
        scope,
      })
      if (!data) return undefined
      doorToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 }
      // An issuer may rotate the refresh token on every redemption. Carry the
      // new one into the session, so the data token's own renewal does not
      // fail on a retired credential.
      adoptRotatedRefreshToken(data)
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
    sessionStorage.removeItem(rtKey)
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
      const refreshToken = session.token?.refreshToken
      if (!refreshToken) {
        endSession()
        return undefined
      }
      const data = await postTokenEndpoint({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: auth.clientId,
        resource,
      })
      if (!data) {
        if (lastRefusal !== 0) endSession()
        return undefined
      }
      resourceTokens.set(resource, { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 })
      adoptRotatedRefreshToken(data)
      return data.access_token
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

  return {
    get session() {
      return session
    },

    get lastError() {
      return lastError
    },

    async init(): Promise<void> {
      // 1) Redirect callback? (`?code=&state=` on the shell URL; the pending
      // record carries the redirect_uri that started the flow.)
      const params = new URLSearchParams(location.search)
      const code = params.get('code')
      const state = params.get('state')
      if (code && state) {
        const pending = takePendingPkce(sessionStorage, pendingKey, state)
        if (pending) {
          const exchanged = await exchangeCode(code, pending.verifier, pending.redirectUri, pending.nonce)
          if (!exchanged) {
            setError(say('bridge.exchangeFailed'))
          }
          // Restore the page login started from (the redirect landed on the
          // app base). Runs BEFORE the first route (run-app awaits init), so
          // the router's first render picks the restored path up. Fallback:
          // clean the query string, keep path + hash so the router routes.
          history.replaceState(null, '', pending.returnTo ?? location.pathname + location.hash)
          return
        }
        console.error('[pwapp] auth callback ignored — no matching PKCE state (stale or replayed)')
        setError(say('bridge.invalidCallback'))
      }

      // 2) Silent restore from a persisted refresh token — no user prompt.
      if (hostBrokersTokens()) {
        sessionStorage.removeItem(rtKey)
        return
      }
      if (!sessionStorage.getItem(rtKey)) return
      // The token is read when this tab's turn comes, not before: a duplicated
      // tab booting beside its twin finds the token the twin just rotated.
      if (!restorePromise)
        restorePromise = serially(() => {
          const storedRt = sessionStorage.getItem(rtKey)
          return storedRt ? refreshWith(storedRt) : Promise.resolve(false)
        })
      const ok = await restorePromise
      restorePromise = null
      if (!ok) sessionStorage.removeItem(rtKey) // stale/expired → back to the login button
    },

    loginWithPkce(): void {
      setError(undefined) // a fresh attempt clears the previous failure
      const uiLocales = options?.locale?.()
      void (async () => {
        const verifier = generateCodeVerifier()
        const state = generateCodeVerifier().slice(0, 32)
        const nonce = generateCodeVerifier().slice(0, 32)
        const challenge = await generateCodeChallenge(verifier)
        // The redirect target is the app BASE (options.redirectUri) — one
        // registered SPA redirect URI per app even under the path router,
        // where every page has its own pathname. `returnTo` brings the user
        // back to the page they pressed "Sign in" on. Without options the
        // shell's own location is the target (hash-router-era behavior).
        const redirectUri = options?.redirectUri ?? location.origin + location.pathname
        const returnTo = location.pathname + location.search + location.hash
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
        savePendingPkce(sessionStorage, pendingKey, { state, verifier, redirectUri, returnTo, nonce })
        location.assign(buildAuthorizeUrl(auth, { challenge, state, redirectUri, authorizeUrl, nonce, ...(uiLocales ? { uiLocales } : {}) }))
      })()
    },

    logout(): void {
      sessionStorage.removeItem(rtKey)
      restorePromise = null
      doorToken = undefined
      doorPromise = null
      resourceTokens.clear()
      resourcePromises.clear()
      setSession(undefined)
    },
    async getDoorToken(): Promise<string | undefined> {
      const scope = doorScopeOf(auth)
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
        return now.refreshToken ? refreshWith(now.refreshToken) : false
      })
      return renewed ? session?.token?.accessToken : undefined
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
