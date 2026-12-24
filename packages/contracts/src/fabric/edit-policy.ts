/**
 * APP FILES IN A LIBRARY — the edit policy.
 *
 * An app's own JSON files (appearance, layout, page receipts, messages) may
 * live in a document library the operator's administrator can edit; the
 * runner then loads them instead of the bundled copy. The package decides
 * WHAT an administrator may change: `app/definitions/edit-policy.json`
 * ({@link EditPolicy}) names the files that may come from the library and, per
 * file, the JSON paths (and the shape of each) that may differ from the bundled
 * file. EVERYTHING ELSE is locked: data sources, queries, connectors, routes,
 * access rules, block types, the tree itself.
 *
 * {@link checkEditedFile} is the one judge, used at load time by the runner and
 * offline by `pwf validate --edited <dir>`: it diffs the edited file against
 * the bundled one and accepts it only when every difference is allowed and
 * every new value fits its rule. A file that is not JSON, breaks a rule or
 * touches a locked path is REFUSED WHOLE: the runner keeps the bundled file and
 * reports why (the library's file history is the audit and the rollback).
 *
 * SECURITY-BEARING FILES ARE NEVER EDITABLE: only the files {@link isEditableAppFile} names can come from a library; a policy that names `auth.json`, `connections.json`, an engine or connector declaration, `definitions/`, `project.json` or `pwpack.json` is refused.
 *
 * Paths: object keys joined by `.`; an array whose items are objects with a
 * string `id` is addressed by `id:<id>` (`blocks.id:news-panel.props.title`),
 * any other array by its whole path. A pattern's `*` matches one segment, a trailing `**` one or more.
 * Block props are also allowed by the manifests: a prop the block's manifest
 * marks `siteEditable` (true, or narrowing keywords such as `{ "maximum": 8 }`)
 * may change in any file whose policy sets `blocks.siteEditable`. A block may be
 * REMOVED only if listed in `blocks.removable`; siblings may be RE-ORDERED only
 * under a container listed in `blocks.reorderable`.
 *
 * Pure and dependency-free: it ships to every visitor.
 *
 * @module @pwfabric/contracts/fabric/edit-policy
 */
import { checkPropValue } from './block-prop.js'
import type { PropShape } from './block-prop.js'

/** What one allowed path (or message) takes. */
export interface EditRule {
  readonly shape?: PropShape
  /** `color` (#hex, rgb(), hsl()), `length` (8px, 1.5rem), `https-url` (https or data:image). */
  readonly format?: 'color' | 'length' | 'https-url'
  /** A CSS font stack whose first family is one the bundled theme declares (`theme.fonts[].family`). */
  readonly font?: boolean
  /** Plain text: no markup, bounded. */
  readonly text?: boolean
}

export interface EditFilePolicy {
  /** Allowed paths: pattern -> rule. */
  readonly paths?: Readonly<Record<string, EditRule>>
  readonly blocks?: {
    readonly siteEditable?: boolean
    /** Block ids that may be removed (hidden). */
    readonly removable?: readonly string[]
    /** Container ids (or `"*"`) whose children may be re-ordered. */
    readonly reorderable?: readonly string[]
  }
}

export interface EditPolicy {
  readonly version: 1
  /** Where the library's copies are read: a URL template (`{file}`; `{key}` placeholders from the connection's config) and the connection that supplies the token. */
  readonly source: { readonly connection?: string; readonly url: string; readonly timeoutMs?: number }
  /** Files (relative to `pwpack/`) the library may replace, each with its rules. */
  readonly files: Readonly<Record<string, EditFilePolicy>>
}

export interface EditManifestProp {
  readonly name: string
  readonly jsonSchema?: PropShape
  readonly siteEditable?: boolean | PropShape
}
export interface EditManifestEntry {
  readonly blockType: string
  readonly definition?: { readonly props?: readonly EditManifestProp[] }
}

/** Paths whose names alone say "never": a policy that allows one is itself refused. */
export const EDIT_LOCKED_SEGMENTS: readonly string[] = [
  'capabilities', 'dataSources', 'query', 'filter', 'connector', 'connection', 'connections', 'entityType', 'entities', 'routes', 'addresses',
  'access', 'rules', 'auth', 'identity', 'scripts', 'actions', 'url', 'endpoint', 'headers', 'token', 'secret', 'type',
  // Where a credential, a code or a visitor is sent (a redirect or an address that receives a token), and who the app is.
  'tokenUrl', 'authorizeUrl', 'jwksUri', 'issuer', 'loginUrl', 'registerUrl', 'logoutUrl', 'sessionUrl', 'startUrl',
  'gatewaySessionUrl', 'gatewayLogoutUrl', 'apiBase', 'resource', 'scopes', 'doorScope', 'host', 'engine', 'clientId', 'redirectUri', 'endSession',
  // A generic sign-in provider: its addresses, its mapping of the profile and of the e-mail, its client.
  'providers', 'userinfoUrl', 'emailLookup', 'authorizeParams', 'clientType', 'clientAuth', 'scopeSeparator', 'pkce', 'trustEmail',
]

/**
 * THE APP FILES A LIBRARY MAY EVER REPLACE — an allowlist, whatever the policy says.
 *
 * Appearance, navigation, the layout and page receipts, and the messages. Every
 * other file of the envelope carries trust and is NEVER editable from a library:
 * `auth.json` (who may sign in, where), `connections.json` (what the app may
 * reach), the engine and connector declarations (`engines*`, `connectors/`),
 * `project.json` and `pwpack.json`, the edit policy itself, and `definitions/`.
 * A policy that names one is itself refused ({@link editPolicyProblems}), and
 * {@link checkEditedFile} refuses an edited copy of one even if a policy slipped past.
 */
export function isEditableAppFile(file: string): boolean {
  if (/(^|\/)(\.\.?)(\/|$)/.test(file) || file.includes('\\')) return false
  return (
    file === 'appearance.json' ||
    file === 'navigation.json' ||
    file === 'layout.receipt.json' ||
    /^surfaces\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.receipt\.json$/.test(file) ||
    /^messages\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(file)
  )
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** Problems of an edit policy (offline, for `pwf validate`). */
export function editPolicyProblems(policy: unknown): string[] {
  const out: string[] = []
  if (!isRecord(policy)) return ['edit-policy.json must be an object']
  if (policy['version'] !== 1) out.push('version must be 1')
  const src = policy['source']
  if (!isRecord(src) || typeof src['url'] !== 'string') out.push('source.url (a template) is required')
  else {
    const u = src['url'] as string
    if (!/^https:\/\//.test(u)) out.push('source.url must be https://')
    if (!u.includes('{file}')) out.push('source.url must contain {file}')
  }
  const files = policy['files']
  if (!isRecord(files)) return [...out, 'files must be an object']
  for (const [file, fp] of Object.entries(files)) {
    if (!/^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(file)) out.push(`files.${file}: not an envelope file name`)
    if (!isEditableAppFile(file)) out.push(`files.${file}: is never editable from a library (only appearance.json, navigation.json, layout.receipt.json, surfaces/**/*.receipt.json and messages/*.json are; auth, connections, engines, connectors, definitions, project and pwpack files carry trust)`)
    if (!isRecord(fp)) { out.push(`files.${file}: must be an object`); continue }
    const paths = fp['paths']
    if (isRecord(paths)) {
      for (const [pat, rule] of Object.entries(paths)) {
        const bad = pat.split('.').find((s) => EDIT_LOCKED_SEGMENTS.includes(s))
        if (bad) out.push(`files.${file}.paths.${pat}: "${bad}" is never editable`)
        if (!isRecord(rule) || (!rule['shape'] && !rule['format'] && !rule['font'] && !rule['text'])) out.push(`files.${file}.paths.${pat}: needs shape, format, font or text`)
      }
    }
  }
  return out
}

// ============================================================
// RULES -> VALUE CHECKS
// ============================================================

const COLOR = /^(#[0-9a-fA-F]{3,4}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|(?:rgb|hsl)a?\(\s*[0-9.%\s,/-]{1,40}\))$/
const LENGTH = /^-?\d{1,4}(\.\d{1,3})?(px|rem|em|%|vh|vw)$/
/** A plain text: no markup, no control characters, bounded. */
export function isPlainText(value: unknown, max = 600): value is string {
  // eslint-disable-next-line no-control-regex
  return typeof value === 'string' && value.length <= max && !/[<>]/.test(value) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
}
function httpsUrlOk(v: string): boolean {
  if (/^data:image\/(svg\+xml|png|jpeg|webp|gif)[;,]/i.test(v)) return v.length <= 60_000
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password } catch { return false }
}
// A plain name may hold spaces, so the space before a comma fits both the name and the separator, and a stack that does
// not match would be tried in every combination. `(?=(name))\N` takes the whole name once and never gives part of it back.
const FONT_STACK = /^(?:"[A-Za-z0-9 _-]{1,40}"|(?=([A-Za-z][A-Za-z0-9 _-]{0,39}))\1)(?:\s*,\s*(?:"[A-Za-z0-9 _-]{1,40}"|(?=([A-Za-z][A-Za-z0-9 _-]{0,39}))\2))*$/

/** Checks `value` against a rule; `undefined` = fine, else the reason. */
export function checkEditValue(rule: EditRule, value: unknown, fonts: readonly string[]): string | undefined {
  if (rule.font) {
    if (typeof value !== 'string' || !FONT_STACK.test(value)) return 'not a font stack'
    const first = value.split(',')[0]!.trim().replace(/^"|"$/g, '')
    return fonts.includes(first) ? undefined : `font "${first}" is not one the package declares (${fonts.join(', ') || 'none'})`
  }
  if (rule.text) return isPlainText(value) ? undefined : 'text must be a plain string without markup (max 600)'
  const shape = rule.shape ?? { type: 'string' }
  const format = rule.format
  if (typeof value === 'string') {
    if (!isPlainText(value, shape.maxLength ?? 2000)) return 'text must be plain (no markup, bounded length)'
    if (format === 'color' && !COLOR.test(value)) return 'not a colour (#rgb, #rrggbb, rgb(), hsl())'
    if (format === 'length' && !LENGTH.test(value)) return 'not a length (e.g. 8px, 1.5rem)'
    if (format === 'https-url' && !httpsUrlOk(value)) return 'not an https URL or a data:image URI'
  } else if (format) return `expected a ${format} string`
  const issues = checkPropValue(value, shape, 'value')
  return issues.length ? (issues[0]!.message ?? issues[0]!.code) : undefined
}

function narrow(base: PropShape | undefined, extra: PropShape | boolean | undefined): PropShape {
  const b = (base ?? {}) as Record<string, unknown>
  if (!isRecord(extra)) return b as PropShape
  const out: Record<string, unknown> = { ...b }
  for (const [k, v] of Object.entries(extra)) {
    if ((k === 'maximum' || k === 'maxLength' || k === 'maxItems') && typeof v === 'number' && typeof b[k] === 'number') out[k] = Math.min(v, b[k] as number)
    else if ((k === 'minimum' || k === 'minLength' || k === 'minItems') && typeof v === 'number' && typeof b[k] === 'number') out[k] = Math.max(v, b[k] as number)
    else if (k === 'enum' && Array.isArray(v) && Array.isArray(b[k])) out[k] = (v as unknown[]).filter((x) => (b[k] as unknown[]).includes(x))
    else out[k] = v
  }
  return out as PropShape
}

/** The shape a site may use for a prop of a block of `entry`; `undefined`: not marked `siteEditable`. */
export function siteEditableShape(entry: EditManifestEntry | undefined, prop: string): PropShape | undefined {
  const p = entry?.definition?.props?.find((x) => x.name === prop)
  return p && p.siteEditable ? narrow(p.jsonSchema, p.siteEditable) : undefined
}

// ============================================================
// THE DIFF
// ============================================================

export interface EditChange {
  readonly kind: 'value' | 'prop' | 'remove' | 'add' | 'reorder'
  readonly path: string
  readonly value?: unknown
  readonly blockType?: string
  readonly prop?: string
  readonly blockId?: string
  /** True when the change is in a block tree array (`blocks`/`children` of typed blocks): only then may policy allow remove/reorder. */
  readonly blockTree?: boolean
  readonly container?: string
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => deepEqual(x, (b as unknown[])[i]))
  const ka = Object.keys(a as object), kb = Object.keys(b as object)
  return ka.length === kb.length && ka.every((k) => has(b as object, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
const byIdArray = (a: unknown): a is Record<string, unknown>[] => Array.isArray(a) && a.length > 0 && a.every((x) => isRecord(x) && typeof x['id'] === 'string')
const uniqueIds = (a: Record<string, unknown>[]): boolean => new Set(a.map((x) => x['id'])).size === a.length

/** Every difference between a bundled JSON and an edited one. */
export function diffJson(bundled: unknown, edited: unknown, path = '', ctx: { blockType?: string; blockId?: string; container?: string } = {}, out: EditChange[] = []): EditChange[] {
  if (deepEqual(bundled, edited)) return out
  const join = (k: string): string => (path ? `${path}.${k}` : k)
  if (isRecord(bundled) && isRecord(edited)) {
    const typed = typeof bundled['type'] === 'string' && typeof bundled['id'] === 'string'
    const here: { blockType?: string; blockId?: string; container?: string } = typed ? { ...ctx, blockType: bundled['type'] as string, blockId: bundled['id'] as string } : ctx
    for (const k of new Set([...Object.keys(bundled), ...Object.keys(edited)])) {
      if (k === '__proto__') { out.push({ kind: 'add', path: join(k) }); continue }
      if (!has(bundled, k)) { out.push({ kind: 'add', path: join(k), value: edited[k] }); continue }
      if (!has(edited, k)) { out.push({ kind: 'remove', path: join(k) }); continue }
      if (k === 'props' && typed && isRecord(bundled[k]) && isRecord(edited[k])) {
        const bp = bundled[k] as Record<string, unknown>, ep = edited[k] as Record<string, unknown>
        for (const name of new Set([...Object.keys(bp), ...Object.keys(ep)])) {
          if (!has(bp, name) || !has(ep, name)) out.push({ kind: has(bp, name) ? 'remove' : 'add', path: `${join(k)}.${name}`, value: ep[name] })
          else if (!deepEqual(bp[name], ep[name])) out.push({ kind: 'prop', path: `${join(k)}.${name}`, value: ep[name], blockType: here.blockType as string, prop: name, blockId: here.blockId as string })
        }
        continue
      }
      diffJson(bundled[k], edited[k], join(k), k === 'children' && typed ? { ...here, container: bundled['id'] as string } : here, out)
    }
    return out
  }
  if (byIdArray(bundled) && byIdArray(edited) && uniqueIds(bundled) && uniqueIds(edited)) {
    const bids = bundled.map((x) => x['id'] as string), eids = edited.map((x) => x['id'] as string)
    // Only a BLOCK TREE array (key `blocks` or `children`, every item a typed block, no locked segment on the way)
    // may have items removed or re-ordered by policy; any other id-array (data sources, rules, routes…) stays locked.
    const segs = path.split('.'), key = segs[segs.length - 1] ?? ''
    const blockTree = (key === 'blocks' || key === 'children') && [...bundled, ...edited].every((x) => typeof x['type'] === 'string') && !segs.some((sg) => EDIT_LOCKED_SEGMENTS.includes(sg))
    // Looked up by id: the edited list comes from the library and may be long.
    const bundledById = new Map(bundled.map((x) => [x['id'] as string, x])), editedById = new Map(edited.map((x) => [x['id'] as string, x]))
    for (const id of bids) if (!editedById.has(id)) out.push({ kind: 'remove', path: `${path}.id:${id}`, blockId: id, blockTree })
    for (const id of eids) if (!bundledById.has(id)) out.push({ kind: 'add', path: `${path}.id:${id}`, value: editedById.get(id) })
    const common = bids.filter((id) => editedById.has(id))
    if (!deepEqual(common, eids.filter((id) => bundledById.has(id)))) out.push({ kind: 'reorder', path, blockTree, ...(ctx.container !== undefined ? { container: ctx.container } : { container: '' }) })
    for (const id of common) diffJson(bundledById.get(id), editedById.get(id), `${path}.id:${id}`, ctx, out)
    return out
  }
  out.push({ kind: 'value', path, value: edited })
  return out
}

function matches(pattern: string, path: string): boolean {
  const p = pattern.split('.'), s = path.split('.')
  // A trailing `**` takes one or more segments (a message key such as `l.greeting` has a dot of its own).
  if (p[p.length - 1] === '**') return s.length >= p.length && p.slice(0, -1).every((seg, i) => seg === '*' || seg === s[i])
  if (p.length !== s.length) return false
  return p.every((seg, i) => seg === '*' || seg === s[i])
}

const MAX_EDIT_DEPTH = 8
const MAX_EDIT_NODES = 2000

/**
 * The reason an edited value may not be taken, or `undefined`. A string anywhere in it (at any
 * depth of arrays and objects) may not hold a binding expression (`{{`); inside a container
 * every string must also be plain text (no markup, no control characters); a key may not be a
 * locked segment, `__proto__`, `constructor` or `prototype`. Depth and size are capped.
 */
export function editedValueProblem(value: unknown): string | undefined {
  let nodes = 0
  const walk = (v: unknown, depth: number, nested: boolean): string | undefined => {
    if (++nodes > MAX_EDIT_NODES) return 'the value is too large'
    if (typeof v === 'string') {
      if (v.includes('{{')) return 'binding expressions are not allowed in edited values'
      if (nested && !isPlainText(v, 20_000)) return 'text must be plain (no markup)'
      return undefined
    }
    if (v === null || typeof v !== 'object') return undefined
    if (depth >= MAX_EDIT_DEPTH) return 'the value is nested too deeply'
    if (Array.isArray(v)) {
      for (const e of v) { const why = walk(e, depth + 1, true); if (why) return why }
      return undefined
    }
    for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype' || EDIT_LOCKED_SEGMENTS.includes(k)) return `locked (${k}) inside the value`
      const why = walk(e, depth + 1, true)
      if (why) return why
    }
    return undefined
  }
  return walk(value, 0, false)
}

export interface EditVerdict { readonly ok: boolean; readonly reasons: readonly string[] }

/**
 * Judges an edited file: parsed JSON in, verdict out. Refused whole on the
 * first rule broken (every reason is listed).
 */
export function checkEditedFile(input: {
  file: string
  bundled: unknown
  edited: unknown
  policy: EditPolicy
  manifest: readonly EditManifestEntry[]
  /** Families the bundled theme declares. */
  fonts: readonly string[]
}): EditVerdict {
  const { file, bundled, edited, policy, manifest, fonts } = input
  if (!isEditableAppFile(file)) return { ok: false, reasons: [`${file}: this file is never editable from a library`] }
  const fp = has(policy.files, file) ? policy.files[file] : undefined
  if (!fp) return { ok: false, reasons: [`${file}: the package does not let this file come from the library`] }
  if (edited === undefined || edited === null || typeof edited !== 'object') return { ok: false, reasons: [`${file}: not a JSON object`] }
  const reasons: string[] = []
  const byType = new Map(manifest.map((m) => [m.blockType, m]))
  for (const c of diffJson(bundled, edited)) {
    const at = `${file}: ${c.path || '(root)'}`
    // Locked segments are enforced on the CONCRETE path too (a wildcard policy pattern can never open them).
    const lockedSeg = c.path.split('.').map((sg) => sg.replace(/^id:/, '')).find((sg) => EDIT_LOCKED_SEGMENTS.includes(sg))
    if (lockedSeg && !(c.kind === 'prop' && c.path.split('.').slice(0, -1).every((sg) => !EDIT_LOCKED_SEGMENTS.includes(sg.replace(/^id:/, ''))) && !EDIT_LOCKED_SEGMENTS.includes(c.prop ?? ''))) { reasons.push(`${at}: locked (${lockedSeg})`); continue }
    // A site-edited string may never carry a binding expression ({{...}}): it would read data the page did not bind.
    // The same goes for every string INSIDE an array or object value, at any depth.
    const inner = editedValueProblem(c.value)
    if (inner) { reasons.push(`${at}: ${inner}`); continue }
    if (c.kind === 'prop') {
      const shape = fp.blocks?.siteEditable ? siteEditableShape(byType.get(c.blockType ?? ''), c.prop ?? '') : undefined
      if (shape) {
        if (typeof c.value === 'string' && !isPlainText(c.value, 2000)) reasons.push(`${at}: text must be plain (no markup)`)
        else {
          const issues = checkPropValue(c.value, shape, c.prop ?? 'value')
          if (issues.length) reasons.push(`${at}: ${issues[0]!.message ?? issues[0]!.code}`)
        }
        continue
      }
    }
    if (c.kind === 'remove' && c.blockTree && c.blockId && fp.blocks?.removable?.includes(c.blockId)) continue
    if (c.kind === 'reorder' && c.blockTree && fp.blocks?.reorderable && (fp.blocks.reorderable.includes('*') || fp.blocks.reorderable.includes(c.container ?? ''))) continue
    if (c.kind === 'value' || c.kind === 'prop') {
      const rulePat = Object.keys(fp.paths ?? {}).find((p) => matches(p, c.path))
      if (rulePat) {
        const why = checkEditValue((fp.paths as Record<string, EditRule>)[rulePat]!, c.value, fonts)
        if (why) reasons.push(`${at}: ${why}`)
        continue
      }
    }
    reasons.push(`${at}: locked (${c.kind === 'add' ? 'adding' : c.kind === 'remove' ? 'removing' : c.kind === 'reorder' ? 're-ordering' : 'changing'} this is not allowed by the package's edit policy)`)
  }
  return { ok: reasons.length === 0, reasons }
}
