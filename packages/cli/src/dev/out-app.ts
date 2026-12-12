/**
 * `pwf build --out-app`: the JS-free app folder.
 *
 * From an assembled build this keeps only the app's definitions and media (`pwpack/**`, minus any code), the
 * declared connector engines (`pwpack/engines.json`, data only), and writes `app.json`. Blocks and the renderer
 * are the host's: no `blocks/`, `assets/`, `shims/` and no `.js`, `.mjs` or `.html` file ever reaches the folder.
 */
import { CommandFailure } from '../commands/lib/failure.js'

const dec = new TextDecoder()
const enc = new TextEncoder()
const CODE = /\.(m?js|cjs|html?)$/i
const OIDC_BASICS = new Set(['openid', 'profile', 'email', 'offline_access'])

export interface OutAppInput {
  /** The assembled build (POSIX path → bytes). */
  readonly files: ReadonlyMap<string, Uint8Array>
  /** The engine version the app was built with. */
  readonly engine: string
  /** The app's version (`pwpack.json`). */
  readonly version: string
  /** `app/definitions/auth.json` of the source, when there is one. */
  readonly auth: unknown
  /** `app/launcher.json` of the source: what the card says, `requires.server`, `host` (followTheme, followLanguage) and `audience` (group keys), over what is derived. */
  readonly launcher: unknown
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (files: ReadonlyMap<string, Uint8Array>, path: string): string | undefined => {
  const b = files.get(path)
  return b ? dec.decode(b) : undefined
}
const jsonOf = (files: ReadonlyMap<string, Uint8Array>, path: string): unknown => {
  const t = text(files, path)
  return t === undefined ? undefined : JSON.parse(t)
}

/** Every `type` string, at any depth, that is one of `known`. */
function typesUsed(value: unknown, known: ReadonlySet<string>, out: Set<string>): void {
  if (Array.isArray(value)) for (const v of value) typesUsed(v, known, out)
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    if (typeof o['type'] === 'string' && known.has(o['type'])) out.add(o['type'])
    for (const v of Object.values(o)) typesUsed(v, known, out)
  }
}

function identityOf(auth: Record<string, unknown>, project: Record<string, unknown>): 'oidc' | 'password' | 'none' {
  const identity = rec(project['identity'])
  // No sign-in: nothing requires it, there is no issuer and no method, and every access rule is for the public.
  const rules = Array.isArray(rec(auth['access'])['rules']) ? (rec(auth['access'])['rules'] as unknown[]) : []
  const onlyPublic = rules.every((r) => rec(r)['subject'] === 'public')
  const hasMethods = Array.isArray(auth['methods']) ? (auth['methods'] as unknown[]).length > 0 : Object.keys(rec(auth['methods'])).length > 0
  if (identity['required'] !== true && !hasMethods && Object.keys(rec(auth['issuer'])).length === 0 && onlyPublic) return 'none'
  if (identity['topology'] === 'external') {
    return 'oidc'
  }
  return Object.keys(auth).length > 0 || identity['required'] === true ? 'password' : 'none'
}

/** The files of the app folder (path inside it → bytes). Throws a {@link CommandFailure} for an app that cannot be one. */
export function appFolderFiles(input: OutAppInput): Map<string, Uint8Array> {
  const { files } = input
  const out = new Map<string, Uint8Array>()
  for (const [path, bytes] of files) {
    if (!path.startsWith('pwpack/') || CODE.test(path)) continue
    out.set(path, bytes)
  }
  const project = rec(jsonOf(files, 'pwpack/project.json'))

  // Declared engines are data; an engine that carries a module is code, and has no place in the folder.
  const engines = jsonOf(files, 'engines/manifest.json')
  if (Array.isArray(engines)) {
    const bundled = engines.filter((e) => typeof rec(e)['moduleUrl'] === 'string' && rec(e)['moduleUrl'] !== '')
    if (bundled.length > 0) {
      throw new CommandFailure(
        'OUT_APP_BUNDLED_ENGINE',
        `--out-app keeps no code, but the app ships ${bundled.length} bundled engine${bundled.length === 1 ? '' : 's'} (${bundled.map((e) => String(rec(e)['atomId'])).join(', ')}); declare them as data`
      )
    }
    out.set('pwpack/engines.json', enc.encode(JSON.stringify(engines, null, 2)))
  }

  const manifest = jsonOf(files, 'blocks/manifest.json')
  const known = new Set((Array.isArray(manifest) ? manifest : []).map((b) => String(rec(b)['blockType'])))
  const used = new Set<string>()
  for (const [path, bytes] of out) if (path.endsWith('.json') && !path.includes('/media/')) typesUsed(JSON.parse(dec.decode(bytes)), known, used)

  const auth = rec(input.auth)
  const launcher = rec(input.launcher)
  const scopes = (Array.isArray(rec(auth['issuer'])['scopes']) ? (rec(auth['issuer'])['scopes'] as unknown[]) : [])
    .filter((s): s is string => typeof s === 'string' && !OIDC_BASICS.has(s))
  const identity = identityOf(auth, project)
  const id = String(project['id'] ?? 'app').split('/').pop() as string
  const title = project['title'] as string | undefined
  const locales = Array.isArray(project['locales']) ? (project['locales'] as string[]) : [String(project['locale'] ?? 'en')]
  const issuer = rec(auth['issuer'])['issuer']
  const requires = {
    identity,
    ...(identity === 'oidc' && typeof issuer === 'string' ? { issuer } : {}),
    ...(scopes.length > 0 ? { scopes } : {}),
    server: false,
    ...rec(launcher['requires']),
  }
  const declared = rec(launcher['requires'])['resources']
  if (scopes.length > 0 && !(Array.isArray(declared) && declared.length > 0)) {
    throw new CommandFailure(
      'OUT_APP_NEEDS_RESOURCES',
      'the app asks for scopes, so app/launcher.json must declare requires.resources: the API addresses its token may be handed out for'
    )
  }
  const app = {
    id,
    title: launcher['title'] ?? Object.fromEntries(locales.map((l) => [l, title])),
    ...(launcher['description'] !== undefined ? { description: launcher['description'] } : project['description'] ? { description: Object.fromEntries(locales.map((l) => [l, project['description']])) } : {}),
    ...(launcher['icon'] !== undefined ? { icon: launcher['icon'] } : {}),
    version: input.version,
    engine: input.engine,
    entry: String(project['entrySurfaceId'] ?? 'home'),
    requires,
    blocks: [...used].sort(),
    ...(launcher['order'] !== undefined ? { order: launcher['order'] } : {}),
    ...(launcher['visible'] !== undefined ? { visible: launcher['visible'] } : {}),
    ...(launcher['host'] !== undefined ? { host: launcher['host'] } : {}),
    ...(Array.isArray(launcher['audience']) && launcher['audience'].length > 0 ? { audience: launcher['audience'] } : {}),
    signature: null,
    license: null,
  }
  out.set('app.json', enc.encode(JSON.stringify(app, null, 2)))
  return out
}
