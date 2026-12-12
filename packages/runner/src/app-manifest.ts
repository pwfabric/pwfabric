/**
 * `app.json` — what an app folder says about itself — and the check made before it is opened.
 *
 * The check (`checkApp`) is the ONE place that decides whether a host can run an app; every environment
 * (a local shell, a portal, a chat client) asks it with its own {@link HostCapabilities} and shows the same card states.
 * `scopedSession` is the broker that hands a child app only what its `requires` declares.
 *
 * @module @pwfabric/runner/app-manifest
 */
import type { AuthBridge } from './auth.js'

/** How the app signs people in: an external OpenID Connect issuer (`oidc`), the app's own password door, or not at all. */
export type AppIdentity = 'oidc' | 'password' | 'none'
const IDENTITIES: readonly AppIdentity[] = ['oidc', 'password', 'none']

/** Display text by locale tag (`{ en: 'News', fr: 'Actualités' }`). */
export type LocalizedText = Readonly<Record<string, string>>

export interface AppRequires {
  readonly identity: AppIdentity
  /** The `oidc` issuer the app signs in at. A host signed in at another issuer asks for a separate sign-in. */
  readonly issuer?: string
  /** Permissions (scopes) the app reads with, as its issuer's API spells them. */
  readonly scopes?: readonly string[]
  /**
   * Resources (API audiences) a token may be handed out for. An app that asks for `scopes` must declare them: there is
   * no default. The first one answers a token request that names no resource.
   */
  readonly resources?: readonly string[]
  /** `true`: the app uses a connection with a secret key and needs a server. */
  readonly server?: boolean
}

export interface AppManifest {
  readonly id: string
  readonly title: LocalizedText
  readonly description?: LocalizedText
  readonly icon?: string
  readonly version: string
  /** The engine version the app was built with. */
  readonly engine: string
  /** The page the app opens on. */
  readonly entry: string
  readonly requires: AppRequires
  /** Every block type the app uses (the hub must carry them all). */
  readonly blocks: readonly string[]
  /** Card order (ascending) and whether the card shows; display only, not permission. */
  readonly order?: number
  readonly visible?: boolean
  /**
   * What the app lets its host decide. Default: nothing (the app keeps its own design, theme and language controls).
   * `followTheme`: the host's light/dark is the app's, and the app hides its own toggle. `followLanguage`: the host's
   * language is the app's, and the app hides its own language switch. The host's bell and account menu always replace the app's.
   */
  readonly host?: { readonly followTheme?: boolean; readonly followLanguage?: boolean }
  /**
   * Who sees the card: group keys (the role keys the apps use, e.g. `ed-admin`); the person must hold one of them.
   * Absent or empty: everyone. Visibility only (an app that is not shown is not opened by its address either);
   * The data's own API still decides who can read it.
   */
  readonly audience?: readonly string[]
  /** Stage 2: sealed signature and license. Reserved; ignored. */
  readonly signature: null | Record<string, unknown>
  readonly license: null | Record<string, unknown>
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v !== ''
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

export function parseAppManifest(json: unknown): AppManifest {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const problems: string[] = []
  if (!isStr(o['id'])) problems.push('id must be a non-empty string')
  const title = o['title'] as Record<string, unknown> | undefined
  if (!title || typeof title !== 'object' || !Object.values(title).some(isStr)) problems.push('title needs at least one non-empty string, by locale tag')
  if (!isStr(o['version'])) problems.push('version must be a string')
  if (!isStr(o['engine'])) problems.push('engine must be a string')
  if (!isStr(o['entry'])) problems.push('entry must be a string')
  const req = o['requires'] as Record<string, unknown> | undefined
  if (!req || !IDENTITIES.includes(req['identity'] as AppIdentity)) problems.push(`requires.identity must be one of ${IDENTITIES.join(', ')}`)
  else {
    if (req['scopes'] !== undefined && !isStrs(req['scopes'])) problems.push('requires.scopes must be a list of strings')
    if (req['resources'] !== undefined && !isStrs(req['resources'])) problems.push('requires.resources must be a list of strings')
    if (req['issuer'] !== undefined && !isStr(req['issuer'])) problems.push('requires.issuer must be a string')
    if (isStrs(req['scopes']) && req['scopes'].length > 0 && !(isStrs(req['resources']) && req['resources'].length > 0)) problems.push('requires.resources must name the resources the scopes are for')
  }
  const host = o['host']
  if (host !== undefined && (typeof host !== 'object' || host === null || Object.values(host).some((v) => typeof v !== 'boolean'))) problems.push('host must be { followTheme?: boolean, followLanguage?: boolean }')
  if (o['audience'] !== undefined && !isStrs(o['audience'])) problems.push('audience must be a list of group keys')
  if (!isStrs(o['blocks'])) problems.push('blocks must be a list of block types')
  if (problems.length > 0) throw new Error(`app.json is not valid: ${problems.join('; ')}`)
  return { ...(o as unknown as AppManifest), signature: null, license: null }
}

/** What a host can give an app. */
export interface HostCapabilities {
  readonly identity: AppIdentity
  /** The issuer of the host's `oidc` sign-in. */
  readonly issuer?: string
  /** Scopes the host's own session holds. */
  readonly scopes: readonly string[]
  /** Scopes the host can still ask the user (or an administrator) for. */
  readonly consentable: readonly string[]
  /** Whether a server is reachable (secret-key connections). */
  readonly server: boolean
  /** The engine version the host carries. */
  readonly engine: string
  /** Block types the host carries. */
  readonly blocks: readonly string[]
  /** The group keys the signed-in person holds, as the host resolved them from the session. Absent: none known. */
  readonly groups?: readonly string[]
}

export type AppStatus = 'opens' | 'needs-consent' | 'separate-sign-in' | 'unsupported-here' | 'needs-newer-hub' | 'no-access'

export interface AppCheck {
  readonly status: AppStatus
  readonly missingBlocks?: string[]
  readonly missingScopes?: string[]
}

const version = (v: string): [number, number] => {
  const m = /(\d+)\.(\d+)/.exec(v)
  return m ? [Number(m[1]), Number(m[2])] : [0, 0]
}
const engineNewer = (app: string, host: string): boolean => {
  const [a1, a2] = version(app)
  const [h1, h2] = version(host)
  return a1 > h1 || (a1 === h1 && a2 > h2)
}

const differentIssuer = (requires: AppRequires, host: HostCapabilities): boolean =>
  requires.identity === 'oidc' && requires.issuer !== undefined && host.issuer !== undefined && requires.issuer !== host.issuer

/** Precedence: no-access (the card is not shown at all), unsupported-here, needs-newer-hub, separate-sign-in, needs-consent, opens. */
export function checkApp(app: AppManifest, host: HostCapabilities): AppCheck {
  const { requires } = app
  if (app.audience && app.audience.length > 0) {
    const held = new Set((host.groups ?? []).map((g) => g.toLowerCase()))
    if (!app.audience.some((g) => held.has(g.toLowerCase()))) return { status: 'no-access' }
  }
  if (requires.server === true && !host.server) return { status: 'unsupported-here' }
  const wanted = requires.scopes ?? []
  const missing = wanted.filter((s) => !host.scopes.includes(s))
  const cannot = requires.identity === host.identity && !differentIssuer(requires, host) ? missing.filter((s) => !host.consentable.includes(s)) : []
  if (cannot.length > 0) return { status: 'unsupported-here', missingScopes: cannot }
  const missingBlocks = app.blocks.filter((b) => !host.blocks.includes(b))
  if (missingBlocks.length > 0 || engineNewer(app.engine, host.engine)) return { status: 'needs-newer-hub', ...(missingBlocks.length > 0 ? { missingBlocks } : {}) }
  if (requires.identity !== 'none' && requires.identity !== host.identity) return { status: 'separate-sign-in' }
  if (differentIssuer(requires, host)) return { status: 'separate-sign-in' }
  if (missing.length > 0) return { status: 'needs-consent', missingScopes: missing }
  return { status: 'opens' }
}

/**
 * The session a child app gets: the parent's identity, a token only for the resources the app declared (the
 * parent is not even asked for another), no door token, no sign-in of its own, sign-out through the parent.
 * A second line of defence: where a token carries more than was asked for, the blocks are the limit.
 */
export function scopedSession(parent: AuthBridge, requires: AppRequires): AuthBridge {
  const allowed = new Set<string>(requires.resources ?? [])
  const fallback = requires.resources?.[0]
  return {
    get session() {
      return parent.session
    },
    get lastError() {
      return parent.lastError
    },
    init: async () => undefined,
    loginWithPkce: () => undefined,
    logout: () => parent.logout(),
    getAccessToken: async (resource?: string) => {
      const wanted = resource ?? fallback
      return wanted !== undefined && allowed.has(wanted) ? parent.getAccessToken(wanted) : undefined
    },
    getDoorToken: async () => undefined,
    subscribe: (l) => parent.subscribe(l),
  }
}
