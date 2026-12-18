/**
 * In-process fakes of the two PhiWebs services pwf talks to, shaped as the
 * real ones answer, listening on 127.0.0.1 only:
 *
 * - the auth service: OIDC discovery, an authorization endpoint that approves
 *   at once and redirects to the loopback with the code (checking PKCE S256,
 *   the client, the resource and the redirect), a token endpoint with rotating
 *   refresh tokens, and a revocation endpoint;
 * - the market: a pack's versions, signed download addresses, the licence
 *   public key, and the errors the real one sends (NOT_ENTITLED,
 *   VERSION_OUTSIDE_WINDOW, DOWNLOADS_SUSPENDED).
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sha256Hex } from '@pwfabric/pack'
import { engineVersion } from '../../commands/lib/identity.js'
import { canonicalJson } from '../../phiwebs/licence.js'

const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url')
/** A JWT-shaped token (unsigned: pwf only reads the claims; the fake market checks its own registry). */
function jwt(claims: Record<string, unknown>): string {
  return `${b64({ alg: 'ES256', typ: 'at+jwt' })}.${b64(claims)}.${randomBytes(8).toString('base64url')}`
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
}

function listen(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((e: unknown) => send(res, 500, { error: String(e) }))
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      resolve({
        url,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
      })
    })
  })
}

// ---------------------------------------------------------------- auth

export interface FakeAuthOptions {
  /** List offline_access in `scopes_supported` (default true). */
  readonly offlineAccess?: boolean
  /** The authorization endpoint redirects with this error instead of a code. */
  readonly deny?: string
  /** Seconds an access token lives (default 600). */
  readonly expiresIn?: number
  /** Put the e-mail into the access token as well as the id token. */
  readonly emailInAccessToken?: boolean
  readonly email?: string
  readonly organisationId?: string
  /** Publish no revocation endpoint. */
  readonly noRevocation?: boolean
  /** The access token's `aud` (default `market`); `null` leaves it out. */
  readonly audience?: string | string[] | null
}

export interface FakeAuth {
  readonly url: string
  /** Every authorize request, as its query parameters. */
  readonly authorizations: Record<string, string>[]
  /** Every token request, as its form. */
  readonly tokenRequests: Record<string, string>[]
  readonly revoked: { token: string; hint: string | undefined }[]
  /** Access tokens the market accepts. */
  readonly accessTokens: Set<string>
  /** Make every refresh fail with invalid_grant. */
  refuseRefresh: boolean
  /** Make every refresh answer this status with a body that is no token (a bad moment of the auth service). */
  failRefreshWith: number | undefined
  close(): Promise<void>
}

export async function startFakeAuth(options: FakeAuthOptions = {}): Promise<FakeAuth> {
  const email = options.email ?? 'ada@example.com'
  const org = options.organisationId ?? 'org_acme'
  const codes = new Map<string, { challenge: string; redirectUri: string }>()
  const refreshTokens = new Set<string>()
  let url = ''
  const state: FakeAuth = {
    get url() {
      return url
    },
    authorizations: [],
    tokenRequests: [],
    revoked: [],
    accessTokens: new Set(),
    refuseRefresh: false,
    failRefreshWith: undefined,
    close: async () => {},
  }
  const issue = (scope: string): Record<string, unknown> => {
    const now = Math.floor(Date.now() / 1000)
    const accessToken = jwt({ iss: url, sub: 'user_1', ...(options.audience === null ? {} : { aud: options.audience ?? 'market' }), org, scope, iat: now, exp: now + 600, jti: randomBytes(4).toString('hex'), ...(options.emailInAccessToken ? { email } : {}) })
    state.accessTokens.add(accessToken)
    const refreshToken = `rt_${randomBytes(12).toString('hex')}`
    refreshTokens.add(refreshToken)
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: options.expiresIn ?? 600,
      refresh_token: refreshToken,
      id_token: jwt({ iss: url, sub: 'user_1', aud: 'pwf-cli', email, email_verified: true }),
      scope,
    }
  }

  const server = await listen(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    if (u.pathname === '/.well-known/openid-configuration') {
      return send(res, 200, {
        issuer: url,
        authorization_endpoint: `${url}/authorize`,
        token_endpoint: `${url}/token`,
        ...(options.noRevocation ? {} : { revocation_endpoint: `${url}/revoke` }),
        scopes_supported: ['openid', 'email', ...(options.offlineAccess === false ? [] : ['offline_access']), 'packs:read', 'licences:read', 'downloads:read'],
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (u.pathname === '/authorize') {
      const q = Object.fromEntries(u.searchParams)
      state.authorizations.push(q)
      const redirect = q['redirect_uri'] ?? ''
      if (q['client_id'] !== 'pwf-cli' || q['response_type'] !== 'code' || q['code_challenge_method'] !== 'S256' || q['resource'] !== 'urn:phiwebs:market' || !/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(redirect)) {
        return send(res, 400, { error: 'invalid_request' })
      }
      const back = new URL(redirect)
      if (options.deny) back.searchParams.set('error', options.deny)
      else {
        const code = randomBytes(8).toString('hex')
        codes.set(code, { challenge: q['code_challenge'] ?? '', redirectUri: redirect })
        back.searchParams.set('code', code)
      }
      back.searchParams.set('state', q['state'] ?? '')
      res.writeHead(302, { location: back.href }).end()
      return
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(await readBody(req)))
      state.tokenRequests.push(form)
      if (form['client_id'] !== 'pwf-cli' || form['resource'] !== 'urn:phiwebs:market') return send(res, 400, { error: 'invalid_target' })
      const scope = `openid email packs:read licences:read downloads:read${options.offlineAccess === false ? '' : ' offline_access'}`
      if (form['grant_type'] === 'authorization_code') {
        const c = codes.get(form['code'] ?? '')
        codes.delete(form['code'] ?? '')
        const challenge = createHash('sha256').update(form['code_verifier'] ?? '').digest('base64url')
        if (!c || c.challenge !== challenge || c.redirectUri !== form['redirect_uri']) return send(res, 400, { error: 'invalid_grant', error_description: 'grant request is invalid' })
        return send(res, 200, issue(scope))
      }
      if (form['grant_type'] === 'refresh_token') {
        const rt = form['refresh_token'] ?? ''
        if (state.failRefreshWith) return send(res, state.failRefreshWith, { error: 'server_error' })
        if (state.failRefreshWith) return send(res, state.failRefreshWith, { error: 'server_error' })
        if (state.refuseRefresh || !refreshTokens.delete(rt)) return send(res, 400, { error: 'invalid_grant', error_description: 'refresh token is invalid' })
        return send(res, 200, issue(scope))
      }
      return send(res, 400, { error: 'unsupported_grant_type' })
    }
    if (u.pathname === '/revoke' && req.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(await readBody(req)))
      state.revoked.push({ token: form['token'] ?? '', hint: form['token_type_hint'] })
      refreshTokens.delete(form['token'] ?? '')
      state.accessTokens.delete(form['token'] ?? '')
      res.writeHead(200).end()
      return
    }
    send(res, 404, { error: 'not_found' })
  })
  url = server.url
  state.close = server.close
  return state
}

// -------------------------------------------------------------- market

export interface FakeVersion {
  readonly version: string
  readonly releasedAt: string
  readonly engines?: string
  /** The version's runtime, as a market that reports it lists it. */
  readonly runtime?: string
  readonly bytes: Uint8Array
}

export interface FakeMarketOptions {
  readonly auth: FakeAuth
  /** Pack id to its versions. */
  readonly packs: Record<string, readonly FakeVersion[]>
  /** Pack id to the instant until which the organisation's licence covers versions; absent: no grant. */
  readonly grants?: Record<string, string>
  readonly suspended?: boolean
  /** The pack is licensed only for another project's app: the download is refused with PACK_SCOPED_TO_APP. */
  readonly scopedToApp?: boolean
  /** The message of the NOT_ENTITLED answer (to test what the terminal is shown). */
  readonly notEntitledMessage?: string
  /** Serve different bytes than the sha256 the market lists. */
  readonly tamper?: boolean
  /** Put a licence key of this keyId and key into the well-known route. */
  readonly licenceKey?: { keyId: string; publicKeyPem: string }
}

export interface FakeMarket {
  readonly url: string
  /** Every download request: pack, version, project id and the token's bearer. */
  readonly downloads: { packId: string; version: string; projectId: string | undefined; token: string }[]
  /** Calls to the licence key route. */
  keyFetches: number
  /** The next authorised call answers 401 once (a token the market no longer accepts). */
  reject401Once: boolean
  close(): Promise<void>
}

export async function startFakeMarket(options: FakeMarketOptions): Promise<FakeMarket> {
  let url = ''
  const state: FakeMarket = {
    get url() {
      return url
    },
    downloads: [],
    keyFetches: 0,
    reject401Once: false,
    close: async () => {},
  }
  const err = (res: ServerResponse, status: number, code: string, message: string): void => send(res, status, { error: { code, message } })
  const bearer = (req: IncomingMessage): string | undefined => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
  const licensed = (packId: string, releasedAt: string): boolean => {
    const until = options.grants?.[packId]
    return until !== undefined && Date.parse(releasedAt) <= Date.parse(until)
  }

  const server = await listen(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const token = bearer(req)
    if (token && state.reject401Once) {
      state.reject401Once = false
      return err(res, 401, 'UNAUTHENTICATED', 'token rejected')
    }
    if (u.pathname === '/.well-known/licence-public-key') {
      state.keyFetches++
      return send(res, 200, { alg: 'Ed25519', format: 'spki-pem', ...(options.licenceKey ?? { keyId: 'none', publicKeyPem: 'none' }) })
    }
    const blob = /^\/blob\/(.+)$/.exec(u.pathname)
    if (blob) {
      if (req.headers.authorization) return err(res, 400, 'VALIDATION_FAILED', 'a signed address takes no token')
      const [packId, version] = decodeURIComponent(blob[1] as string).split('|') as [string, string]
      const v = options.packs[packId]?.find((x) => x.version === version)
      if (!v) return err(res, 404, 'NOT_FOUND', 'unknown blob')
      res.writeHead(200, { 'content-type': 'application/gzip' }).end(options.tamper ? Buffer.from([...v.bytes].reverse()) : Buffer.from(v.bytes))
      return
    }
    const m = /^\/v1\/packs\/((?:[a-z0-9-]+\/)?[a-z0-9-]+)\/versions(?:\/([^/]+)\/download)?$/.exec(u.pathname)
    if (!m) return err(res, 404, 'NOT_FOUND', 'no such route')
    const packId = `@pwpack/${m[1]}`
    const versions = options.packs[packId]
    if (!versions) return err(res, 404, 'NOT_FOUND', 'unknown pack')
    const signedIn = token !== undefined && options.auth.accessTokens.has(token)
    if (token !== undefined && !signedIn) return err(res, 401, 'UNAUTHENTICATED', 'invalid token')
    if (m[2] === undefined && req.method === 'GET') {
      return send(res, 200, {
        packId,
        versions: [...versions].reverse().map((v) => ({
          version: v.version,
          releasedAt: v.releasedAt,
          // By default every version runs on this engine.
          engines: v.engines ?? `^${engineVersion()}`,
          ...(v.runtime !== undefined ? { runtime: v.runtime } : {}),
          sha256: sha256Hex(v.bytes),
          sizeBytes: v.bytes.length,
          licensed: signedIn ? licensed(packId, v.releasedAt) : null,
        })),
      })
    }
    if (m[2] !== undefined && req.method === 'POST') {
      if (!signedIn) return err(res, 401, 'UNAUTHENTICATED', 'sign in')
      const projectId = req.headers['x-project-id'] as string | undefined
      if (!projectId) return err(res, 400, 'VALIDATION_FAILED', 'X-Project-Id is required')
      const v = versions.find((x) => x.version === m[2])
      if (!v) return err(res, 404, 'NOT_FOUND', 'unknown pack version')
      if (options.suspended) return err(res, 423, 'DOWNLOADS_SUSPENDED', 'downloads are suspended for this organisation')
      if (options.scopedToApp) return send(res, 403, { error: { code: 'PACK_SCOPED_TO_APP', message: 'this pack is licensed for another project', details: { projectIds: ['00000000-0000-4000-8000-000000000001'] } } })
      if (options.grants?.[packId] === undefined) return err(res, 403, 'NOT_ENTITLED', options.notEntitledMessage ?? 'this organisation has no licence for the pack')
      if (!licensed(packId, v.releasedAt)) return err(res, 403, 'VERSION_OUTSIDE_WINDOW', 'this version was released after the licence window')
      state.downloads.push({ packId, version: v.version, projectId, token: token as string })
      return send(res, 200, {
        url: `${url}/blob/${encodeURIComponent(`${packId}|${v.version}`)}?X-Signature=very-secret`,
        sha256: sha256Hex(v.bytes),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      })
    }
    err(res, 405, 'NOT_FOUND', 'no such route')
  })
  url = server.url
  state.close = server.close
  return state
}

// ------------------------------------------------------------- licence

export interface LicenceKeys {
  readonly keyId: string
  readonly publicKeyPem: string
  readonly privateKey: KeyObject
}

export function newLicenceKeys(keyId = 'key-1'): LicenceKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { keyId, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey }
}

/** A licence file as the market signs it. */
export function signedLicence(keys: LicenceKeys, licence: Record<string, unknown>): Record<string, unknown> {
  return {
    format: 'phiwebs-licence/1',
    licence,
    signature: { alg: 'Ed25519', keyId: keys.keyId, value: sign(null, Buffer.from(canonicalJson(licence), 'utf8'), keys.privateKey).toString('base64') },
  }
}
