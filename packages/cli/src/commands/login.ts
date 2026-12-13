/**
 * `pwf login`, `pwf logout`, `pwf whoami` — signing the CLI in to PhiWebs,
 * the platform PWFabric was built for: an OIDC authorization code flow with
 * PKCE against the PhiWebs auth service. The tokens are for the market (the
 * pack catalogue, licences and downloads); `pwf add <pack id>`, `pwf
 * outdated` and `pwf update` use them. Nothing else in `pwf` needs an
 * account: the account-free commands never read the session.
 */
import { spawn } from 'node:child_process'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { printable } from './lib/printable.js'
import { boolFlag, guard, stringFlag, UsageError } from './lib/flags.js'
import {
  API_URL_ENV,
  AUTH_URL_ENV,
  apiUrl,
  authUrl,
  DEFAULT_API_URL,
  DEFAULT_AUTH_URL,
  DEFAULT_CLIENT_ID,
  DEFAULT_RESOURCE,
  deleteTokens,
  MARKET_SCOPES,
  readTokens,
  saveTokens,
  type SavedTokens,
  type StoreOptions,
} from '../phiwebs/config.js'
import { authorizationUrl, discover, exchangeCode, newState, pkcePair, revokeToken, startLoopback, type Fetch } from '../phiwebs/oauth.js'
import { readSession, tokensFrom } from '../phiwebs/session.js'

/** What the account commands reach outside the process; tests replace each. */
export interface AccountDeps {
  readonly fetch?: Fetch
  /** Opens the sign-in address in the user's browser. */
  readonly openBrowser?: (url: string) => void | Promise<void>
  readonly now?: () => number
  readonly platform?: NodeJS.Platform
  readonly home?: string
  /** How long login waits for the browser; default five minutes. */
  readonly timeoutMs?: number
}

const LOGIN_TIMEOUT_MS = 5 * 60_000

/** Opens `url` with the operating system's handler; never throws (the address is printed too). */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const [cmd, args] =
    platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {
    // The address is on the terminal; the user opens it.
  }
}

function storeOf(io: CommandIO, deps: AccountDeps): StoreOptions {
  return { env: io.env, ...(deps.platform ? { platform: deps.platform } : {}), ...(deps.home ? { home: deps.home } : {}) }
}

function noPositionals(args: ParsedArgs): void {
  if (args.positionals.length > 0) throw new UsageError(`unexpected argument "${args.positionals[0]}"`)
}

/** `a@b.c` and its organisation, as login and whoami print them. */
function describe(t: { email?: string; organisationId?: string }): string {
  return `${printable(t.email ?? 'an unnamed account')}${t.organisationId ? ` (organisation ${printable(t.organisationId)})` : ''}`
}

export async function runLogin(args: ParsedArgs, io: CommandIO, deps: AccountDeps = {}): Promise<number> {
  noPositionals(args)
  const fetchImpl = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const store = storeOf(io, deps)
  const auth = authUrl(stringFlag(args, 'auth-url'), io.env)
  // The market these tokens are for: pwf sends them to no other API.
  const api = apiUrl(stringFlag(args, 'api-url'), io.env)
  const meta = await discover(auth, fetchImpl)
  // The session this login replaces ends first, as `pwf logout` ends it. A
  // revocation that fails does not stop the login.
  const previous = await readTokens(auth, store)
  if (previous) {
    const revoked = await revokeSaved(previous, fetchImpl)
    await deleteTokens(auth, store)
    if (!revoked) io.err(`The previous session could not be revoked (${previous.revocationEndpoint ? 'the server did not confirm it' : 'the server offers no revocation endpoint'}): it stays valid until it expires.`)
  }
  // offline_access only where the server offers it: it is what keeps the session alive past the access token.
  const scopes = ['openid', 'email', ...MARKET_SCOPES, ...(meta.scopes_supported?.includes('offline_access') ? ['offline_access'] : [])]

  const loopback = await startLoopback()
  try {
    const { verifier, challenge } = pkcePair()
    const state = newState()
    const url = authorizationUrl(meta, { clientId: DEFAULT_CLIENT_ID, redirectUri: loopback.redirectUri, state, challenge, scopes, resource: DEFAULT_RESOURCE })
    io.out(`Signing in to ${auth}.`)
    io.out('Open this address in your browser if it does not open by itself:')
    io.out(`  ${url}`)
    const waiting = loopback.waitForCode(state, deps.timeoutMs ?? LOGIN_TIMEOUT_MS)
    // Observed now, awaited below: the answer may arrive (or fail) while the browser is still opening.
    waiting.catch(() => {})
    if (!boolFlag(args, 'no-browser')) await (deps.openBrowser ?? ((u: string) => openInBrowser(u)))(url)
    const code = await waiting

    const res = await exchangeCode(meta.token_endpoint, { code, verifier, clientId: DEFAULT_CLIENT_ID, redirectUri: loopback.redirectUri, resource: DEFAULT_RESOURCE }, fetchImpl)
    const session = tokensFrom(
      res,
      { clientId: DEFAULT_CLIENT_ID, resource: DEFAULT_RESOURCE, apiUrl: api, tokenEndpoint: meta.token_endpoint, ...(meta.revocation_endpoint ? { revocationEndpoint: meta.revocation_endpoint } : {}) },
      now()
    )
    await saveTokens(auth, session, store)
    io.out(`Signed in to ${auth} as ${describe(session)}.`)
    if (!session.refreshToken) io.err('The server gave no refresh token: the session ends when the access token expires (a few minutes); run `pwf login` again then.')
  } finally {
    await loopback.close()
  }
  return 0
}

export async function runWhoami(args: ParsedArgs, io: CommandIO, deps: AccountDeps = {}): Promise<number> {
  noPositionals(args)
  const auth = authUrl(stringFlag(args, 'auth-url'), io.env)
  const session = await readSession({ ...storeOf(io, deps), authUrl: auth, fetch: deps.fetch ?? fetch, ...(deps.now ? { now: deps.now } : {}) })
  if (!session) {
    io.out(`Not signed in to ${auth}. Run \`pwf login\` to sign in.`)
    return 1
  }
  io.out(`Signed in to ${auth}`)
  io.out(`  e-mail        ${printable(session.email ?? 'unknown')}`)
  io.out(`  organisation  ${printable(session.organisationId ?? 'unknown')}`)
  return 0
}

/**
 * Revokes a saved session (RFC 7009): its refresh token, which ends the grant,
 * and its access token. Resolves to whether the server confirmed the first
 * (else the access token's); false without a revocation endpoint.
 */
async function revokeSaved(saved: SavedTokens, fetchImpl: Fetch): Promise<boolean> {
  if (!saved.revocationEndpoint) return false
  const access = revokeToken(saved.revocationEndpoint, { token: saved.accessToken, hint: 'access_token', clientId: saved.clientId }, fetchImpl)
  if (!saved.refreshToken) return access
  const refresh = await revokeToken(saved.revocationEndpoint, { token: saved.refreshToken, hint: 'refresh_token', clientId: saved.clientId }, fetchImpl)
  await access
  return refresh
}

export async function runLogout(args: ParsedArgs, io: CommandIO, deps: AccountDeps = {}): Promise<number> {
  noPositionals(args)
  const store = storeOf(io, deps)
  const auth = authUrl(stringFlag(args, 'auth-url'), io.env)
  const saved = await readTokens(auth, store)
  if (!saved) {
    io.out(`Not signed in to ${auth}.`)
    return 0
  }
  const revoked = await revokeSaved(saved, deps.fetch ?? fetch)
  await deleteTokens(auth, store)
  io.out(`Signed out of ${auth}; the saved session is deleted.`)
  if (!revoked) {
    io.out(
      saved.revocationEndpoint
        ? 'The server did not confirm the revocation: the grant may stay valid until it expires.'
        : 'The server offers no revocation endpoint: the grant stays valid until it expires.'
    )
  }
  return 0
}

export const AUTH_URL_HELP = `  --auth-url <url>  the PhiWebs auth service (default ${DEFAULT_AUTH_URL}, or $${AUTH_URL_ENV})`
export const API_URL_HELP = `  --api-url <url>   the PhiWebs market API (default ${DEFAULT_API_URL}, or $${API_URL_ENV})`
/** Both service flags, for the commands that sign in and talk to the market. */
export const URL_HELP = `${AUTH_URL_HELP}\n${API_URL_HELP}`

export const loginCommand: Command = {
  name: 'login',
  summary: 'Sign in to PhiWebs (opens the browser); only the PhiWebs pack commands need it',
  usage: `pwf login [--auth-url <url>] [--api-url <url>] [--no-browser]

${AUTH_URL_HELP}
${API_URL_HELP}
  --no-browser      print the sign-in address without opening a browser

Signs in with OIDC (authorization code and PKCE S256) as the client
${DEFAULT_CLIENT_ID}: pwf discovers the auth service's endpoints, revokes and
deletes the session it replaces, opens the sign-in page, and receives the
answer on http://127.0.0.1:<port>/callback (a random free port). The tokens
are for the market (${DEFAULT_RESOURCE}); the access token is refreshed
when it expires. They are saved in your config folder (%APPDATA%\\pwfabric on
Windows, $XDG_CONFIG_HOME/pwfabric or ~/.config/pwfabric elsewhere),
readable by you only. Asks for: openid, email, ${MARKET_SCOPES.join(', ')}
(and offline_access, where the server offers it).`,
  run: (args, io) => guard('login', io, () => runLogin(args, io)),
}

export const logoutCommand: Command = {
  name: 'logout',
  summary: 'Sign out of PhiWebs and delete the saved session',
  usage: `pwf logout [--auth-url <url>]

${AUTH_URL_HELP}

Revokes the refresh and access tokens at the auth service, then deletes them.`,
  run: (args, io) => guard('logout', io, () => runLogout(args, io)),
}

export const whoamiCommand: Command = {
  name: 'whoami',
  summary: 'Show the PhiWebs e-mail and organisation pwf is signed in as',
  usage: `pwf whoami [--auth-url <url>]

${AUTH_URL_HELP}

Shows the e-mail and organisation of the saved session, read from its tokens
(refreshed first when expired). Exit 1 when not signed in.`,
  run: (args, io) => guard('whoami', io, () => runWhoami(args, io)),
}
