/**
 * The authorization-code flow of an {@link IdentityProvider}, as pure steps.
 *
 * The HOST (or broker) runs these — the browser never spends a code. They are
 * exported so every host that brokers a provider (the engine's local host, a
 * platform's API) builds the same authorize address, parses the same token
 * bodies, reads the same profile and fails with the same codes.
 *
 * Zod-free, and no I/O of its own: `fetch` is passed in.
 *
 * @module @pwfabric/contracts/identity-provider-flow
 *
 * A subpath, not the package root: the visitor's bundle never needs a host's steps.
 */

import { discoveryUrlOf } from './project-identity.js'
import { insecureTokenUrlReason } from './secure-url.js'
import { RESERVED_AUTHORIZE_PARAMS, type IdentityProvider, type IdentityProviderEmailLookup } from './identity-provider.js'

/** The codes a failed provider sign-in ends with; the runner words each (`auth.error.<code>`). */
export type ProviderSignInErrorCode =
  | 'access_denied'
  | 'invalid_request'
  | 'invalid_state'
  | 'expired'
  | 'provider_error'
  | 'email_missing'
  | 'server_error'

export class ProviderSignInError extends Error {
  readonly code: ProviderSignInErrorCode
  constructor(code: ProviderSignInErrorCode, message: string) {
    super(message)
    this.name = 'ProviderSignInError'
    this.code = code
  }
}

// ============================================================
// PATHS

/** `a.b`, `a[0].b`, `[0].b`: the connector declarations' path syntax. `undefined` when the path leads nowhere. */
export function readProviderPath(value: unknown, path: string): unknown {
  if (path === '') return value
  const parts = path.match(/[^.[\]]+|\[\d+\]/g)
  if (!parts) return undefined
  let current: unknown = value
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return undefined
    if (part.startsWith('[')) {
      if (!Array.isArray(current)) return undefined
      current = current[Number(part.slice(1, -1))]
    } else {
      if (Array.isArray(current)) return undefined
      current = (current as Record<string, unknown>)[part]
    }
  }
  return current
}

// ============================================================
// PKCE (RFC 7636, S256)

function base64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 32 random bytes, base64url: a 43-character verifier. */
export function newCodeVerifier(): string {
  return base64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)))
}

export async function codeChallengeOf(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64Url(new Uint8Array(digest))
}

// ============================================================
// ENDPOINTS

export interface ProviderEndpoints {
  readonly authorizeUrl: string
  readonly tokenUrl: string
  readonly userinfoUrl?: string | undefined
}

export type ProviderFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  readonly status: number
  readonly ok: boolean
  readonly headers: { get(name: string): string | null }
  text(): Promise<string>
}>

/** The endpoints of a provider: stated ones, else (for `oidc`) the discovery document's. */
export async function providerEndpoints(provider: IdentityProvider, fetcher: ProviderFetch): Promise<ProviderEndpoints> {
  const found = await endpointsOf(provider, fetcher)
  // NO TOKEN OVER PLAIN HTTP: the code, the client secret and the access token go to these addresses.
  for (const [what, value] of [['authorizeUrl', found.authorizeUrl], ['tokenUrl', found.tokenUrl], ['userinfoUrl', found.userinfoUrl]] as const) {
    const reason = value ? insecureTokenUrlReason(value, `provider "${provider.id}" ${what}`) : undefined
    if (reason) throw new ProviderSignInError('server_error', reason)
  }
  return found
}

async function endpointsOf(provider: IdentityProvider, fetcher: ProviderFetch): Promise<ProviderEndpoints> {
  if (provider.kind === 'oauth2') {
    if (!provider.authorizeUrl || !provider.tokenUrl) throw new ProviderSignInError('server_error', `provider "${provider.id}" states no authorize or token address`)
    return { authorizeUrl: provider.authorizeUrl, tokenUrl: provider.tokenUrl, userinfoUrl: provider.userinfoUrl }
  }
  let doc: Record<string, unknown> = {}
  if (!(provider.authorizeUrl && provider.tokenUrl && provider.userinfoUrl)) {
    if (!provider.issuer) throw new ProviderSignInError('server_error', `provider "${provider.id}" names no issuer`)
    const res = await fetcher(discoveryUrlOf(provider.issuer), { headers: { accept: 'application/json' } })
    if (!res.ok) throw new ProviderSignInError('provider_error', `discovery for "${provider.id}" answered ${res.status}`)
    doc = asObject(safeJson(await res.text()))
  }
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
  const authorizeUrl = provider.authorizeUrl ?? str(doc.authorization_endpoint)
  const tokenUrl = provider.tokenUrl ?? str(doc.token_endpoint)
  if (!authorizeUrl || !tokenUrl) throw new ProviderSignInError('provider_error', `discovery for "${provider.id}" names no authorize or token endpoint`)
  return { authorizeUrl, tokenUrl, userinfoUrl: provider.userinfoUrl ?? str(doc.userinfo_endpoint) }
}

// ============================================================
// AUTHORIZE REQUEST

export interface AuthorizeRequest {
  readonly redirectUri: string
  readonly state: string
  /** From {@link codeChallengeOf}; sent (S256) when the provider uses PKCE. */
  readonly codeChallenge?: string | undefined
}

/** The scope parameter: the declared scopes joined by the declared separator. */
export function scopeParameter(provider: IdentityProvider): string {
  return provider.scopes.join(provider.scopeSeparator)
}

export function buildAuthorizeUrl(provider: IdentityProvider, authorizeUrl: string, request: AuthorizeRequest): string {
  const url = new URL(authorizeUrl)
  // Declared extras first, so the flow's own parameters always win.
  for (const [k, v] of Object.entries(provider.authorizeParams)) {
    if (!(RESERVED_AUTHORIZE_PARAMS as readonly string[]).includes(k)) url.searchParams.set(k, v)
  }
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', provider.clientId)
  url.searchParams.set('redirect_uri', request.redirectUri)
  url.searchParams.set('state', request.state)
  if (provider.scopes.length > 0) url.searchParams.set('scope', scopeParameter(provider))
  if (provider.pkce && request.codeChallenge) {
    url.searchParams.set('code_challenge', request.codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
  }
  return url.toString()
}

/**
 * The failure a provider's redirect back carries (RFC 6749 §4.1.2.1), or null
 * when it carries a code. A refused consent (`access_denied`) is its own code,
 * so the visitor is told they declined rather than that something broke.
 */
export function callbackFailure(params: URLSearchParams): ProviderSignInError | null {
  const error = params.get('error')
  if (!error) return params.get('code') ? null : new ProviderSignInError('invalid_request', 'the provider sent back neither a code nor an error')
  const detail = params.get('error_description')
  if (error === 'access_denied') return new ProviderSignInError('access_denied', detail ?? 'the visitor declined, or the provider refused, consent')
  if (error === 'invalid_request' || error === 'invalid_scope' || error === 'unauthorized_client' || error === 'unsupported_response_type') {
    return new ProviderSignInError('invalid_request', detail ?? error)
  }
  return new ProviderSignInError('provider_error', detail ?? error)
}

// ============================================================
// TOKEN RESPONSE

export interface ProviderTokens {
  readonly accessToken: string
  readonly tokenType: string
  readonly refreshToken?: string | undefined
  /** Seconds, as the provider said. */
  readonly expiresIn?: number | undefined
  /** The scopes granted, when the provider says (it may grant fewer). */
  readonly scope?: string | undefined
  readonly idToken?: string | undefined
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function asObject(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** A token (or error) body in JSON or `application/x-www-form-urlencoded`, whichever the provider answered with. */
export function parseBody(text: string, contentType: string | null): Record<string, unknown> {
  const json = asObject(safeJson(text))
  if (Object.keys(json).length > 0 || /json/i.test(contentType ?? '')) return json
  const out: Record<string, unknown> = {}
  new URLSearchParams(text).forEach((v, k) => {
    out[k] = v
  })
  return out
}

/** Reads a token endpoint's answer. An `error` member fails it even when the status said 200. */
export function parseTokenResponse(status: number, text: string, contentType: string | null): ProviderTokens {
  const body = parseBody(text, contentType)
  if (typeof body.error === 'string') {
    const description = typeof body.error_description === 'string' ? `: ${body.error_description}` : ''
    throw new ProviderSignInError(body.error === 'access_denied' ? 'access_denied' : body.error === 'invalid_grant' ? 'expired' : 'provider_error', `token endpoint refused the code (${body.error})${description}`)
  }
  if (status < 200 || status >= 300) throw new ProviderSignInError('provider_error', `token endpoint answered ${status}`)
  const accessToken = body.access_token
  if (typeof accessToken !== 'string' || !accessToken) throw new ProviderSignInError('provider_error', 'token endpoint sent no access_token')
  const expires = Number(body.expires_in)
  return {
    accessToken,
    tokenType: typeof body.token_type === 'string' && body.token_type ? body.token_type : 'Bearer',
    ...(typeof body.refresh_token === 'string' && body.refresh_token ? { refreshToken: body.refresh_token } : {}),
    ...(Number.isFinite(expires) && body.expires_in !== undefined && body.expires_in !== '' ? { expiresIn: expires } : {}),
    ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
    ...(typeof body.id_token === 'string' ? { idToken: body.id_token } : {}),
  }
}

// ============================================================
// PROFILE

export interface ProviderProfile {
  readonly subject: string
  readonly email: string
  readonly name: string
}

const truthy = (v: unknown): boolean => v === true || v === 'true' || v === 1

/**
 * The address to take from a list: the entry that is primary and verified; else
 * the first verified one. An unverified address is never taken.
 */
export function pickEmail(list: unknown, lookup: Pick<IdentityProviderEmailLookup, 'address' | 'primary' | 'verified'>): string | undefined {
  if (!Array.isArray(list)) return undefined
  const entries = list.filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object')
  const usable = entries.filter((e) => typeof e[lookup.address] === 'string' && e[lookup.address] !== '' && truthy(e[lookup.verified]))
  const best = usable.find((e) => truthy(e[lookup.primary])) ?? usable[0]
  return best ? (best[lookup.address] as string) : undefined
}

function stringAt(body: unknown, path: string): string | undefined {
  const v = readProviderPath(body, path)
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return undefined
}

/** The id token's claims, read without checking its signature: it came straight from the token endpoint over TLS (OIDC Core §3.1.3.7). */
function claimsOf(idToken: string | undefined): Record<string, unknown> {
  const part = idToken?.split('.')[1]
  if (!part) return {}
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    return asObject(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))))
  } catch {
    return {}
  }
}

// ============================================================
// THE WHOLE EXCHANGE

export interface CompleteSignIn {
  /** The `code` the provider sent back. */
  readonly code: string
  readonly redirectUri: string
  /** The verifier whose challenge went out; required when the provider uses PKCE. */
  readonly codeVerifier?: string | undefined
  /** The confidential client's secret, read from the host's own store. Never from an app file. */
  readonly clientSecret?: string | undefined
  readonly fetch: ProviderFetch
}

export interface CompletedSignIn {
  readonly profile: ProviderProfile
  readonly tokens: ProviderTokens
}

/**
 * Redeems the code, asks for the profile, and maps it. Server side only.
 *
 * Fails with a {@link ProviderSignInError}: `email_missing` when no verified
 * address could be found even by the lookup, `provider_error` when the provider
 * answers badly, `server_error` when this host is misconfigured (a confidential
 * client with no secret, PKCE with no verifier).
 */
export async function completeProviderSignIn(provider: IdentityProvider, input: CompleteSignIn): Promise<CompletedSignIn> {
  const endpoints = await providerEndpoints(provider, input.fetch)
  const confidential = provider.clientType === 'confidential'
  if (confidential && !input.clientSecret) throw new ProviderSignInError('server_error', `provider "${provider.id}" is a confidential client and this host holds no secret for it`)
  if (provider.pkce && !input.codeVerifier) throw new ProviderSignInError('server_error', `provider "${provider.id}" uses PKCE and no code verifier was kept`)

  const form = new URLSearchParams({ grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri })
  if (provider.pkce && input.codeVerifier) form.set('code_verifier', input.codeVerifier)
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }
  if (confidential && input.clientSecret) {
    if (provider.clientAuth === 'basic') {
      headers.authorization = `Basic ${btoa(`${encodeURIComponent(provider.clientId)}:${encodeURIComponent(input.clientSecret)}`)}`
    } else {
      form.set('client_id', provider.clientId)
      form.set('client_secret', input.clientSecret)
    }
  } else {
    form.set('client_id', provider.clientId)
  }
  const tokenRes = await input.fetch(endpoints.tokenUrl, { method: 'POST', headers, body: form.toString() })
  const tokenText = await tokenRes.text()
  const tokens = parseTokenResponse(tokenRes.status, tokenText, tokenRes.headers.get('content-type'))

  const auth = { authorization: `${/^bearer$/i.test(tokens.tokenType) ? 'Bearer' : tokens.tokenType} ${tokens.accessToken}`, accept: 'application/json' }
  let info: unknown = {}
  if (endpoints.userinfoUrl) {
    const res = await input.fetch(endpoints.userinfoUrl, { headers: auth })
    if (!res.ok) throw new ProviderSignInError('provider_error', `userinfo answered ${res.status}`)
    info = parseBody(await res.text(), res.headers.get('content-type'))
  } else if (provider.kind === 'oidc') {
    info = claimsOf(tokens.idToken)
  }
  // An e-mail is verified when the provider says so. A claim that is ABSENT is not a yes, unless the declaration says it trusts this provider's e-mail (`trustEmail`).
  const verified = asObject(info).email_verified
  if (provider.kind === 'oidc' && (verified === undefined ? provider.trustEmail !== true : !truthy(verified))) {
    info = { ...asObject(info), [provider.profile.email]: undefined }
  }

  const subject = stringAt(info, provider.profile.subject)
  if (!subject) throw new ProviderSignInError('provider_error', `the profile has no "${provider.profile.subject}" to identify the visitor`)
  let email = stringAt(info, provider.profile.email)
  if (!email && provider.emailLookup) {
    const lookupRefusal = insecureTokenUrlReason(provider.emailLookup.url, `provider "${provider.id}" emailLookup.url`)
    if (lookupRefusal) throw new ProviderSignInError('server_error', lookupRefusal)
    const res = await input.fetch(provider.emailLookup.url, { headers: auth })
    if (!res.ok) throw new ProviderSignInError('provider_error', `the e-mail lookup answered ${res.status}`)
    const text = await res.text()
    const parsed = safeJson(text)
    email = pickEmail(readProviderPath(parsed ?? parseBody(text, res.headers.get('content-type')), provider.emailLookup.list), provider.emailLookup)
  }
  if (!email) throw new ProviderSignInError('email_missing', `provider "${provider.id}" gave no verified e-mail address for this account`)
  const name = stringAt(info, provider.profile.name) ?? email
  return {
    profile: { subject, email, name },
    tokens: provider.refresh ? tokens : { ...tokens, refreshToken: undefined },
  }
}
