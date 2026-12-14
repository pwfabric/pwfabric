/**
 * The signed-in session, for whatever talks to the PhiWebs market on the
 * user's behalf (`pwf add`, `pwf outdated`, `pwf update`, `pwf whoami`): the
 * access token, refreshed when it has expired. The refresh token rotates on
 * every use; the new one is saved before the answer is used.
 */
import { CommandFailure } from '../commands/lib/failure.js'
import { printable } from '../commands/lib/printable.js'
import { authUrl, deleteTokens, MARKET_AUDIENCE, readTokens, saveTokens, type SavedTokens, type StoreOptions } from './config.js'
import { GRANT_INVALID, jwtClaims, refreshTokens, type Fetch, type TokenResponse } from './oauth.js'

/** A token this close to expiry is refreshed first. */
const EXPIRY_MARGIN_MS = 60_000

export interface SessionOptions extends StoreOptions {
  /** The `--auth-url` flag, when given; else `PWF_AUTH_URL`, else the default. */
  readonly authUrl?: string
  readonly fetch?: Fetch
  readonly now?: () => number
}

export interface Session {
  readonly authUrl: string
  readonly accessToken: string
  readonly scope?: string
  readonly email?: string
  readonly organisationId?: string
}

/** Who a token response is for: `email` and `org` from the access token, `email` also from the id token. */
export function identityOf(res: TokenResponse): { email?: string; organisationId?: string } {
  const access = jwtClaims(res.access_token)
  const id = res.id_token ? jwtClaims(res.id_token) : null
  const email = [access?.['email'], id?.['email']].find((v): v is string => typeof v === 'string')
  const org = access?.['org']
  return { ...(email ? { email } : {}), ...(typeof org === 'string' ? { organisationId: org } : {}) }
}

/**
 * Refuses an access token that is not for the market: one whose `aud` names
 * another audience (the account panel's `platform` token, the auth service's
 * own). An opaque token, whose claims pwf cannot read, is left to the market.
 */
export function assertMarketToken(res: TokenResponse): void {
  const aud = jwtClaims(res.access_token)?.['aud']
  if (aud === undefined) return
  const audiences = Array.isArray(aud) ? aud : [aud]
  if (!audiences.includes(MARKET_AUDIENCE)) {
    throw new CommandFailure('TOKEN_AUDIENCE', `the auth service gave pwf a token for ${audiences.map((a) => JSON.stringify(printable(String(a)))).join(', ')}, not for the market ("${MARKET_AUDIENCE}"): pwf keeps no other token and did not save this one. Check that --auth-url or PWF_AUTH_URL names the PhiWebs auth service`)
  }
}

/** What a token endpoint answered, as saved tokens (keeping what it did not repeat). */
export function tokensFrom(
  res: TokenResponse,
  previous: Pick<SavedTokens, 'clientId' | 'resource' | 'apiUrl' | 'tokenEndpoint' | 'revocationEndpoint' | 'refreshToken' | 'scope' | 'email' | 'organisationId'>,
  now: number
): SavedTokens {
  assertMarketToken(res)
  const refreshToken = res.refresh_token ?? previous.refreshToken
  const scope = res.scope ?? previous.scope
  const who = identityOf(res)
  const email = who.email ?? previous.email
  const organisationId = who.organisationId ?? previous.organisationId
  return {
    accessToken: res.access_token,
    ...(refreshToken ? { refreshToken } : {}),
    ...(typeof res.expires_in === 'number' ? { expiresAt: now + res.expires_in * 1000 } : {}),
    ...(scope ? { scope } : {}),
    clientId: previous.clientId,
    resource: previous.resource,
    apiUrl: previous.apiUrl,
    tokenEndpoint: previous.tokenEndpoint,
    ...(previous.revocationEndpoint ? { revocationEndpoint: previous.revocationEndpoint } : {}),
    ...(email ? { email } : {}),
    ...(organisationId ? { organisationId } : {}),
  }
}

const isFresh = (expiresAt: number | undefined, now: number): boolean => expiresAt === undefined || expiresAt - EXPIRY_MARGIN_MS > now

const sessionOf = (server: string, t: SavedTokens): Session => ({
  authUrl: server,
  accessToken: t.accessToken,
  ...(t.scope ? { scope: t.scope } : {}),
  ...(t.email ? { email: t.email } : {}),
  ...(t.organisationId ? { organisationId: t.organisationId } : {}),
})

/**
 * Refreshes `saved`, saves the rotated tokens and answers them. A refresh the
 * server refuses as `invalid_grant` forgets the session and fails with
 * SESSION_EXPIRED; any other failure (network, 5xx, another error) keeps the
 * saved session and is thrown as it is, so a bad moment of the auth service
 * does not sign the person out.
 */
async function refreshed(server: string, saved: SavedTokens, now: number, options: SessionOptions): Promise<SavedTokens> {
  if (!saved.refreshToken) {
    await deleteTokens(server, options)
    throw new CommandFailure('SESSION_EXPIRED', `the session with ${server} has expired; run \`pwf login\``)
  }
  let res: TokenResponse
  try {
    res = await refreshTokens(saved.tokenEndpoint, { refreshToken: saved.refreshToken, clientId: saved.clientId, resource: saved.resource }, options.fetch ?? fetch)
  } catch (e) {
    if (e instanceof CommandFailure && e.code === GRANT_INVALID) {
      await deleteTokens(server, options)
      throw new CommandFailure('SESSION_EXPIRED', `the session with ${server} has ended (${e.message}); run \`pwf login\``)
    }
    throw e
  }
  const tokens = tokensFrom(res, saved, now)
  await saveTokens(server, tokens, options)
  return tokens
}

/**
 * The session with the auth service, or null when not signed in. An expired
 * access token is refreshed (and the rotated tokens saved).
 */
export async function readSession(options: SessionOptions): Promise<Session | null> {
  const server = authUrl(options.authUrl, options.env)
  const saved = await readTokens(server, options)
  if (!saved) return null
  const now = (options.now ?? Date.now)()
  return sessionOf(server, isFresh(saved.expiresAt, now) ? saved : await refreshed(server, saved, now, options))
}

/**
 * {@link readSession}, refreshed even when the access token has not expired:
 * for a call the market refused with 401 although the token looked fresh.
 */
export async function refreshSession(options: SessionOptions): Promise<Session | null> {
  const server = authUrl(options.authUrl, options.env)
  const saved = await readTokens(server, options)
  if (!saved) return null
  return sessionOf(server, await refreshed(server, saved, (options.now ?? Date.now)(), options))
}
