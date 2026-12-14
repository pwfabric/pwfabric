/**
 * The app's REAL issuer's door token, checked by the local host.
 *
 * With `pwf dev --issuer declared` the runner signs in at the issuer
 * `auth.json` names, not at the local stand-in, so the token it
 * sends to the app's records is one the host did not mint. It is believed
 * only when it is a JWT signed (RS256) by a key the issuer publishes
 * (`jwks_uri` of its discovery document), whose `iss` is the issuer, whose
 * `aud` is the declared audience (as written, or without its URI scheme
 * prefix — the form some issuers write in an access token), and that has not
 * expired. Anything else is no principal: the caller is a visitor.
 *
 * Keys are fetched once per issuer and refetched when a token names a key
 * id the cached set does not hold (the issuer rolled its keys).
 */
import { insecureTokenUrlReason } from '@pwfabric/contracts/secure-url'
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import type { Principal } from './tokens.js'

export interface IssuerCheck {
  readonly issuer: string
  readonly audience?: string
  readonly clientId: string
  /** The claim that holds the caller's stable id (default `sub`). */
  readonly subjectClaim?: string
  /**
   * The claim that holds the caller's e-mail (default `email`, believed only with `email_verified: true`). Naming
   * another claim (a sign-in name) is the declaration's statement that its issuer assigns that name itself; the
   * token's `iss` must equal the declared issuer exactly, so it is that issuer's own.
   */
  readonly emailClaim?: string
  /**
   * The issuer's key set, when the declaration names it (`auth.json` `issuer.jwksUri`). By default the keys come
   * from the `jwks_uri` of the issuer's discovery document, which has to be on the issuer's own origin. An issuer
   * whose keys live on another origin (Google: `accounts.google.com` and `www.googleapis.com`) states them here:
   * the declaration is the author's statement, so the discovery document is not consulted and no origin is
   * compared. It must be https (or loopback), and a redirect is still never followed.
   */
  readonly jwksUri?: string
}

/** What a verified token stands for, and until when. */
export interface VerifiedToken {
  readonly principal: Principal
  readonly expiresAt: number
}

type Fetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>

const b64urlJson = (part: string): Record<string, unknown> | undefined => {
  try {
    const v = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

export class IssuerKeys {
  private readonly keys = new Map<string, Promise<Map<string, JsonWebKey>>>()
  private static cacheKey(issuer: string, declared?: string): string {
    return declared ? `${issuer}\n${declared}` : issuer
  }

  // A redirect is never followed: the origin check on `jwks_uri` would mean nothing if the keys could come from wherever it leads.
  constructor(private readonly fetchJson: Fetch = (url) => fetch(url, { redirect: 'error' })) {}

  private load(issuer: string, declared?: string): Promise<Map<string, JsonWebKey>> {
    const cacheKey = IssuerKeys.cacheKey(issuer, declared)
    const pending = (async () => {
      const issuerRefusal = insecureTokenUrlReason(issuer, 'the issuer')
      if (issuerRefusal) throw new Error(issuerRefusal)
      let jwksUri: string
      if (declared) {
        // The declaration names the key set: it is used as written, over https (or loopback).
        const declaredRefusal = insecureTokenUrlReason(declared, 'the declared jwksUri')
        if (declaredRefusal) throw new Error(declaredRefusal)
        jwksUri = declared
      } else {
        const disc = await this.fetchJson(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`)
        if (!disc.ok) throw new Error('issuer discovery failed')
        const found = ((await disc.json()) as { jwks_uri?: unknown }).jwks_uri
        if (typeof found !== 'string') throw new Error('issuer publishes no jwks_uri')
        // The keys come from the issuer's own origin, over https (or loopback): a discovery document does not send this machine anywhere else.
        const jwksRefusal = insecureTokenUrlReason(found, 'jwks_uri')
        if (jwksRefusal) throw new Error(jwksRefusal)
        if (new URL(found).origin !== new URL(issuer).origin) throw new Error('jwks_uri is not on the issuer\'s origin')
        jwksUri = found
      }
      const set = await this.fetchJson(jwksUri)
      if (!set.ok) throw new Error('issuer keys unreachable')
      const list = ((await set.json()) as { keys?: unknown }).keys
      const out = new Map<string, JsonWebKey>()
      if (Array.isArray(list)) {
        for (const k of list) {
          if (k && typeof k === 'object' && typeof (k as { kid?: unknown }).kid === 'string') out.set((k as { kid: string }).kid, k as JsonWebKey)
        }
      }
      return out
    })()
    pending.catch(() => this.keys.delete(cacheKey))
    this.keys.set(cacheKey, pending)
    return pending
  }

  async keyFor(issuer: string, kid: string, declaredJwksUri?: string): Promise<JsonWebKey | undefined> {
    const cached = await (this.keys.get(IssuerKeys.cacheKey(issuer, declaredJwksUri)) ?? this.load(issuer, declaredJwksUri))
    if (cached.has(kid)) return cached.get(kid)
    return (await this.load(issuer, declaredJwksUri)).get(kid)
  }
}

/** The principal a valid door token of the declared issuer stands for, or undefined. */
export async function verifyIssuerToken(
  token: string,
  check: IssuerCheck,
  keys: IssuerKeys,
  now: number = Date.now()
): Promise<VerifiedToken | undefined> {
  const parts = token.split('.')
  if (parts.length !== 3) return undefined
  const [h, p, s] = parts as [string, string, string]
  const header = b64urlJson(h)
  const claims = b64urlJson(p)
  if (!header || !claims || header['alg'] !== 'RS256' || typeof header['kid'] !== 'string') return undefined
  let jwk: JsonWebKey | undefined
  try {
    jwk = await keys.keyFor(check.issuer, header['kid'], check.jwksUri)
  } catch {
    return undefined
  }
  if (!jwk) return undefined
  let ok = false
  try {
    ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'))
  } catch {
    ok = false
  }
  if (!ok) return undefined
  const trim = (v: string): string => v.replace(/\/+$/, '')
  if (typeof claims['iss'] !== 'string' || trim(claims['iss']) !== trim(check.issuer)) return undefined
  const audience = check.audience ? trim(check.audience) : undefined
  const accepted = new Set([audience, audience?.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''), check.clientId].filter((a): a is string => Boolean(a)))
  const aud = claims['aud']
  const auds = Array.isArray(aud) ? aud : [aud]
  if (!auds.some((a) => typeof a === 'string' && accepted.has(trim(a)))) return undefined
  const exp = typeof claims['exp'] === 'number' ? claims['exp'] * 1000 : 0
  if (exp <= now) return undefined
  // An ACCESS token: it carries delegated scopes (`scp`) or app roles. An ID
  // token — same issuer, same client as its audience — carries neither and
  // is not a credential for the records.
  if (typeof claims['scp'] !== 'string' && !Array.isArray(claims['roles'])) return undefined
  if (typeof claims['nbf'] === 'number' && claims['nbf'] * 1000 > now + 60_000) return undefined
  const subject = claims[check.subjectClaim ?? 'sub']
  const id = typeof subject === 'string' && subject !== '' ? subject : undefined
  // Never the local dev user's id (local-host DEFAULT_DEV_USER): an issuer
  // principal must not be mistaken for the signed-in developer.
  if (!id || id === 'dev-user') return undefined
  const email = verifiedEmail(claims, check.emailClaim)
  const displayName = typeof claims['name'] === 'string' ? claims['name'] : email
  return { principal: { id, email, displayName }, expiresAt: exp }
}

/**
 * The caller's e-mail, only when the issuer vouches for it, because
 * `$caller.email` rules trust it. An `email` claim counts when
 * `email_verified` is true. A claim the declaration names as its e-mail
 * claim (`emailClaim`: a sign-in name the issuer assigns itself) counts as
 * written. Anything else gives '' — `$caller.email` then matches nothing;
 * `$caller.id` still works.
 */
export function verifiedEmail(claims: Record<string, unknown>, emailClaim?: string): string {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const email = str(claims['email'])
  if (email && claims['email_verified'] === true) return email
  return emailClaim && emailClaim !== 'email' ? (str(claims[emailClaim]) ?? '') : ''
}
