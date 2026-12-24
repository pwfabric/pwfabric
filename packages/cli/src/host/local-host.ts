/**
 * The local host — the session protocol and the data protocol, in process,
 * for development.
 *
 * NOT A PRODUCTION SERVER. Records live in memory and vanish on restart; no
 * password is checked (the development e-mail is the development user, any
 * other e-mail a plain member); the issuer stand-in mints
 * unsigned ID tokens; there is no rate limit, no CORS, no TLS. It exists so an
 * app that declares data and sign-in runs on a laptop with no hosted service,
 * and so the runner's sign-in wall, account control, gate and data paths are
 * exercised against the same addresses and answers a session server gives.
 *
 * Everything is mounted under `prefix` (e.g. `/_host`); `<base>` below is
 * `<origin><prefix>`, which is also the app's own API base the runner derives
 * from `loginUrl` (session-protocol §2).
 *
 *   App door (session-protocol §4, §8)
 *     POST <base>/login, <base>/register   any credentials → the development user
 *     POST <base>/logout                   revokes the presented token
 *     GET  <base>/session                  the principal behind the token
 *     GET  <base>/_auth/start/<method>     provider sign-in, through the same redirects
 *     GET  <base>/_auth/callback/<method>  …ends here: HttpOnly cookie, back to returnTo
 *     GET  <base>/_auth/session            the cookie's session, or { signedIn: false } (needs x-pwapp-request: 1)
 *     POST <base>/_auth/logout             deletes the cookie (needs x-pwapp-request: 1)
 *   External issuer stand-in (session-protocol §3) — see ./oidc.ts
 *     GET  <base>/oidc/.well-known/openid-configuration, GET <base>/oidc/authorize,
 *     POST <base>/oidc/token, GET <base>/oidc/logout
 *   Records (data-protocol §5) — see ./records.ts
 *     GET|POST <base>/records/<T>, GET <base>/records/<T>/count, GET <base>/records/<T>/aggregate,
 *     GET|PATCH|DELETE <base>/records/<T>/<id>
 *   Pages
 *     GET  <base>/surfaces/<key>.receipt.json   the receipt, entity sources rewritten to <base>,
 *                                               refused without a session when sign-in is required
 *
 * Every credential is accepted on `x-app-session` or `Authorization: Bearer`.
 * Tokens are opaque and random, kept only as hashes, and never logged.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { callbackFailure } from '@pwfabric/contracts/identity-provider-flow'
import {
  HostError,
  cookiesOf,
  credentialOf,
  readJsonObject,
  redirect,
  safeReturnTo,
  sendError,
  sendJson,
} from './http.js'
import {
  readAuth,
  readEntities,
  readLayoutReceipt,
  readReceipt,
  readSignInKey,
  surfaceKeys,
  type AuthDeclaration,
  type EntityDeclaration,
  externalAuthEnvelope,
} from './definitions.js'
import { RecordStore, type Target } from './records.js'
import { IssuerKeys, verifyIssuerToken } from './issuer-jwt.js'
import { rewriteEntitySources } from './receipts.js'
import { declaredRecordFields, withRecordFields } from './record-fields.js'
import { withSessionSources } from './session-sources.js'
import { DevIssuer, type Grant } from './oidc.js'
import { TokenStore, type Principal } from './tokens.js'
import type { CreateLocalHost, LocalHost, LocalHostOptions } from './types.js'

export const DEFAULT_DEV_USER = { id: 'dev-user', name: 'Developer', email: 'dev@example.test' } as const

/** The cookie the provider round trip leaves on the app's origin. */
export const SESSION_COOKIE = 'pwf_dev_session'

const SESSION_TTL_MS = 8 * 3600_000
const TRANSACTION_TTL_MS = 5 * 60_000

function normalisePrefix(prefix: string): string {
  const trimmed = prefix.replace(/^\/+|\/+$/g, '')
  if (!trimmed) throw new Error('createLocalHost: prefix must name a path, e.g. "/_host"')
  return `/${trimmed}`
}

/** The provider buttons a session server can name: the declared providers (envelope `auth.json` `providers[].method`). */
function providersOf(auth: AuthDeclaration): readonly NonNullable<AuthDeclaration['providers']>[number][] {
  return auth.providers ?? []
}

/**
 * The envelope `auth.json` for this declaration, pointed at `base` — the
 * same shape a publisher writes (session-protocol §2), or `undefined` when the
 * app has no way in.
 *
 *  - `external`: `oauth2-pkce` against the local issuer stand-in (or, with
 *    `declared`, the issuer `auth.json` names), keeping the declared client
 *    id, scopes (plus `offline_access`, which is what makes a refresh token
 *    exist), audience, `doorScope` and `resource` (`externalAuthEnvelope`).
 *  - `app`: the password door when `password` is declared; the provider
 *    buttons and the start address for every declared provider method; the
 *    gateway's session and logout addresses for either; `methods` as declared.
 *  - Either: `apiBase`, the base itself — where the app's records live, and
 *    the only address the runner sends the visitor's session to.
 */
export function authAddresses(
  auth: AuthDeclaration | undefined,
  base: string,
  issuerMode: 'stand-in' | 'declared' = 'stand-in'
): Record<string, unknown> | undefined {
  if (!auth) return undefined
  if (auth.topology === 'external') {
    if (!auth.issuer) return undefined
    // The declared issuer, and the API base it states, stand when `declared`;
    // the stand-in answers for the issuer, and the host for the base.
    const declared = issuerMode === 'declared'
    return externalAuthEnvelope(auth, {
      ...(declared ? {} : { issuer: `${base}/oidc` }),
      ...(declared && auth.issuer.apiBase ? {} : { apiBase: base }),
    })
  }
  const door: Record<string, unknown> = {}
  if (auth.methods.includes('password')) {
    door.provider = 'password'
    door.loginUrl = `${base}/login`
    // A door that takes new accounts says so; a closed one has no address
    // to register at, so no runner can offer it.
    if (auth.registration !== 'closed') door.registerUrl = `${base}/register`
    door.registration = auth.registration
    door.logoutUrl = `${base}/logout`
    door.sessionUrl = `${base}/session`
  }
  const providers = providersOf(auth)
  if (providers.length > 0) {
    door.provider = door.provider ?? 'platform'
    door.providers = providers.map((p) => ({ method: p.id, ...(p.label ? { label: p.label } : {}), ...(p.labelKey ? { labelKey: p.labelKey } : {}) }))
    door.startUrl = `${base}/_auth/start`
    door.gatewaySessionUrl = `${base}/_auth/session`
    door.gatewayLogoutUrl = `${base}/_auth/logout`
  }
  if (Object.keys(door).length === 0) return undefined
  // The runner asks the gateway on every app door, not only a provider one:
  // for a stored-nothing session on boot, and on every sign-out (it falls back
  // to `/_auth/session` and `/_auth/logout` at the page's origin, which on
  // `pwf dev` are not the host's). The host answers both under its base.
  door.gatewaySessionUrl ??= `${base}/_auth/session`
  door.gatewayLogoutUrl ??= `${base}/_auth/logout`
  door.methods = [...auth.methods, ...providers.map((p) => p.id)]
  // Stated, not left for the runner to infer: every door reaches the same
  // records, and the runner sends the visitor's session to this base only.
  door.apiBase = base
  return door
}

function segments(rest: string): string[] {
  try {
    return rest.split('/').filter(Boolean).map((s) => decodeURIComponent(s))
  } catch {
    throw new HostError(400, 'INVALID_PATH', 'The path is not valid percent-encoding.')
  }
}

function methodNotAllowed(): never {
  throw new HostError(405, 'METHOD_NOT_ALLOWED', 'This route does not take that method.')
}

function notFound(): never {
  throw new HostError(404, 'NOT_FOUND', 'No such route on the local host.')
}

export const createLocalHost: CreateLocalHost = (options: LocalHostOptions): LocalHost => {
  const root = options.root
  const prefix = normalisePrefix(options.prefix)
  const user: Principal = {
    id: options.user?.id ?? DEFAULT_DEV_USER.id,
    email: options.user?.email ?? DEFAULT_DEV_USER.email,
    displayName: options.user?.name ?? DEFAULT_DEV_USER.name,
  }

  const bearer = new TokenStore<Grant>()
  /** Accounts made with an invitation (`registration: "invite"`), by principal id. */
  const invited = new Set<string>()
  const transactions = new TokenStore<{ readonly returnTo: string; readonly method: string; readonly expiresAt: number }>()
  const records = new RecordStore(root, user, { readOnly: options.readOnly === true, ...(options.roles ? { devRoles: options.roles } : {}) })
  const issuer = new DevIssuer(bearer, user)

  const originOf = (req: IncomingMessage): string => `http://${req.headers.host ?? 'localhost'}`

  const principalOf = (req: IncomingMessage): Principal | undefined => bearer.get(credentialOf(req))?.principal

  /**
   * `--issuer declared`: a bearer the host did not mint may be the declared
   * issuer's door token. Verified once (signature, issuer, audience, expiry)
   * and then remembered like a token of the host's own, until it expires.
   */
  const issuerMode = options.issuer ?? 'stand-in'
  const issuerKeys = new IssuerKeys()
  async function admitIssuerToken(req: IncomingMessage): Promise<void> {
    if (issuerMode !== 'declared') return
    const token = credentialOf(req)
    if (!token || bearer.get(token)) return
    const auth = readAuth(root)
    if (!auth || auth.topology !== 'external' || !auth.issuer) return
    const verified = await verifyIssuerToken(
      token,
      {
        issuer: auth.issuer.issuer,
        clientId: auth.issuer.clientId,
        ...(auth.issuer.audience ? { audience: auth.issuer.audience } : {}),
        ...(auth.issuer.subjectClaim ? { subjectClaim: auth.issuer.subjectClaim } : {}),
        ...(auth.issuer.emailClaim ? { emailClaim: auth.issuer.emailClaim } : {}),
        ...(auth.issuer.jwksUri ? { jwksUri: auth.issuer.jwksUri } : {}),
      },
      issuerKeys
    )
    if (verified) bearer.put(token, { principal: verified.principal, kind: 'door', expiresAt: verified.expiresAt })
  }

  /**
   * The principal as a door answers it: with its `roles` (session-protocol
   * §8). The development user carries every role the app declares — the same
   * grant the records path gives it — and anyone else none.
   */
  const answered = (principal: Principal): Principal & { readonly roles: readonly string[] } => ({
    ...principal,
    roles: principal.id === user.id ? [...(options.roles ?? readAuth(root)?.access.roles ?? [])] : [],
  })

  function startSession(principal: Principal = user): { token: string; expiresAt: string; principal: Principal } {
    const expiresAt = Date.now() + SESSION_TTL_MS
    const token = bearer.issue({ principal, kind: 'session', expiresAt })
    return { token, expiresAt: new Date(expiresAt).toISOString(), principal: answered(principal) }
  }

  /** The password door signs in whoever it is told: the development user, or a plain member for any other e-mail. */
  function principalNamed(email: unknown): Principal {
    if (typeof email !== 'string' || !email.trim() || email.trim().toLowerCase() === user.email.toLowerCase()) return user
    const address = email.trim().toLowerCase()
    return { id: `dev-${address}`, email: address, displayName: address }
  }

  const sessionCookie = (token: string, maxAgeS: number): string =>
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=${prefix}/_auth; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}`

  function requireRunnerRequest(req: IncomingMessage): void {
    if (req.headers['x-pwapp-request'] !== '1') {
      throw new HostError(403, 'RUNNER_REQUEST_REQUIRED', 'This address answers only the runner (x-pwapp-request: 1).')
    }
  }

  // ---------------------------------------------------------------- app door

  async function door(req: IncomingMessage, res: ServerResponse, action: string): Promise<void> {
    const auth = readAuth(root)
    if (action === 'session') {
      if (req.method !== 'GET') methodNotAllowed()
      const presented = credentialOf(req)
      const grant = bearer.get(presented)
      if (grant) {
        sendJson(res, 200, { data: { principal: answered(grant.principal) } })
        return
      }
      if (presented !== undefined || auth?.required) {
        throw new HostError(401, 'SIGN_IN_REQUIRED', 'No live session.')
      }
      sendJson(res, 200, { data: { principal: null } })
      return
    }
    if (req.method !== 'POST') methodNotAllowed()
    if (action === 'logout') {
      bearer.revoke(credentialOf(req))
      sendJson(res, 200, { data: { signedOut: true } })
      return
    }
    // login / register: the password is not checked. The e-mail picks who
    // signs in (see principalNamed), so access rules can be tried as a member.
    const credentials = await readJsonObject(req)
    if (!auth || auth.topology !== 'app' || !auth.methods.includes('password')) {
      throw new HostError(404, 'NO_PASSWORD_DOOR', 'This app declares no password sign-in.')
    }
    // WHO MAY HAVE AN ACCOUNT (auth.json `registration`). Open: anyone, as
    // before. Invite: registering needs an invitation (this host takes any
    // token — it plays the owner who sent it). Closed: nobody registers.
    // Under invite and closed, only an account that exists signs in: the
    // development user, and whoever registered with an invitation here.
    const principal = principalNamed(credentials.email)
    if (action === 'register') {
      if (auth.registration === 'closed') {
        throw new HostError(403, 'REGISTRATION_CLOSED', 'This app takes no new accounts.')
      }
      if (auth.registration === 'invite') {
        if (typeof credentials.invitation !== 'string' || !credentials.invitation.trim()) {
          throw new HostError(403, 'INVITATION_REQUIRED', 'This app makes accounts by invitation only.')
        }
        invited.add(principal.id)
      }
    } else if (auth.registration !== 'open' && principal.id !== user.id && !invited.has(principal.id)) {
      throw new HostError(401, 'INVALID_CREDENTIALS', 'Email or password is wrong.')
    }
    sendJson(res, action === 'register' ? 201 : 200, { data: startSession(principal) })
  }

  function gateway(req: IncomingMessage, res: ServerResponse, url: URL, parts: string[]): void {
    const [action, method] = parts
    if (action === 'start' || action === 'callback') {
      if (req.method !== 'GET') methodNotAllowed()
      if (parts.length !== 2 || !method) notFound()
      if (action === 'start') {
        const returnTo = safeReturnTo(url.searchParams.get('returnTo'))
        const auth = readAuth(root)
        if (!auth || auth.topology !== 'app' || !providersOf(auth).some((p) => p.id === method)) {
          redirect(res, withAuthError(returnTo, 'method_unavailable'))
          return
        }
        // The provider's own leg is played by the callback below: the browser
        // still leaves the app, comes back to the callback, and lands on returnTo.
        const tx = transactions.issue({ returnTo, method, expiresAt: Date.now() + TRANSACTION_TTL_MS })
        redirect(res, `${prefix}/_auth/callback/${encodeURIComponent(method)}?tx=${encodeURIComponent(tx)}`)
        return
      }
      const tx = transactions.take(url.searchParams.get('tx') ?? undefined)
      if (!tx || tx.method !== method) {
        redirect(res, withAuthError('/', 'invalid_state'))
        return
      }
      // The provider's redirect back may carry a refusal instead of a code
      // (RFC 6749 §4.1.2.1): a declined consent returns to the app with a
      // reason the visitor can be told, and no session. `?error=` is how a
      // test plays it: `/_auth/callback/<id>?tx=…&error=access_denied`.
      const failure = url.searchParams.has('error') ? callbackFailure(url.searchParams) : null
      if (failure) {
        redirect(res, withAuthError(tx.returnTo, failure.code))
        return
      }
      const session = startSession()
      redirect(res, tx.returnTo, [sessionCookie(session.token, SESSION_TTL_MS / 1000)])
      return
    }
    if (parts.length !== 1) notFound()
    if (action === 'session') {
      if (req.method !== 'GET') methodNotAllowed()
      requireRunnerRequest(req)
      const token = cookiesOf(req)[SESSION_COOKIE]
      const grant = bearer.get(token)
      // THE SIGNED-OUT PROBE (session-protocol §4.2): the runner asks on every
      // boot with nothing stored, so "no session" is the ordinary answer — a
      // 200, not a 401 the browser logs as a failed request (Lighthouse
      // best practices 96 on every sign-in app).
      if (!token || !grant || grant.kind !== 'session') {
        sendJson(res, 200, { data: { signedIn: false } })
        return
      }
      sendJson(res, 200, {
        data: { signedIn: true, token, expiresAt: new Date(grant.expiresAt).toISOString(), principal: answered(grant.principal) },
      })
      return
    }
    if (action === 'logout') {
      if (req.method !== 'POST') methodNotAllowed()
      requireRunnerRequest(req)
      bearer.revoke(cookiesOf(req)[SESSION_COOKIE])
      sendJson(res, 200, { data: { signedOut: true } }, { 'set-cookie': sessionCookie('', 0) })
      return
    }
    notFound()
  }

  // ------------------------------------------------------------------ issuer

  async function oidc(req: IncomingMessage, res: ServerResponse, url: URL, parts: string[]): Promise<void> {
    const auth = readAuth(root)
    if (!auth || auth.topology !== 'external' || !auth.issuer) {
      throw new HostError(404, 'NO_ISSUER', 'This app declares no external issuer.')
    }
    const iss = DevIssuer.issuerUrl(originOf(req), prefix)
    const route = parts.join('/')
    if (route === '.well-known/openid-configuration') {
      if (req.method !== 'GET') methodNotAllowed()
      issuer.discovery(res, iss)
      return
    }
    if (route === 'authorize') {
      if (req.method !== 'GET') methodNotAllowed()
      issuer.authorize(req, res, url, auth)
      return
    }
    if (route === 'token') {
      if (req.method !== 'POST') methodNotAllowed()
      await issuer.token(req, res, iss, auth)
      return
    }
    if (route === 'logout') {
      if (req.method !== 'GET') methodNotAllowed()
      issuer.endSession(req, res, url, auth)
      return
    }
    notFound()
  }

  // ----------------------------------------------------------------- records

  function entityOf(typeId: string): EntityDeclaration {
    const entity = readEntities(root).find((e) => e.typeId === typeId)
    if (!entity) throw new HostError(404, 'UNKNOWN_ENTITY_TYPE', `The app declares no entity type "${typeId}".`)
    return entity
  }

  async function data(req: IncomingMessage, res: ServerResponse, url: URL, parts: string[]): Promise<void> {
    const [typeId, second] = parts
    if (!typeId || parts.length > 2) notFound()
    // A read-only host (`pwf run`) refuses a write in the store, after every
    // refusal pwf dev would give it (records.ts, READ-ONLY): sign-in first.
    const target: Target = { entity: entityOf(typeId), auth: readAuth(root), caller: { principal: principalOf(req) } }
    const params = url.searchParams
    if (second === undefined) {
      if (req.method === 'GET') {
        sendJson(res, 200, records.list(target, params))
        return
      }
      if (req.method === 'POST') {
        const record = records.create(target, await readJsonObject(req))
        sendJson(res, 201, { id: record.id, data: record })
        return
      }
      methodNotAllowed()
    }
    if (second === 'count' || second === 'aggregate') {
      if (req.method !== 'GET') methodNotAllowed()
      sendJson(res, 200, records.aggregate(target, params, second === 'count'))
      return
    }
    if (req.method === 'GET') {
      const record = records.read(target, second)
      sendJson(res, 200, { id: record.id, data: record })
      return
    }
    if (req.method === 'PATCH') {
      const record = records.update(target, second, await readJsonObject(req))
      sendJson(res, 200, { id: record.id, data: record })
      return
    }
    if (req.method === 'DELETE') {
      records.remove(target, second)
      sendJson(res, 200, { data: { id: second, deleted: true } })
      return
    }
    methodNotAllowed()
  }

  // ------------------------------------------------------------------- pages

  function receiptFor(key: string, base: string): Record<string, unknown> | undefined {
    const receipt = readReceipt(root, key)
    return receipt ? declaredReceipt(receipt, base) : undefined
  }

  /** A receipt — a page's or the layout's — as the host serves it. */
  function declaredReceipt(receipt: Record<string, unknown>, base: string): Record<string, unknown> {
    const entities = readEntities(root)
    // The record's fields ride on the source, as `pwf build` writes them
    // (record-fields.ts), so a form here sends the same body it will there;
    // so does whether only a session can be answered for it (session-sources.ts).
    const fields = declaredRecordFields({ entities })
    const declared = withSessionSources(withRecordFields(receipt, fields), entities, readAuth(root))
    return rewriteEntitySources(declared, base, new Set(entities.map((e) => e.typeId)))
  }

  function surface(req: IncomingMessage, res: ServerResponse, parts: string[]): void {
    if (req.method !== 'GET') methodNotAllowed()
    // A page in a folder of app/surfaces/ (`docs/intro`) is a nested path.
    const file = parts.length > 0 ? parts.join('/') : undefined
    if (!file || !file.endsWith('.receipt.json')) notFound()
    const key = file.slice(0, -'.receipt.json'.length)
    // The sign-in screen is the page a visitor signs in ON: refusing it
    // without a session would leave nothing to sign in with.
    if (readAuth(root)?.required && !principalOf(req) && key !== readSignInKey(root)) {
      throw new HostError(401, 'SIGN_IN_REQUIRED', 'Sign in to open this page.')
    }
    const receipt = receiptFor(key, originOf(req) + prefix)
    if (!receipt) notFound()
    sendJson(res, 200, receipt)
  }

  // ------------------------------------------------------------------ router

  async function route(req: IncomingMessage, res: ServerResponse, url: URL, rest: string): Promise<void> {
    const [head, ...tail] = segments(rest)
    switch (head) {
      case 'login':
      case 'register':
      case 'logout':
      case 'session':
        if (tail.length > 0) notFound()
        return door(req, res, head)
      case '_auth':
        return gateway(req, res, url, tail)
      case 'oidc':
        return oidc(req, res, url, tail)
      case 'records':
        return data(req, res, url, tail)
      case 'surfaces':
        return surface(req, res, tail)
      default:
        notFound()
    }
  }

  return {
    envelopeEntries(origin: string): Readonly<Record<string, unknown>> {
      const base = origin.replace(/\/+$/, '') + prefix
      const out: Record<string, unknown> = {}
      const auth = authAddresses(readAuth(root), base, issuerMode)
      if (auth) out['auth.json'] = auth
      for (const key of surfaceKeys(root)) {
        const receipt = receiptFor(key, base)
        if (receipt) out[`surfaces/${key}.receipt.json`] = receipt
      }
      // The app's layout (receipt §4), its sources reading from the host like a page's.
      const layout = readLayoutReceipt(root)
      if (layout) out['layout.receipt.json'] = declaredReceipt(layout, base)
      return out
    },

    async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      let url: URL
      try {
        url = new URL(req.url ?? '/', 'http://localhost')
      } catch {
        return false
      }
      const path = url.pathname
      if (path !== prefix && !path.startsWith(`${prefix}/`)) return false
      try {
        await admitIssuerToken(req)
        await route(req, res, url, path.slice(prefix.length))
      } catch (err) {
        if (res.headersSent) {
          res.end()
        } else if (err instanceof HostError) {
          sendError(res, err)
        } else {
          // A broken definition file is the developer's to fix; say which.
          sendError(res, new HostError(500, 'HOST_ERROR', err instanceof Error ? err.message : String(err)))
        }
      }
      return true
    },

    reseed(): void {
      records.reset()
    },

    reset(): void {
      records.reset()
      bearer.clear()
      transactions.clear()
      issuer.reset()
    },
  }
}

function withAuthError(returnTo: string, code: string): string {
  const [path, hash] = splitHash(returnTo)
  return `${path}${path.includes('?') ? '&' : '?'}auth_error=${encodeURIComponent(code)}${hash}`
}

function splitHash(value: string): [string, string] {
  const at = value.indexOf('#')
  return at === -1 ? [value, ''] : [value.slice(0, at), value.slice(at)]
}
