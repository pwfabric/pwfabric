/**
 * OAuth 2.1 for a command-line client: authorization code with PKCE (S256),
 * the code delivered to a loopback address on this machine, the client
 * registered dynamically (RFC 7591), the endpoints discovered from the
 * server's metadata (RFC 8414). Public client: no secret anywhere.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { CommandFailure } from '../commands/lib/failure.js'
import { isLoopback } from './config.js'

export type Fetch = typeof fetch

/**
 * The scopes `pwf login` asks for: who you are (`openid`, `email`) and which
 * workspace (`world:read`) — what `pwf whoami` shows; reading the marketplace
 * (`marketplace:read`: the workspace tools `pwf mcp` lists, such as
 * `list_marketplace`, `get_listing` and `list_pack_sources`); publishing a pack
 * folder to the marketplace (`marketplace:publish`); and the studio's:
 * see projects (`studio:read`), import and build them (`studio:build`), and
 * publish them (`studio:publish`), for `pwf publish` and the PhiWebs tools of
 * `pwf mcp`. Every PhiWebs command adds its scope here, in this one place.
 */
export const LOGIN_SCOPES: readonly string[] = [
  'openid',
  'email',
  'world:read',
  'marketplace:read',
  'marketplace:publish',
  'studio:read',
  'studio:build',
  'studio:publish',
]

/**
 * The failure code for a client the token endpoint does not know
 * (`invalid_client`, RFC 6749 §5.2): the registration a session was made with
 * is gone. A refresh that meets it forgets the session and the saved client;
 * `pwf login` registers a new client every time anyway.
 */
export const CLIENT_UNKNOWN = 'CLIENT_UNKNOWN'

/** The name the server shows on its consent screen. */
export const CLIENT_NAME = 'PWFabric CLI'

const HTTP_TIMEOUT_MS = 30_000

/** The members of RFC 8414 metadata `pwf login` uses. */
export interface ServerMetadata {
  /** The API's issuer; also the resource its own tokens are for. */
  readonly issuer?: string
  /** The studio resource this API issues tokens for, when the API names it. */
  readonly studio_resource?: string
  /** The studio's web origin (its `/s/*` routes), when the API names it. */
  readonly studio_url?: string
  readonly authorization_endpoint: string
  readonly token_endpoint: string
  readonly registration_endpoint: string
  readonly revocation_endpoint?: string
  readonly code_challenge_methods_supported?: readonly string[]
}

/** A token endpoint's answer (RFC 6749 §5.1). */
export interface TokenResponse {
  readonly access_token: string
  readonly token_type?: string
  readonly expires_in?: number
  readonly refresh_token?: string
  readonly scope?: string
}

/** The error a server sent, in either shape: RFC 6749 (`error`, `error_description`) or `{ error: { code, message } }`. */
export function serverError(body: unknown, status: number): string {
  const b = body as { error?: unknown; error_description?: unknown; message?: unknown } | null
  if (b && typeof b.error === 'string') return typeof b.error_description === 'string' ? `${b.error}: ${b.error_description}` : b.error
  if (b && b.error && typeof b.error === 'object') {
    const e = b.error as { code?: unknown; message?: unknown }
    return [e.code, e.message].filter((x) => typeof x === 'string').join(': ') || `HTTP ${status}`
  }
  return typeof b?.message === 'string' ? b.message : `HTTP ${status}`
}

async function bodyOf(res: Response): Promise<unknown> {
  const text = await res.text()
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function safeEndpoint(value: unknown, member: string, server: string): string {
  if (typeof value !== 'string') throw new CommandFailure('SERVER_UNSUPPORTED', `${server} publishes no ${member}`)
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new CommandFailure('SERVER_UNSUPPORTED', `${server}: ${member} "${value}" is not a URL`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url))) {
    throw new CommandFailure('SERVER_UNSUPPORTED', `${server}: ${member} ${value} is not https`)
  }
  return value
}

/** Reads `<server>/.well-known/oauth-authorization-server` and checks it offers what login needs. */
export async function discover(server: string, fetchImpl: Fetch): Promise<ServerMetadata> {
  const url = `${server}/.well-known/oauth-authorization-server`
  let res: Response
  try {
    res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
  } catch (e) {
    throw new CommandFailure('SERVER_UNREACHABLE', `cannot reach ${server}: ${(e as Error).message}`)
  }
  const body = (await bodyOf(res)) as Record<string, unknown>
  if (!res.ok || typeof body !== 'object' || body === null) {
    throw new CommandFailure('SERVER_UNSUPPORTED', `${url} answered ${res.status}; is ${server} a PhiWebs API?`)
  }
  const methods = body['code_challenge_methods_supported']
  if (Array.isArray(methods) && !methods.includes('S256')) {
    throw new CommandFailure('SERVER_UNSUPPORTED', `${server} does not support PKCE with S256`)
  }
  return {
    ...(typeof body['issuer'] === 'string' ? { issuer: body['issuer'] } : {}),
    ...(typeof body['studio_resource'] === 'string'
      ? { studio_resource: safeEndpoint(body['studio_resource'], 'studio_resource', server).replace(/\/+$/, '') }
      : {}),
    ...(typeof body['studio_url'] === 'string'
      ? { studio_url: safeEndpoint(body['studio_url'], 'studio_url', server).replace(/\/+$/, '') }
      : {}),
    authorization_endpoint: safeEndpoint(body['authorization_endpoint'], 'authorization_endpoint', server),
    token_endpoint: safeEndpoint(body['token_endpoint'], 'token_endpoint', server),
    registration_endpoint: safeEndpoint(body['registration_endpoint'], 'registration_endpoint (dynamic client registration)', server),
    ...(typeof body['revocation_endpoint'] === 'string'
      ? { revocation_endpoint: safeEndpoint(body['revocation_endpoint'], 'revocation_endpoint', server) }
      : {}),
    ...(Array.isArray(methods) ? { code_challenge_methods_supported: methods as string[] } : {}),
  }
}

/** Registers a public client for one redirect address; returns its client_id. */
export async function registerClient(endpoint: string, redirectUri: string, fetchImpl: Fetch): Promise<string> {
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: LOGIN_SCOPES.join(' '),
    }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  })
  const body = (await bodyOf(res)) as { client_id?: unknown }
  if (!res.ok || typeof body?.client_id !== 'string') {
    throw new CommandFailure('REGISTRATION_REFUSED', `the server refused to register this client: ${serverError(body, res.status)}`)
  }
  return body.client_id
}

const base64url = (bytes: Buffer): string => bytes.toString('base64url')

/** A PKCE verifier and its S256 challenge (RFC 7636). */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32))
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) }
}

/** A random `state`. */
export function newState(): string {
  return base64url(randomBytes(16))
}

/** The address the browser opens. */
export function authorizationUrl(
  meta: ServerMetadata,
  params: {
    clientId: string
    redirectUri: string
    state: string
    challenge: string
    scopes: readonly string[]
    /** The resources (RFC 8707) the grant is for, the first being the one a plain token request gets. */
    resources?: readonly string[]
  }
): string {
  const url = new URL(meta.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', params.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('scope', params.scopes.join(' '))
  url.searchParams.set('state', params.state)
  url.searchParams.set('code_challenge', params.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  for (const resource of params.resources ?? []) url.searchParams.append('resource', resource)
  return url.toString()
}

async function postForm(endpoint: string, form: Record<string, string>, fetchImpl: Fetch): Promise<Response> {
  return fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  })
}

async function tokenRequest(endpoint: string, form: Record<string, string>, fetchImpl: Fetch, code: string): Promise<TokenResponse> {
  const res = await postForm(endpoint, form, fetchImpl)
  const body = (await bodyOf(res)) as Partial<TokenResponse>
  if (!res.ok || typeof body?.access_token !== 'string') {
    const unknownClient = (body as { error?: unknown } | null)?.error === 'invalid_client'
    throw new CommandFailure(unknownClient ? CLIENT_UNKNOWN : code, serverError(body, res.status))
  }
  return body as TokenResponse
}

/** Redeems an authorization code. */
export function exchangeCode(
  endpoint: string,
  params: { code: string; verifier: string; clientId: string; redirectUri: string; resource?: string },
  fetchImpl: Fetch
): Promise<TokenResponse> {
  return tokenRequest(
    endpoint,
    {
      grant_type: 'authorization_code',
      code: params.code,
      code_verifier: params.verifier,
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
      ...(params.resource ? { resource: params.resource } : {}),
    },
    fetchImpl,
    'TOKEN_REFUSED'
  )
}

/**
 * Trades a refresh token for new tokens (the server may rotate the refresh
 * token). `resource` names the resource the new access token is for (one the
 * grant was made for); without it the server picks the grant's first.
 */
export function refreshTokens(
  endpoint: string,
  params: { refreshToken: string; clientId: string; resource?: string },
  fetchImpl: Fetch
): Promise<TokenResponse> {
  return tokenRequest(
    endpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: params.refreshToken,
      client_id: params.clientId,
      ...(params.resource ? { resource: params.resource } : {}),
    },
    fetchImpl,
    'REFRESH_REFUSED'
  )
}

/** Revokes a token (RFC 7009). Resolves to whether the server accepted it. */
export async function revokeToken(
  endpoint: string,
  params: { token: string; hint: 'refresh_token' | 'access_token'; clientId: string },
  fetchImpl: Fetch
): Promise<boolean> {
  try {
    const res = await postForm(endpoint, { token: params.token, token_type_hint: params.hint, client_id: params.clientId }, fetchImpl)
    return res.ok
  } catch {
    return false
  }
}

/** The loopback listener the browser hands the code to. */
export interface Loopback {
  readonly port: number
  readonly redirectUri: string
  /** Resolves with the code once a callback with the expected `state` arrives. */
  waitForCode(state: string, timeoutMs: number): Promise<string>
  close(): Promise<void>
}

/**
 * The PhiWebs logo (horizontal), inline so the page needs no other request.
 * Its colours come from the page's CSS (`.l1`–`.l4`, `.lw`), so dark mode swaps them.
 */
const LOGO =
  '<svg class="logo" viewBox="0 0 910 300" role="img" aria-label="PhiWebs"><g>' +
  '<path class="l1" d="M0 143 Q0 95 48 95 H139 Q98 95 98 139 V260 Q98 300 58 300 H39 Q0 300 0 261 Z"/>' +
  '<path class="l2" d="M98 95 V42 Q98 0 140 0 H202 V95 Z"/>' +
  '<path class="l3" d="M202 0 H258 Q300 0 300 42 V95 H202 Z"/>' +
  '<path class="l4" d="M202 95 H300 V152 Q300 195 257 195 H139 Q202 195 202 151 Z"/></g>' +
  '<path class="lw" fill-rule="evenodd" transform="translate(340 78) scale(0.9895833333333334)" d="M0 79 C0 55 17 37 42 37 C66 37 84 55 84 79 C84 103 66 121 43 121 C34 121 26 118 21 112 V143 Q21 146 18 146 H3 Q0 146 0 143 Z M21 79 C21 66 30 56 42 56 C54 56 64 66 64 79 C64 92 54 102 42 102 C30 102 21 92 21 79 Z M92 9 Q92 6 95 6 H109 Q112 6 112 9 V46 C119 40 127 37 137 37 C156 37 167 50 167 69 V116 Q167 119 164 119 H149 Q146 119 146 116 V72 C146 61 140 55 130 55 C119 55 112 63 112 74 V116 Q112 119 109 119 H95 Q92 119 92 116 Z M180 42 Q180 39 183 39 H198 Q201 39 201 42 V116 Q201 119 198 119 H183 Q180 119 180 116 Z M190.5 0 C198.5 0 205 6.3 205 14.2 C205 22.1 198.5 28.5 190.5 28.5 C182.5 28.5 176 22.1 176 14.2 C176 6.3 182.5 0 190.5 0 Z M212 39 H227 Q229 39 230 42 L245 88 L261 42 Q262 39 265 39 H276 Q279 39 280 42 L296 88 L312 42 Q313 39 316 39 H331 Q335 39 333 44 L307 116 Q306 119 303 119 H290 Q287 119 286 116 L270 72 L254 116 Q253 119 250 119 H237 Q234 119 233 116 L209 44 Q207 39 212 39 Z M374 37 C397 37 411 54 411 77 V81 Q411 84 408 84 H354 C356 96 364 103 375 103 C383 103 390 100 395 95 Q397 93 399 95 L406 104 Q408 106 406 108 C398 117 387 121 374 121 C350 121 333 104 333 79 C333 55 350 37 374 37 Z M354 70 H391 C389 60 382 54 374 54 C364 54 357 60 354 70 Z M418 9 Q418 6 421 6 H436 Q439 6 439 9 V46 C445 40 454 37 464 37 C486 37 502 55 502 79 C502 103 484 121 460 121 C436 121 418 103 418 79 Z M438 79 C438 66 448 55 460 55 C472 55 481 66 481 79 C481 92 472 103 460 103 C448 103 438 92 438 79 Z M542 37 C552 37 562 40 570 45 Q573 47 571 50 L564 59 Q562 62 559 59 C553 55 546 53 540 53 C532 53 528 56 528 60 C528 65 534 67 547 70 C565 74 575 81 575 96 C575 112 562 121 541 121 C527 121 515 117 506 110 Q503 108 505 105 L513 96 Q515 93 518 96 C525 101 533 104 542 104 C550 104 555 101 555 96 C555 91 549 89 536 86 C519 82 508 76 508 61 C508 47 522 37 542 37 Z"/></svg>'

/**
 * The page's style. Manrope only when the machine has it: no web font and no
 * image beyond the inline logo, so the page makes no request of its own.
 * A failed sign-in shows its heading in `--err`, readable in both schemes.
 */
const PAGE_CSS =
  ':root{color-scheme:light dark;--bg:#EEF4FF;--card:#fff;--line:#D7E2F5;--fg:#0A1B5D;--muted:#475569;--err:#B42318;--l1:#0A1B5D;--l2:#0069FF;--l3:#00E6FF;--l4:#084BFF}' +
  '@media (prefers-color-scheme:dark){:root{--bg:#081440;--card:#101E4B;--line:#30436F;--fg:#fff;--muted:#C5D2EE;--err:#FCA5A5;--l1:#0069FF;--l2:#008CFF}}' +
  '*{box-sizing:border-box}' +
  'body{font:16px/1.55 Manrope,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;background:var(--bg);color:var(--fg)}' +
  'main{width:100%;max-width:30rem;padding:2.5rem 2rem;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 2px rgba(10,27,93,.06),0 8px 24px rgba(10,27,93,.06)}' +
  '.logo{display:block;width:140px;height:auto;margin:0 auto 1.75rem}' +
  '.l1{fill:var(--l1)}.l2{fill:var(--l2)}.l3{fill:var(--l3)}.l4{fill:var(--l4)}.lw{fill:var(--fg)}' +
  'h1{font-size:1.5rem;line-height:1.3;font-weight:700;letter-spacing:-.01em;margin:0 0 .5rem}' +
  '.failed h1{color:var(--err)}' +
  'p{color:var(--muted);margin:0;overflow-wrap:anywhere}' +
  '@media (max-width:400px){main{padding:2rem 1.25rem}h1{font-size:1.3rem}}'

/**
 * The page the browser shows after the callback: the logo over the message,
 * in a centred card. `text` is HTML; the caller escapes anything it did not write.
 */
const PAGE = (title: string, text: string, failed = false): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title}</title><style>${PAGE_CSS}</style></head><body><main${failed ? ' class="failed"' : ''}>${LOGO}<h1>${title}</h1><p>${text}</p></main></body></html>`

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error): void => reject(e)
    server.once('error', onError)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError)
      resolve((server.address() as AddressInfo).port)
    })
  })
}

/**
 * Listens on 127.0.0.1 for `/callback`. Tries `preferredPort` first (the port
 * the saved client was registered with, so the registration can be reused)
 * and falls back to a free port.
 */
export async function startLoopback(preferredPort?: number): Promise<Loopback> {
  type Waiter = { state: string; resolve: (code: string) => void; reject: (e: Error) => void }
  type Callback = { readonly code: string | undefined; readonly state: string | undefined; readonly error: string | undefined }
  let waiter: Waiter | null = null
  const early: Callback[] = []

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/callback') {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
      return
    }
    const error = url.searchParams.get('error')
    const description = url.searchParams.get('error_description')
    const state = url.searchParams.get('state') ?? undefined
    const code = url.searchParams.get('code') ?? undefined
    const result: Callback = error ? { error: description ? `${error}: ${description}` : error, state, code: undefined } : { code, state, error: undefined }
    if (waiter && result.state !== waiter.state) {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE('Sign-in failed', 'This answer does not belong to the sign-in pwf started. Run pwf login again.', true))
      return
    }
    const failed = result.error !== undefined || !result.code
    res
      .writeHead(failed ? 400 : 200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        failed
          ? PAGE('Sign-in failed', escapeHtml(result.error ?? 'No authorization code was given.'), true)
          : PAGE('Signed in', 'pwf is signed in. You can close this tab and return to the terminal.')
      )
    if (waiter) settle(waiter, result)
    else early.push(result)
  })

  function settle(w: Waiter, r: Callback): void {
    if (r.error !== undefined) w.reject(new CommandFailure('AUTHORIZATION_DENIED', `the server did not authorize pwf: ${r.error}`))
    else if (!r.code) w.reject(new CommandFailure('AUTHORIZATION_DENIED', 'the callback carried no authorization code'))
    else w.resolve(r.code)
  }

  let port: number
  try {
    port = await listen(server, preferredPort ?? 0)
  } catch {
    port = await listen(server, 0)
  }

  return {
    port,
    redirectUri: `http://127.0.0.1:${port}/callback`,
    waitForCode(state, timeoutMs) {
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiter = null
          reject(new CommandFailure('LOGIN_TIMEOUT', `no answer from the browser within ${Math.round(timeoutMs / 1000)} s`))
        }, timeoutMs)
        timer.unref()
        const done = <T>(f: (v: T) => void) => (v: T): void => {
          clearTimeout(timer)
          waiter = null
          f(v)
        }
        const w: Waiter = { state, resolve: done(resolve), reject: done(reject) }
        const pending = early.find((r) => r.state === state)
        if (pending) settle(w, pending)
        else waiter = w
      })
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
