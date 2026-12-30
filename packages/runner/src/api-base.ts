/**
 * THE APP'S OWN API BASE, and which data requests may carry the visitor's
 * session.
 *
 * Every source that reads the app's own records is a plain `fetch` to
 * `<base>/records/…`, and the source names its credential with
 * `authProviderRef: "<base>"`. The runner answers that ref with the visitor's
 * session token — and ONLY that ref: answering every ref would hand the token
 * to a connector's third-party endpoint.
 *
 * The base is not a constant either end agrees on; it is read back out of the
 * door `auth.json` was written with, the same way for every sign-in method:
 *
 *   1. `apiBase`, when `auth.json` states it;
 *   2. otherwise the first door address that ends in its known route —
 *      `loginUrl` (`/login`), `registerUrl` (`/register`), `sessionUrl`
 *      (`/session`), `logoutUrl` (`/logout`), `startUrl` (`/_auth/start`),
 *      `gatewaySessionUrl` (`/_auth/session`), `gatewayLogoutUrl`
 *      (`/_auth/logout`) — with that route removed.
 *
 * So a password door (`<base>/login`) and a provider door whose gateway
 * listens under the base (`<base>/_auth/start`) give the same answer. A
 * gateway on the app's own origin (`/_auth/start`) leaves nothing to read a
 * base from; such a host states `apiBase`.
 */

import { insecureTokenUrlReason, isLoopbackHost } from '@pwfabric/contracts/secure-url'
import type { PwappAuth } from './types.js'

type DoorAddresses = Pick<
  PwappAuth,
  'apiBase' | 'loginUrl' | 'registerUrl' | 'sessionUrl' | 'logoutUrl' | 'startUrl' | 'gatewaySessionUrl' | 'gatewayLogoutUrl'
>

/** Door addresses in the order they are read, each with the route it ends in. */
const DOOR_ROUTES: readonly (readonly [keyof DoorAddresses, string])[] = [
  ['loginUrl', '/login'],
  ['registerUrl', '/register'],
  ['sessionUrl', '/session'],
  ['logoutUrl', '/logout'],
  ['startUrl', '/_auth/start'],
  ['gatewaySessionUrl', '/_auth/session'],
  ['gatewayLogoutUrl', '/_auth/logout'],
]

const trimSlashes = (s: string): string => s.replace(/\/+$/, '')

/** The app's own API base, or `null` when `auth.json` gives nothing to read one from. */
export function ownApiBaseOf(auth: Partial<DoorAddresses> | null | undefined): string | null {
  if (!auth) return null
  if (typeof auth.apiBase === 'string' && trimSlashes(auth.apiBase)) return trimSlashes(auth.apiBase)
  for (const [key, route] of DOOR_ROUTES) {
    const address = auth[key]
    if (typeof address !== 'string') continue
    const bare = trimSlashes(address.split(/[?#]/)[0] ?? '')
    if (!bare.endsWith(route)) continue
    const base = bare.slice(0, -route.length)
    if (base) return base
  }
  return null
}

function absolute(address: string, against: string): string | null {
  try {
    return trimSlashes(new URL(address, against).href)
  } catch {
    return null
  }
}

/**
 * Whether a source's `authProviderRef` names this app's own API.
 *
 * Equal as written (trailing slashes aside), or equal once both are resolved
 * against the page — `pwf dev` writes `/_host`, a host may write the full
 * address; both name the same door.
 */
export function isOwnApiRef(ref: string | undefined, base: string | null, pageUrl?: string): boolean {
  if (!ref || !base) return false
  if (trimSlashes(ref) === base) return true
  const page = pageUrl ?? (typeof location !== 'undefined' ? location.href : undefined)
  if (!page) return false
  const a = absolute(ref, page)
  return a !== null && a === absolute(base, page)
}

// ============================================================
// DECLARED BASES — an address under one carries the visitor's token
// ============================================================

/**
 * An API address the app declared, and the resource its tokens are for.
 * `resource` is undefined for the app's own (`auth.json` `resource`).
 */
export interface DeclaredBase {
  readonly base: string
  readonly resource: string | undefined
}

/**
 * A base a token may be sent to: https, or http on a loopback host. A declared
 * base that is http elsewhere is skipped (and said once), so no request to it
 * ever carries the visitor's token.
 */
const isWebAddress = (s: string): boolean => {
  if (!/^https?:\/\//i.test(s)) return false
  const refusal = insecureTokenUrlReason(s, 'a declared API base or connection resource')
  if (refusal) console.error(`[pwapp] ${refusal}; no token is sent to it`)
  return refusal === undefined
}

/**
 * The bases a visitor's token may follow a request to, besides the app's own
 * record API:
 *
 *  - an issuer app's `apiBase` (`auth.json` `issuer.apiBase`): the app's own
 *    resource; only for `oauth2-pkce` — an app door's base is the host's;
 *  - each connection's `resource` that is itself an absolute address: a
 *    request under it carries that resource's token.
 *
 * Nothing else is ever answered: a token must not reach an address nobody
 * declared.
 */
export function declaredBasesOf(
  auth: Pick<PwappAuth, 'provider' | 'apiBase'> | null | undefined,
  connections: readonly { readonly resource?: string }[] | undefined
): DeclaredBase[] {
  const bases: DeclaredBase[] = []
  if (auth?.provider === 'oauth2-pkce' && typeof auth.apiBase === 'string' && trimSlashes(auth.apiBase) && isWebAddress(auth.apiBase)) {
    bases.push({ base: trimSlashes(auth.apiBase), resource: undefined })
  }
  for (const c of connections ?? []) {
    if (typeof c.resource === 'string' && isWebAddress(c.resource)) bases.push({ base: trimSlashes(c.resource), resource: c.resource })
  }
  return bases
}

/** The longest declared base `url` is under (at a path boundary), or undefined. */
export function declaredBaseOf(bases: readonly DeclaredBase[], url: string): DeclaredBase | undefined {
  let best: DeclaredBase | undefined
  const bare = url.split(/[?#]/)[0] ?? ''
  for (const b of bases) {
    const under = bare === b.base || bare.startsWith(`${b.base}/`)
    if (under && (!best || b.base.length > best.base.length)) best = b
  }
  return best
}

/**
 * The base a credential ref belongs to: this app's own API (`ownBase`) or a declared base, else
 * `undefined` (an unknown ref, a name, a path nobody declared: no token). The data service sends
 * the token only to a request under the base returned here.
 */
export function refBaseOf(ref: string, ownBase: string | null, declared: readonly DeclaredBase[]): string | undefined {
  if (isOwnApiRef(ref, ownBase)) return ownBase ?? undefined
  return declared.find((b) => b.base === trimSlashes(ref))?.base
}

// ============================================================
// A DECLARED CONNECTION ON THE APP'S OWN API — the one an app door's token may follow
// ============================================================

/**
 * Whether a declared engine's host, filled from its connection's config, is
 * this app's own API base or under it (at a path boundary).
 *
 * An app with its own sign-in has one credential, the door's session, and it
 * is good at the app's own API only. A connection whose engine is declared on
 * that API (`host: "{baseUrl}"`, `baseUrl` the API base) may carry it; any
 * other host gets nothing, so the session never reaches a third party. A host
 * template naming a config value the connection does not have is no address.
 */
export function isConnectionOnOwnApi(
  engine: { readonly host?: unknown } | null | undefined,
  config: Readonly<Record<string, unknown>> | undefined,
  base: string | null,
  pageUrl?: string
): boolean {
  if (!base || typeof engine?.host !== 'string') return false
  let missing = false
  const filled = engine.host.replace(/\{([^{}]+)\}/g, (_m, key: string) => {
    const value = config?.[key]
    if (typeof value === 'string' && value) return value
    missing = true
    return ''
  })
  if (missing || !filled.trim()) return false
  // As the engine reads it: a bare host is https; an explicit scheme is kept.
  const host = /^https?:\/\//i.test(filled) ? filled : `https://${filled.replace(/^\/+/, '')}`
  const page = pageUrl ?? (typeof location !== 'undefined' ? location.href : undefined)
  const own = page ? absolute(base, page) : /^https?:\/\//i.test(base) ? trimSlashes(base) : null
  const at = absolute(host, page ?? 'https://invalid.invalid/')
  if (!own || !at) return false
  return at === own || at.startsWith(`${own}/`)
}

/**
 * The absolute address a declared engine sends its requests under, read as the
 * engine reads it (runtime `declaredOrigin`): `{name}` filled from the texts of
 * the connection's config, a bare host is https, and http stays only on a
 * loopback host. Undefined when that is no address.
 */
export function connectionAddress(engine: { readonly host?: unknown } | null | undefined, config: Readonly<Record<string, unknown>> | undefined): string | undefined {
  if (typeof engine?.host !== 'string') return undefined
  const filled = engine.host.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = config && Object.hasOwn(config, key) ? config[key] : undefined
    return typeof value === 'string' ? value : whole
  })
  const rest = filled.replace(/^https?:\/\//i, '')
  try {
    const plain = /^http:\/\//i.test(filled) && isLoopbackHost(new URL(`http://${rest}`).hostname)
    return new URL(`${plain ? 'http' : 'https'}://${rest}`).href
  } catch {
    return undefined
  }
}
