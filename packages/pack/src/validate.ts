/**
 * Validation of a pack folder held in memory. Reports, never throws, for
 * content problems.
 *
 * @module @pwfabric/pack/validate
 */
import { finishesWithin, firstProblems, listOver } from './bounded.js'
import { blankComments, containerQueryOnSelf } from './container-query.js'
import {
  isRuntimeCompatible,
  RUNTIME_CONTRACT,
  addressTable,
  checkPropValue,
  FONT_FALLBACKS,
  insecureTokenUrlReason,
  layoutSlotProblems,
  localePrefix,
  localesOf,
  localesProblems,
  missingCatalogueIds,
  propShapeProblems,
  receiptPathOf,
  type AtomRef,
  type PropShape,
  type PwpackIdentity,
} from '@pwfabric/contracts'
import { classifyPackPath } from '@pwfabric/contracts/pack'
import { isIdentityField } from '@pwfabric/contracts/record-write'
import { safeParseBlockOrigins, safeParsePwpackIdentity } from '@pwfabric/contracts/schemas'
import type { PackFolder, PackIssue } from './types.js'
import { findCaseConflicts, findPathConflict, pathTooLongReason, sortedPaths, unsafePathReason } from './paths.js'
import { PACK_DOC_FILES } from './content.js'
import { atomOccurrences, deriveAtoms, IDENTITY_FILE, stripBom } from './manifest.js'
import { sha256Hex } from './hash.js'
import { markupScriptReason } from './markup.js'
import { svgUnsafeReason } from './svg.js'
import { blockPropDescriptors } from './block-props.js'
import { MEDIA_PROVENANCE_FILE as MEDIA_PROVENANCE, mediaDeclarations, readMediaProvenance } from './media.js'

/** The pwpack format this reader understands: 1.3 and every later 1.x. */
export const SUPPORTED_FORMAT_MAJOR = 1
/** The oldest 1.x minor this reader accepts. */
export const SUPPORTED_FORMAT_MINOR = 3

/**
 * Atom families as directory names: under `atoms/` in the canonical folder,
 * with root-level families rejected. `lib` holds shared code and
 * `test` the pack's own tests; neither is an atom, both are expected.
 */
export const ATOM_FAMILIES: ReadonlySet<string> = new Set([
  'blocks',
  'capabilities',
  'connectors',
  'providers',
  'appearance',
  'patterns',
  'icons',
  'surfaces',
  'auth',
  'lib',
  'test',
])

/** The pack root folder `name` is one edit (or a case) away from, if any. */
function nearPackRoot(name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const root of ['app', 'atoms', 'media', 'public']) {
    if (lower === root || editDistanceAtMostOne(lower, root)) return root
  }
  return undefined
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (a.length < b.length) j++
    else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/** Family directories that may sit at the root of either layout. */
const NEUTRAL_ROOT_DIRS: ReadonlySet<string> = new Set(['test'])

/**
 * Authoring entries an app or pack folder keeps beside its content, said
 * nothing about (pwpack-format §1.2). An allowlist: anything else outside the
 * pack content is still noted. None of them is pack content (content.ts), so
 * pwf pack and pwf build leave them out and the content hash never sees them;
 * being quiet changes nothing that ships.
 */
const AUTHORING_ROOT_DIRS: ReadonlySet<string> = new Set(['node_modules', 'scripts', 'server', 'test', 'tests'])
const AUTHORING_ROOT_FILES: ReadonlySet<string> = new Set(['package.json', 'tsconfig.json'])
/** Root Markdown notes (a prompt, a changelog) and Node tooling scripts. */
const AUTHORING_ROOT_FILE = /^[^/]+\.(?:md|mjs|cjs)$/

function isAuthoringEntry(path: string): boolean {
  const slash = path.indexOf('/')
  if (slash === -1) return AUTHORING_ROOT_FILES.has(path) || AUTHORING_ROOT_FILE.test(path)
  return AUTHORING_ROOT_DIRS.has(path.slice(0, slash))
}

/** Which layout the folder's paths use. */
export type PackLayout =
  /** `atoms/`, `app/` (and `pwpack.json`, `media/`) only. */
  | 'canonical'
  /** Atom families at the root, the pre-`atoms/` layout. */
  | 'rootless'
  /** Both at once. */
  | 'mixed'
  /** Neither: no atom or app path at all. */
  | 'empty'

export interface PackValidation {
  /** No issue has severity `error`. */
  readonly ok: boolean
  readonly issues: readonly PackIssue[]
  /** The parsed `pwpack.json`, when it is present and valid. */
  readonly identity: PwpackIdentity | null
  readonly layout: PackLayout
  /** The derived atoms (see `deriveAtoms`). */
  readonly atoms: readonly AtomRef[]
}

/** The largest `pwpack.json`: room for thousands of pages, where a large app's is a few kilobytes. */
const IDENTITY_MAX_BYTES = 256 * 1024
/** The most findings kept of one code about one file. */
const MAX_SAME_ISSUES = 1000
/** The most origins a block may declare for one directive. */
const MAX_ORIGINS = 1000

const APP_SURFACES = 'app/surfaces/'
/** The app's layout, the receipt every page is drawn in (receipt §4). */
export const LAYOUT_FILE = 'app/layout.receipt.json'
/** The members a layout does not carry: a page's own (receipt §4). */
const LAYOUT_FORBIDDEN = ['title', 'titleTemplate', 'description', 'appearance', 'layout', 'path', 'noindex'] as const
/** Wiring members a pattern atom keeps at its top level, and the capability a receipt carries each in (pattern-format §4 step 7). */
const RECEIPT_WIRING: readonly (readonly [string, string])[] = [
  ['dataSources', 'platform/persistence'],
  ['initialState', 'platform/persistence'],
  ['sessionState', 'platform/persistence'],
  ['behaviors', 'platform/persistence'],
  ['formBindings', 'platform/entities'],
]
/** A behavior's event, as the surface schema has it: `<namespace>:<name>`. */
const BEHAVIOR_EVENT = /^[^.:\s]+:[^\s]+$/
/** The app's appearance, whose theme names its fonts. */
const APPEARANCE_FILE = 'app/definitions/appearance.json'
/** The generic families a font stack may name without files (appearance §3.3). */
const GENERIC_FAMILIES: ReadonlySet<string> = new Set(FONT_FALLBACKS)
/** A font file: at most 500 KB (appearance §3.3). */
const FONT_FILE_MAX = 512_000

/** Why a font file cannot be served, or undefined: missing, not WOFF2 (by name or bytes), larger than 500 KB. */
function fontFileProblem(src: string, bytes: Uint8Array | undefined): string | undefined {
  if (!bytes) return 'the pack does not have'
  if (!src.endsWith('.woff2')) return 'is not a .woff2 file'
  if (bytes.byteLength < 4 || bytes[0] !== 0x77 || bytes[1] !== 0x4f || bytes[2] !== 0x46 || bytes[3] !== 0x32) return 'is not WOFF2 (its bytes do not start with wOF2)'
  if (bytes.byteLength > FONT_FILE_MAX) return `is ${bytes.byteLength} bytes, more than the 500 KB a font file may be`
  return undefined
}

/** The first family of a font stack, unquoted; undefined for none. */
function firstFamily(stack: unknown): string | undefined {
  if (typeof stack !== 'string') return undefined
  const first = stack.split(',')[0]?.trim().replace(/^["']|["']$/g, '').trim()
  return first ? first : undefined
}

/**
 * The app's own theme atom (`atoms/appearance/<name>/manifest.json`) that a
 * `use` names, matched as the build matches it: as given, as `theme-<name>`,
 * then with an `appearance-`/`theme-` prefix removed, by folder name or by
 * the manifest's own id; the first folder in order wins.
 */
function ownThemeAtom(files: ReadonlyMap<string, Uint8Array>, use: string): { path: string; theme?: unknown; darkTheme?: unknown } | undefined {
  const atoms: { name: string; id?: string; path: string; doc: Record<string, unknown> }[] = []
  for (const path of [...files.keys()].sort()) {
    const m = /^atoms\/appearance\/([^/]+)\/manifest\.json$/.exec(path)
    const parsed = m ? parseJson(files.get(path) as Uint8Array) : undefined
    if (!m || !parsed?.ok || !isRecord(parsed.value) || !isRecord(parsed.value['theme'])) continue
    atoms.push({ name: m[1] as string, ...(typeof parsed.value['id'] === 'string' ? { id: parsed.value['id'] } : {}), path, doc: parsed.value })
  }
  const bare = use.trim().replace(/^(appearance|theme)-/, '')
  for (const wanted of [use.trim(), `theme-${bare}`, bare]) {
    const hit = atoms.find((a) => a.name === wanted || a.id === wanted)
    if (hit) return { path: hit.path, theme: hit.doc['theme'], ...(hit.doc['darkTheme'] !== undefined ? { darkTheme: hit.doc['darkTheme'] } : {}) }
  }
  return undefined
}

/** The catalogues of an app in several languages (envelope §2.3). */
const APP_MESSAGES = 'app/messages/'
/** A page key: a name, or names joined by `/` for a page in a folder of `app/surfaces/`. */
const PAGE_PATH = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/
const PLAN_FILE = 'app/plan.json'
const PUBLIC_DIR = 'public/'

/** Files the build writes at the root of the served app (pwpack-format §1.4). */
export const PUBLIC_RESERVED_FILES: ReadonlySet<string> = new Set([
  'index.html',
  '404.html',
  '_headers',
  '_redirects',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  'llms-full.txt',
])
/** Folders of the served app the build owns (pwapp-format §1). */
export const PUBLIC_RESERVED_DIRS: readonly string[] = ['assets', 'shims', 'blocks', 'engines', 'pwpack']

/**
 * Why a public file at `rel` (its path in the served app) is on a path the
 * build writes, or `undefined`: a fixed file, a runtime folder, or a page's
 * own document (`<key>/index.html`, under either routing).
 */
export function publicReservedReason(rel: string, pageKeys: readonly string[], localePrefixes: readonly string[] = []): string | undefined {
  if (PUBLIC_RESERVED_FILES.has(rel)) return 'the build writes itself'
  const top = rel.split('/')[0] as string
  if (PUBLIC_RESERVED_DIRS.includes(top)) return `is in ${top}/, a folder of the build's own`
  // A locale's prefix names that locale's site (envelope §2.3).
  if (rel.includes('/') && localePrefixes.includes(`${top.toLowerCase()}/`)) return `is in ${top}/, the address prefix of a locale`
  if (rel.endsWith('/index.html') && pageKeys.includes(rel.slice(0, -'/index.html'.length))) {
    return `is the document of page "${rel.slice(0, -'/index.html'.length)}"`
  }
  return undefined
}

const SCRIPT_FILE = /\.(?:js|mjs|cjs|wasm)$/
const MARKUP_FILE = /\.(?:html|htm|xhtml|svg|xml)$/

/**
 * Why a public file is script, or `undefined`: a script or WebAssembly file,
 * or markup that holds script or cannot be read for it (see ./markup.ts).
 */
export function publicScriptReason(rel: string, bytes: Uint8Array): string | undefined {
  const name = rel.toLowerCase()
  if (SCRIPT_FILE.test(name)) return 'is a script file'
  if (!MARKUP_FILE.test(name)) return undefined
  // An SVG is screened by a parse and an allowlist (./svg.ts), the one screen
  // pwf media add, validation and installing a pack share.
  if (name.endsWith('.svg')) return svgUnsafeReason(bytes)
  return markupScriptReason(bytes)
}
const RECEIPT_SUFFIX = '.receipt.json'
const APP_CONTENT = 'app/content/'
const ENTITIES_FILE = 'app/definitions/entities.json'
const AUTH_FILE = 'app/definitions/auth.json'
const CONNECTIONS_FILE = 'app/definitions/connections.json'
/** The fields the `match` of the rules on each model (its normalised name) names: they hold the caller's id or e-mail. */
function matchedFieldsOf(rules: unknown[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const r of rules) {
    if (!isRecord(r) || typeof r['model'] !== 'string' || !isRecord(r['match']) || typeof r['match']['field'] !== 'string') continue
    const model = normName(r['model'])
    const fields = out.get(model) ?? new Set<string>()
    out.set(model, fields.add(r['match']['field']))
  }
  return out
}

const ACCESS_VERBS = new Set(['create', 'list', 'view', 'update', 'delete', 'count', 'aggregate', 'read', 'write'])
const normName = (s: string): string => s.toLowerCase().replace(/[\s_-]/g, '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Markdown file at depth `depth` (segments), e.g. `atoms/README.md` at 2. */
function isDocFile(parts: readonly string[], depth: number): boolean {
  return parts.length === depth && (parts[depth - 1] as string).toLowerCase().endsWith('.md')
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function parseJson(bytes: Uint8Array): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(stripBom(new TextDecoder().decode(bytes))) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** A source file the compiler bundles: TypeScript or JavaScript. */
const SOURCE_FILE = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/
/** A pack's own tests: they never ship, and may use what they like. */
const TEST_FILE = /(?:^|\/)(?:__tests__|__fixtures__|test|tests)\/|\.(?:test|spec)\.[^/]+$/

/** How long the check of all the props a pack's blocks declare may take; a large pack needs a few milliseconds. */
const PROP_CHECK_MS = 2000

/** What a block author does about a zod import (shared wording with the compiler's ZOD_IMPORT). */
export const ZOD_REMEDY =
  "A block's props are declared in its manifest (definition.props: type, default, enum, bounds, shape) and the runtime applies them, so no visitor page carries zod. Run `pwf migrate blocks <folder>` to move the schema into the manifest, then delete the import."

/**
 * The 1-based line of the first value import of zod (`import … from 'zod'`,
 * `import 'zod'`, `export … from 'zod'`, `import('zod')`, a `zod/…` subpath),
 * or `undefined`. A type-only import (`import type`) is erased and allowed.
 * Comments are not read.
 */
export function zodImportLine(source: string): number | undefined {
  const masked = blankComments(source).replace(/\/\/[^\n]*/g, '')
  // From each quoted `zod` back to its keyword, never past a quote or a `;`:
  // no part of the text is read twice, however many keywords it holds.
  for (const m of masked.matchAll(/['"]zod(?:\/[^'"]*)?['"]/g)) {
    let from = m.index
    while (from > 0 && !'\'"`;'.includes(masked[from - 1] as string)) from--
    const before = masked.slice(from, m.index)
    const called = /\bimport\s*\(\s*$/.exec(before)
    let keyword = called
    if (!called) for (const k of before.matchAll(/\b(?:import|export)\s+/g)) keyword = k
    if (!keyword) continue
    if (called ? !/^\s*\)/.test(masked.slice(m.index + m[0].length)) : !isValueImport(before.slice(keyword.index + keyword[0].length))) continue
    return masked.slice(0, from + keyword.index).split('\n').length
  }
  return undefined
}

/** Whether what stands between `import`/`export` and the module's name imports a value: `{ z } from `, or nothing; not `type { Z } from `. */
function isValueImport(clause: string): boolean {
  if (clause === '') return true
  const names = clause.trimEnd()
  if (names === clause || !/\sfrom$/.test(names)) return false
  // `import type from 'zod'` imports a default named "type".
  return !/^type\s+(?!from$)\S/.test(names)
}

/**
 * Validate a pack folder.
 *
 * Errors (the pack is not valid): an unsafe path; a path that is a file and
 * also another path's directory; `pwpack.json` missing,
 * not JSON, or not matching the contract schema; `app.entry` or an
 * `app.surfaceOrder` key without its `app/surfaces/<key>.receipt.json`; two
 * different atom directories yielding the same `kind:id`; a JSON file under
 * `app/` or `media/provenance.json` that does not parse; an invalid
 * `media/provenance.json` or one naming a file the pack does not carry;
 * a file under `app/assets/` (`LEGACY_ASSETS_FOLDER`); a media declaration
 * that breaks its schema, names a `file` missing from `media/`, or whose file
 * has no provenance entry (see `mediaDeclarations`); an `app/content/<typeId>.json`
 * for an undeclared entity, not shaped
 * `{ data: [...] }`, or with a record whose `id` is missing, not a UUID or
 * repeated; a block manifest whose `definition.origins` is not a map of
 * known directives to exact origins (`BLOCK_ORIGIN_INVALID`); a source file
 * that imports zod (`BLOCK_IMPORTS_ZOD`: a block's props are declared in its
 * manifest, and no visitor page carries zod — 3.0).
 *
 * Warnings: a block manifest prop whose shape (`jsonSchema`) uses what the
 * runtime does not read, or whose default does not fit it
 * (`BLOCK_PROP_DECLARATION`); two paths that collide on a case-insensitive file system;
 * unknown top-level entries; unknown families under `atoms/`; the
 * rootless or mixed layout; `pwpack.json` declaring a newer format; an app
 * entry not in its surface order or a key listed twice; files under
 * `app/surfaces/` that are not receipts; a receipt whose key is not in
 * `app.surfaceOrder` (the app never serves it); an `access.rules` entry naming
 * an undeclared entity, an unknown subject or a word that is not a verb
 * (`APP_ACCESS_RULE`); content for a collection only `own` readers reach
 * (`APP_CONTENT_UNREADABLE`); media files without provenance, or
 * whose hash disagrees with it (not reported when the provenance record is
 * itself invalid); other JSON files that do not parse; a file under
 * `app/media/` that is not a `<key>.json` declaration.
 *
 * Info: a legacy `package.json` at the root; a Markdown file directly in
 * `atoms/` or in an atom-family directory (documentation, not an atom).
 */
export function validatePack(pack: PackFolder): PackValidation {
  const issues: PackIssue[] = []
  // One list in one file can break a rule once per item: its findings are kept up to a limit, and counted.
  const counts = new Map<string, { severity: PackIssue['severity']; code: string; path?: string; n: number }>()
  const add = (severity: PackIssue['severity'], code: string, message: string, path?: string): void => {
    const key = `${severity} ${code} ${path ?? ''}`
    const count = counts.get(key) ?? { severity, code, ...(path === undefined ? {} : { path }), n: 0 }
    counts.set(key, count)
    if (++count.n > MAX_SAME_ISSUES) return
    issues.push(path === undefined ? { severity, code, message } : { severity, code, message, path })
  }
  const paths = sortedPaths(pack.files.keys())
  /**
   * A receipt's wiring lives in its capabilities (receipt §1; pattern-format §4
   * step 7). The same members at the receipt's top level, where a pattern atom
   * keeps them, are catalogue metadata a runner ignores (receipt §1): the page
   * validates clean while its sources are never read. Report them.
   */
  const misplacedWiring = (path: string): void => {
    const bytes = pack.files.get(path)
    const doc = bytes ? parseJson(bytes) : undefined
    if (!doc?.ok || !isRecord(doc.value)) return
    const receipt = doc.value
    for (const [member, capability] of RECEIPT_WIRING) {
      if (receipt[member] === undefined) continue
      add(
        'warning',
        'RECEIPT_WIRING_MISPLACED',
        `${path} has "${member}" at its top level, where nothing reads it: a page's ${member} go in its capabilities, { "capability": "${capability}", "config": { "${member}": … } } (receipt §1)`,
        path
      )
    }
    // A behavior listens to a block event by its `<namespace>:<name>` (5.0); the
    // dotted 4.x name (`block.click`) never fires, so the behavior would be dead.
    const capabilities = Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : []
    for (const binding of capabilities) {
      if (!isRecord(binding) || !isRecord(binding['config'])) continue
      const behaviors = binding['config']['behaviors']
      if (!Array.isArray(behaviors)) continue
      behaviors.forEach((behavior, i) => {
        const event = isRecord(behavior) ? behavior['event'] : undefined
        if (typeof event === 'string' && !BEHAVIOR_EVENT.test(event)) {
          add('error', 'BEHAVIOR_EVENT_INVALID', `${path} behaviors[${i}].event "${event}" is not a block event: write <namespace>:<name>, such as "block:click" (the dotted 4.x form never fires)`, path)
        }
      })
    }
  }

  // ---- collisions ----
  // A path over the limits is refused below; these read every directory of every path.
  const measured = paths.filter((p) => pathTooLongReason(p) === null)
  const conflict = findPathConflict(measured)
  if (conflict) {
    add('error', 'PATH_CONFLICT', `${conflict.file} is a file and also the directory of ${conflict.inside}`, conflict.file)
  }
  for (const group of findCaseConflicts(measured)) {
    add(
      'warning',
      'CASE_CONFLICT',
      `${group.join(', ')} differ only in case or Unicode normalisation; extracting them on a case-insensitive file system keeps one`,
      group[0]
    )
  }

  // ---- paths, top level and layout ----
  const unknownTop = new Set<string>()
  const unknownFamily = new Set<string>()
  let canonical = false
  let rootless = false
  for (const path of paths) {
    const reason = unsafePathReason(path)
    if (reason) {
      add('error', 'UNSAFE_PATH', `${path}: ${reason}`, path)
      continue
    }
    const parts = path.split('/')
    const top = parts[0] as string
    const cls = classifyPackPath(path)
    if (cls?.kind === 'identity') continue
    if (cls?.kind === 'app') {
      canonical = true
      continue
    }
    if (PACK_DOC_FILES.has(path)) continue
    if (top === 'media' && parts.length > 1) continue
    // Files a build copies, as they are, to the root of the served app.
    if (top === 'public' && parts.length > 1) continue
    if (top === 'atoms' && parts.length > 1) {
      canonical = true
      const family = parts[1] as string
      if (isDocFile(parts, 2) || (parts.length === 3 && ATOM_FAMILIES.has(family) && isDocFile(parts, 3))) {
        add('info', 'DOC_FILE', `${path} is documentation, not an atom`, path)
        continue
      }
      if (parts.length === 2 || !ATOM_FAMILIES.has(family)) unknownFamily.add(family)
      continue
    }
    if (parts.length > 1 && ATOM_FAMILIES.has(top)) {
      if (isDocFile(parts, 2)) add('info', 'DOC_FILE', `${path} is documentation, not an atom`, path)
      if (!NEUTRAL_ROOT_DIRS.has(top)) rootless = true
      continue
    }
    if (isAuthoringEntry(path)) continue
    unknownTop.add(parts.length > 1 ? `${top}/` : top)
  }
  // A folder's own tooling (config/, vendor/, …) is not pack content: pwf pack
  // and the content hash leave it out (content.ts). Said as a note, except for
  // the authoring entries above, which are expected there. A name one letter from a pack folder (`atom/`, `Media/`) is most
  // likely that folder mistyped, whose content would be left out: a warning.
  for (const name of unknownTop) {
    const near = nearPackRoot(name.replace(/\/$/, ''))
    if (near) add('warning', 'UNKNOWN_TOP_LEVEL', `${name} is not part of the pwpack folder and is left out of the pack; did you mean ${near}/?`, name)
    else add('info', 'UNKNOWN_TOP_LEVEL', `${name} is not pack content (pwpack.json, app/, atoms/, media/, public/): pwf pack leaves it out`, name)
  }
  for (const family of unknownFamily) {
    add('warning', 'UNKNOWN_ATOM_FAMILY', `atoms/${family} is not a known atom family`, `atoms/${family}`)
  }
  const layout: PackLayout = canonical && rootless ? 'mixed' : canonical ? 'canonical' : rootless ? 'rootless' : 'empty'
  if (layout === 'mixed') {
    add('error', 'LAYOUT_MIXED', 'the folder mixes atoms/ with atom families at the root')
  } else if (layout === 'rootless') {
    add('error', 'LAYOUT_ROOTLESS', 'atom families sit at the root; the canonical folder keeps them under atoms/')
  }

  // ---- identity ----
  let identity: PwpackIdentity | null = null
  const identityBytes = pack.files.get(IDENTITY_FILE)
  if (!identityBytes) {
    add('error', 'IDENTITY_MISSING', 'the folder has no pwpack.json', IDENTITY_FILE)
  } else if (identityBytes.byteLength > IDENTITY_MAX_BYTES) {
    add('error', 'IDENTITY_INVALID', `pwpack.json is ${identityBytes.byteLength} bytes, over the ${IDENTITY_MAX_BYTES} it may be`, IDENTITY_FILE)
  } else {
    const parsed = parseJson(identityBytes)
    if (!parsed.ok) {
      add('error', 'IDENTITY_INVALID', `pwpack.json is not JSON: ${parsed.error}`, IDENTITY_FILE)
    } else {
      const result = safeParsePwpackIdentity(parsed.value)
      if (result.ok) {
        identity = result.value
      } else {
        for (const issue of firstProblems(result.issues)) add('error', 'IDENTITY_INVALID', `pwpack.json ${issue}`, IDENTITY_FILE)
      }
    }
  }
  if (identity) {
    // 5.x reads format 1.3 and any later 1.x (a minor only adds); an older
    // 1.x, a newer major or a malformed version is refused.
    const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(identity.formatVersion ?? '')
    const major = m ? Number(m[1]) : NaN
    const minor = m ? Number(m[2]) : NaN
    if (major !== SUPPORTED_FORMAT_MAJOR || minor < SUPPORTED_FORMAT_MINOR) {
      add('error', 'FORMAT_VERSION_UNSUPPORTED', `pwpack.json formatVersion ${JSON.stringify(identity.formatVersion ?? null)} is not read by PWFabric 5: write "${SUPPORTED_FORMAT_MAJOR}.${SUPPORTED_FORMAT_MINOR}" (or a later ${SUPPORTED_FORMAT_MAJOR}.x)`, IDENTITY_FILE)
    }
  }
  if (identity && !isRuntimeCompatible(identity.runtime ?? '')) {
    add('error', 'RUNTIME_UNSUPPORTED', `pwpack.json ${identity.runtime === undefined ? 'declares no runtime' : `declares runtime "${identity.runtime}"`}, and this engine implements ${RUNTIME_CONTRACT}: write "runtime": "${RUNTIME_CONTRACT.split('.')[0]}" once the ${identity.app ? 'app' : 'pack'} is made for it`, IDENTITY_FILE)
  }

  // ---- app ----
  if (identity?.app) {
    const { entry, surfaceOrder, notFound, signIn } = identity.app
    const receipt = (key: string): string => `${APP_SURFACES}${key}${RECEIPT_SUFFIX}`
    const missing = new Set<string>()
    for (const key of [entry, ...surfaceOrder, ...(notFound ? [notFound] : []), ...(signIn ? [signIn] : [])]) {
      if (!pack.files.has(receipt(key)) && !missing.has(key)) {
        missing.add(key)
        add('error', 'APP_SURFACE_MISSING', `pwpack.json app names surface "${key}" but ${receipt(key)} is absent`, receipt(key))
      }
    }
    if (notFound && surfaceOrder.includes(notFound)) {
      add('warning', 'APP_NOT_FOUND_IS_A_ROUTE', `app.notFound "${notFound}" is also in app.surfaceOrder, so its address answers "found" — keep it out of the route table`, IDENTITY_FILE)
    }
    if (signIn && surfaceOrder.includes(signIn)) {
      add('warning', 'APP_SIGN_IN_IS_A_ROUTE', `app.signIn "${signIn}" is also in app.surfaceOrder — the sign-in screen is drawn where it is needed, not linked to; keep it out of the route table`, IDENTITY_FILE)
    }
    if (!surfaceOrder.includes(entry)) {
      add('warning', 'APP_ENTRY_NOT_IN_ORDER', `app.entry "${entry}" is not listed in app.surfaceOrder`, IDENTITY_FILE)
    }
    const seen = new Set<string>()
    for (const key of surfaceOrder) {
      if (seen.has(key)) add('warning', 'APP_SURFACE_DUPLICATE', `app.surfaceOrder lists "${key}" more than once`, IDENTITY_FILE)
      seen.add(key)
    }
    // The plan's pages (`app/plan.json` `surfaces`) are optional: absent, they
    // are app.surfaceOrder. Present, they agree with app (plan §3.1): every
    // served page is planned, an `applied` plan page is served, and the plan's
    // entry is app.entry.
    const planBytes = pack.files.get(PLAN_FILE)
    const plan = planBytes ? parseJson(planBytes) : undefined
    const planned = plan?.ok && isRecord(plan.value) ? plan.value['surfaces'] : undefined
    if (planned !== undefined) {
      const mismatch = (message: string): void => add('error', 'APP_PLAN_SURFACE_MISMATCH', message, PLAN_FILE)
      // The page addresses: the entry and app.surfaceOrder. The not-found and
      // sign-in screens are pages but never addresses, so the plan may list
      // them or not.
      const served = new Set([entry, ...surfaceOrder])
      const screens = [...(notFound ? [notFound] : []), ...(signIn ? [signIn] : [])]
      const pages = Array.isArray(planned) ? planned.filter(isRecord) : []
      if (!Array.isArray(planned) || pages.length !== planned.length || pages.some((p) => typeof p['key'] !== 'string')) {
        mismatch(`${PLAN_FILE} surfaces must be a list of pages, each with a "key"`)
      } else {
        const keys = new Set(pages.map((p) => p['key'] as string))
        for (const key of served) {
          if (!keys.has(key)) mismatch(`pwpack.json app serves "${key}", which ${PLAN_FILE} surfaces does not list — add it there, or leave surfaces out`)
        }
        for (const page of pages) {
          const key = page['key'] as string
          if (page['status'] === 'applied' && !served.has(key) && !screens.includes(key)) {
            mismatch(`${PLAN_FILE} surfaces has "${key}" applied, but pwpack.json app does not serve it — add it to app.surfaceOrder, or mark it as not built yet`)
          }
          if (page['isEntry'] === true && key !== entry) mismatch(`${PLAN_FILE} surfaces marks "${key}" as the entry, but app.entry is "${entry}"`)
        }
      }
    }
  }
  // ---- the layout (receipt §4): exactly one bare page slot, outside any repeat ----
  const layoutBytes = pack.files.get(LAYOUT_FILE)
  const layoutDoc = layoutBytes ? parseJson(layoutBytes) : undefined
  if (layoutDoc?.ok) {
    const problems = layoutSlotProblems(layoutDoc.value)
    if (problems.length > 0) add('error', 'APP_LAYOUT_SLOT', `${LAYOUT_FILE}: ${problems.join('; ')}`, LAYOUT_FILE)
    // The page's own members: the layout's blocks wear the page's.
    const layoutValue = layoutDoc.value
    const own = isRecord(layoutValue) ? LAYOUT_FORBIDDEN.filter((m) => layoutValue[m] !== undefined) : []
    if (own.length > 0) add('error', 'APP_LAYOUT_INVALID', `${LAYOUT_FILE} carries ${own.join(', ')}, which belong to a page, not to the layout`, LAYOUT_FILE)
  }
  // ---- fonts (appearance §3.3): the app's own woff2 files ----
  const appearanceBytes = pack.files.get(APPEARANCE_FILE)
  const appearanceDoc = appearanceBytes ? parseJson(appearanceBytes) : undefined
  if (appearanceDoc?.ok && isRecord(appearanceDoc.value)) {
    const root = isRecord(appearanceDoc.value['config']) ? appearanceDoc.value['config'] : appearanceDoc.value
    // The theme the app wears: the app's own theme atom its `use` names, the
    // document's tokens over it per group, as the build resolves it. A pack's
    // theme is not in this pack: the build judges that one.
    const atom = typeof root['use'] === 'string' ? ownThemeAtom(pack.files, root['use']) : undefined
    const tokenSets = (
      [
        [atom?.theme, root['theme']],
        [atom?.darkTheme, root['darkTheme']],
      ] as const
    )
      .filter(([base, own]) => isRecord(base) || isRecord(own))
      .map(([base, own]) => {
        const ownGroups = isRecord(own) ? own : {}
        const set: Record<string, unknown> = { ...(isRecord(base) ? base : {}) }
        for (const [k, v] of Object.entries(ownGroups)) set[k] = isRecord(v) && isRecord(set[k]) ? { ...(set[k] as Record<string, unknown>), ...v } : v
        /** The file a member of `group` (and `token` in it) is written in. */
        const fileOf = (group: string, token?: string): string => {
          const g = ownGroups[group]
          const mine = token === undefined ? g !== undefined : isRecord(g) && g[token] !== undefined
          return mine || !atom ? APPEARANCE_FILE : atom.path
        }
        return { set, fileOf }
      })
    const shipped = new Set<string>()
    const judged = new Set<string>()
    for (const { set, fileOf } of tokenSets) {
      for (const font of Array.isArray(set['fonts']) ? set['fonts'] : []) {
        if (!isRecord(font)) continue
        if (typeof font['family'] === 'string') shipped.add(font['family'].trim().toLowerCase())
        for (const file of Array.isArray(font['files']) ? font['files'] : []) {
          const src = isRecord(file) && typeof file['src'] === 'string' ? file['src'] : undefined
          if (src === undefined || judged.has(src)) continue
          judged.add(src)
          const problem = fontFileProblem(src, pack.files.get(src))
          if (problem) add('error', 'FONT_FILE_INVALID', `${fileOf('fonts')} names the font file ${src}, which ${problem}`, src.startsWith('media/') ? src : fileOf('fonts'))
        }
      }
    }
    const missing = new Set<string>()
    for (const { set, fileOf } of tokenSets) {
      const typography = isRecord(set['typography']) ? set['typography'] : {}
      for (const token of ['fontFamily', 'headingFontFamily', 'monoFontFamily']) {
        const first = firstFamily(typography[token])
        if (first === undefined || GENERIC_FAMILIES.has(first.toLowerCase()) || shipped.has(first.toLowerCase()) || missing.has(first)) continue
        missing.add(first)
        const where = fileOf('typography', token)
        add(
          'warning',
          'FONT_FILES_MISSING',
          `${where} names the family "${first}" (${token}) but ships no files for it, so it is drawn in its fallback: add its woff2 files under media/fonts/ and list them in the theme's fonts (pwf font add "${first}" --from …)`,
          where
        )
      }
    }
  }
  // ---- locales (envelope §2.3) ----
  const planDoc = pack.files.get(PLAN_FILE) ? parseJson(pack.files.get(PLAN_FILE) as Uint8Array) : undefined
  const planValue = planDoc?.ok ? planDoc.value : undefined
  const localeProblems = localesProblems(planValue)
  if (localeProblems.length > 0) add('error', 'APP_LOCALES_INVALID', `${PLAN_FILE}: ${localeProblems.join('; ')}`, PLAN_FILE)
  const localeDecl = localesOf(planValue)
  if (localeDecl && identity?.app) {
    const { entry, surfaceOrder } = identity.app
    const pathOf = (key: string): Readonly<Record<string, string>> | undefined => {
      const bytes = pack.files.get(`${APP_SURFACES}${key}${RECEIPT_SUFFIX}`)
      const doc = bytes ? parseJson(bytes) : undefined
      return doc?.ok ? receiptPathOf(doc.value) : undefined
    }
    const table = addressTable(localeDecl, [...new Set(surfaceOrder)], entry, pathOf)
    for (const problem of table.problems) add('error', 'APP_ADDRESS_CONFLICT', problem, PLAN_FILE)
  }
  // The catalogues: one per declared locale, each with the default's ids.
  const catalogues = new Map<string, Record<string, unknown>>()
  for (const path of paths) {
    if (!path.startsWith(APP_MESSAGES)) continue
    const lang = path.slice(APP_MESSAGES.length).replace(/\.json$/, '')
    if (!localeDecl || !path.endsWith('.json') || !localeDecl.locales.includes(lang)) {
      add('warning', 'APP_UNEXPECTED_FILE', `${path} is not an ${APP_MESSAGES}<lang>.json of a locale app/plan.json declares`, path)
      continue
    }
    const doc = parseJson(pack.files.get(path) as Uint8Array)
    if (doc.ok && isRecord(doc.value)) catalogues.set(lang, doc.value)
  }
  if (localeDecl) {
    const defaults = catalogues.get(localeDecl.defaultLocale) ?? {}
    for (const lang of localeDecl.locales) {
      if (lang === localeDecl.defaultLocale) continue
      const path = `${APP_MESSAGES}${lang}.json`
      for (const id of missingCatalogueIds(defaults, catalogues.get(lang) ?? {})) {
        add('warning', 'MESSAGES_LOCALE_MISSING', `${path} does not set "${id}", which ${APP_MESSAGES}${localeDecl.defaultLocale}.json sets: "${lang}" reads the default's word`, path)
      }
    }
  }
  // ---- public files (copied, as they are, to the served app's root) ----
  // None may land on a path the build writes, and none may be script:
  // script code enters an app through its blocks only, compiled and pinned.
  const pageKeys = identity?.app
    ? [identity.app.entry, ...identity.app.surfaceOrder, ...(identity.app.notFound ? [identity.app.notFound] : []), ...(identity.app.signIn ? [identity.app.signIn] : [])]
    : []
  for (const path of paths) {
    if (!path.startsWith(PUBLIC_DIR) || path === PUBLIC_DIR) continue
    const rel = path.slice(PUBLIC_DIR.length)
    const reason = publicReservedReason(rel, pageKeys, localeDecl ? localeDecl.locales.filter((l) => l !== localeDecl.defaultLocale).map(localePrefix) : [])
    if (reason) add('error', 'APP_PUBLIC_RESERVED', `${path} would be served at /${rel}, which ${reason}; rename or move it`, path)
    const script = publicScriptReason(rel, pack.files.get(path) as Uint8Array)
    if (script) add('error', 'APP_PUBLIC_SCRIPT', `${path} ${script}; script code enters an app only through its blocks`, path)
  }
  for (const path of paths) {
    if (!path.startsWith(APP_SURFACES)) continue
    const rest = path.slice(APP_SURFACES.length)
    // A page may sit in a folder: app/surfaces/docs/intro.receipt.json is
    // page `docs/intro` (served at docs/intro/ under path routing).
    if (!rest.endsWith(RECEIPT_SUFFIX) || !PAGE_PATH.test(rest.slice(0, -RECEIPT_SUFFIX.length))) {
      add('warning', 'APP_UNEXPECTED_FILE', `${path} is not an app/surfaces/<key>.receipt.json (or app/surfaces/<folder>/<key>.receipt.json)`, path)
      continue
    }
    // The pages an app serves are app.surfaceOrder. A receipt written without
    // its key there is a page nobody can reach — every link to it lands on
    // not-found — and the pack still validated clean.
    let key = rest.slice(0, -RECEIPT_SUFFIX.length)
    // A page's receipt for one declared locale (`home.de`) is that page's.
    const ofLocale = localeDecl?.locales.find((l) => key.endsWith(`.${l}`))
    if (ofLocale !== undefined) key = key.slice(0, -(ofLocale.length + 1))
    if (identity?.app && !identity.app.surfaceOrder.includes(key) && identity.app.entry !== key && identity.app.notFound !== key && identity.app.signIn !== key) {
      add('warning', 'APP_SURFACE_NOT_SERVED', `${path} is not in pwpack.json app.surfaceOrder, so the app does not serve it — add "${key}" there`, path)
    }
    misplacedWiring(path)
  }
  if (pack.files.has(LAYOUT_FILE)) misplacedWiring(LAYOUT_FILE)

  // ---- app access: who may do what with the app's records (definitions, `access`) ----
  // Each rule names an entity, a subject (`public`, `member`, or a declared
  // role) and verbs. A server ignores what it does not know, so a misspelt
  // rule silently grants nothing: report it.
  const entityNames = new Map<string, string>() // normalised typeId/displayName -> typeId
  /** typeId -> its declared fields (name -> server-owned role, or null) and unique keys. */
  const entityShapes = new Map<string, { fields: Map<string, unknown>; unique: string[][]; identity: Set<string> }>()
  const entitiesFile = pack.files.get(ENTITIES_FILE)
  const entitiesDoc = entitiesFile ? parseJson(entitiesFile) : undefined
  if (entitiesDoc?.ok && isRecord(entitiesDoc.value) && Array.isArray(entitiesDoc.value['entities'])) {
    for (const e of entitiesDoc.value['entities']) {
      if (!isRecord(e) || typeof e['typeId'] !== 'string') continue
      entityNames.set(normName(e['typeId']), e['typeId'])
      if (typeof e['displayName'] === 'string') entityNames.set(normName(e['displayName']), e['typeId'])
      const fields = new Map<string, unknown>()
      const identity = new Set<string>()
      for (const f of Array.isArray(e['fields']) ? e['fields'] : []) {
        if (!isRecord(f) || typeof f['name'] !== 'string') continue
        fields.set(f['name'], f['server'] ?? null)
        if (isIdentityField({ name: f['name'], ...(typeof f['type'] === 'string' ? { type: f['type'] } : {}), server: f['server'] })) identity.add(f['name'])
      }
      const unique = (Array.isArray(e['unique']) ? e['unique'] : [])
        .filter(Array.isArray)
        .map((k: unknown[]) => k.filter((x): x is string => typeof x === 'string'))
      entityShapes.set(e['typeId'], { fields, unique, identity })
    }
  }
  /** typeId -> whether some rule lets a subject list it whole (not only `own`), or reach records by `match`. */
  const ruled = new Map<string, boolean>()
  /** typeIds a `public` rule lets create. */
  const publicCreate = new Set<string>()
  const authFile = pack.files.get(AUTH_FILE)
  const authDoc = authFile ? parseJson(authFile) : undefined
  const access = authDoc?.ok && isRecord(authDoc.value) && isRecord(authDoc.value['access']) ? authDoc.value['access'] : undefined
  if (access && Array.isArray(access['rules'])) {
    const matchedFields = matchedFieldsOf(access['rules'])
    const roles = new Set(Array.isArray(access['roles']) ? access['roles'].filter((r): r is string => typeof r === 'string') : [])
    access['rules'].forEach((r: unknown, i: number) => {
      if (!isRecord(r)) return
      const at = `${AUTH_FILE} access.rules[${i}]`
      const model = typeof r['model'] === 'string' ? r['model'] : ''
      const subject = typeof r['subject'] === 'string' ? r['subject'].trim() : ''
      const words = (typeof r['rule'] === 'string' ? r['rule'] : '').toLowerCase().split(/[\s,]+/).filter(Boolean)
      const typeId = entityNames.get(normName(model))
      if (!typeId) add('warning', 'APP_ACCESS_RULE', `${at} names "${model}", which ${ENTITIES_FILE} does not declare`, AUTH_FILE)
      if (subject !== 'public' && subject !== 'member' && !roles.has(subject)) {
        add('warning', 'APP_ACCESS_RULE', `${at} is for "${subject}": write public, member, or a role listed in access.roles`, AUTH_FILE)
      }
      const unknown = words.filter((w) => w !== 'own' && !ACCESS_VERBS.has(w))
      if (unknown.length > 0) add('warning', 'APP_ACCESS_RULE', `${at} has words that are not verbs (${unknown.join(', ')}); a server ignores them. Verbs: ${[...ACCESS_VERBS].join(', ')}, and own`, AUTH_FILE)
      if (!words.some((w) => ACCESS_VERBS.has(w))) add('warning', 'APP_ACCESS_RULE', `${at} has no verb, so it grants nothing`, AUTH_FILE)
      // `match`: records assigned to the caller by a field (definitions, `access`).
      const match = r['match']
      let matchOk = false
      if (match !== undefined) {
        const field = isRecord(match) && typeof match['field'] === 'string' ? match['field'] : ''
        const equals = isRecord(match) ? match['equals'] : undefined
        const shape = typeId ? entityShapes.get(typeId) : undefined
        if (!isRecord(match) || !field) {
          add('error', 'APP_ACCESS_MATCH', `${at} match must be { "field": "<a field of ${model}>", "equals": "$caller.email" | "$caller.id" }; a server grants nothing for this rule`, AUTH_FILE)
        } else if (equals !== '$caller.email' && equals !== '$caller.id') {
          add('error', 'APP_ACCESS_MATCH', `${at} match.equals is ${JSON.stringify(equals)}: write "$caller.email" or "$caller.id"; a server grants nothing for this rule`, AUTH_FILE)
        } else if (shape && !shape.fields.has(field)) {
          add('error', 'APP_ACCESS_MATCH', `${at} match.field "${field}" is not a field of ${typeId}; a server grants nothing for this rule`, AUTH_FILE)
        } else if (shape && shape.fields.get(field) !== null) {
          add('error', 'APP_ACCESS_MATCH', `${at} match.field "${field}" is set by the server; match a field staff fill in (use "own" for the record's creator)`, AUTH_FILE)
        } else matchOk = true
      }
      // `aggregate`: the fields an aggregate-only caller may count by (definitions, `access`).
      const agg = r['aggregate']
      if (agg !== undefined) {
        const shape = typeId ? entityShapes.get(typeId) : undefined
        if (!words.includes('aggregate')) add('warning', 'APP_ACCESS_AGGREGATE', `${at} has aggregate options but does not grant aggregate; a server ignores them`, AUTH_FILE)
        if (!isRecord(agg) || !Array.isArray(agg['fields']) || agg['fields'].some((x: unknown) => typeof x !== 'string')) {
          add('error', 'APP_ACCESS_AGGREGATE', `${at} aggregate must be { "fields": ["<a field of ${model}>", …], "minGroup"?: <whole number ≥ 1> }`, AUTH_FILE)
        } else {
          for (const f of agg['fields'] as string[]) {
            if (shape && !shape.fields.has(f)) add('error', 'APP_ACCESS_AGGREGATE', `${at} aggregate.fields names "${f}", which is not a field of ${typeId}`, AUTH_FILE)
            else if (shape?.identity.has(f) || matchedFields.get(normName(model))?.has(f)) {
              add('error', 'APP_ACCESS_AGGREGATE', `${at} aggregate.fields names "${f}", a field that says who a record is about or by; a count by it says who did what, so a server never allows it — grant list to whoever may see that`, AUTH_FILE)
            }
          }
          const min = agg['minGroup']
          if (min !== undefined && !(typeof min === 'number' && Number.isInteger(min) && min >= 1)) {
            add('error', 'APP_ACCESS_AGGREGATE', `${at} aggregate.minGroup must be a whole number ≥ 1 (above 1, no answer covers fewer than that many records: small groups are left out, filters are refused, and the plain total is withheld while a small group exists; 3 or more hides small groups of people)`, AUTH_FILE)
          }
        }
      }
      if (typeId) {
        const lists = words.some((w) => w === 'list' || w === 'read')
        const listsWhole = match === undefined && !words.includes('own') && lists
        // Content assigned by a field is readable by the callers it names.
        const reachesByMatch = matchOk && lists
        ruled.set(typeId, (ruled.get(typeId) ?? false) || listsWhole || reachesByMatch)
        if (subject === 'public' && words.some((w) => w === 'create' || w === 'write')) publicCreate.add(typeId)
      }
    })
  }

  // ---- no token over plain http (INSECURE_TOKEN_URL) ----
  // An address that receives a token, a code or a client credential is https; only a loopback
  // address (localhost, 127.0.0.1, [::1], *.localhost) may be http, for local development.
  const checkTokenUrl = (value: unknown, what: string, file: string, onlyPlainHttp = false): void => {
    if (typeof value !== 'string' || value === '') return
    // A `resource` (RFC 8707) may be any absolute URI, an opaque audience (`api://…`, `urn:…`), and a connection's base a bare host (https is added): neither is a place a token is sent unless it is an explicit http:// address, so only that is judged.
    if (onlyPlainHttp && !/^http:\/\//i.test(value)) return
    const reason = insecureTokenUrlReason(value, `${file} ${what}`)
    if (reason) add('error', 'INSECURE_TOKEN_URL', reason, file)
  }
  if (authDoc?.ok && isRecord(authDoc.value)) {
    const issuerDoc = authDoc.value['issuer']
    if (isRecord(issuerDoc)) {
      for (const k of ['issuer', 'authorizeUrl', 'tokenUrl', 'jwksUri', 'apiBase', 'endSession']) checkTokenUrl(issuerDoc[k], `issuer.${k}`, AUTH_FILE)
      checkTokenUrl(issuerDoc['resource'], 'issuer.resource', AUTH_FILE, true)
    }
    const providerList = authDoc.value['providers']
    if (Array.isArray(providerList)) {
      providerList.forEach((p: unknown, i: number) => {
        if (!isRecord(p)) return
        for (const k of ['issuer', 'authorizeUrl', 'tokenUrl', 'userinfoUrl']) checkTokenUrl(p[k], `providers[${i}].${k}`, AUTH_FILE)
        if (isRecord(p['emailLookup'])) checkTokenUrl(p['emailLookup']['url'], `providers[${i}].emailLookup.url`, AUTH_FILE)
      })
    }
  }
  const connectionsFile = pack.files.get(CONNECTIONS_FILE)
  const connectionsDoc = connectionsFile ? parseJson(connectionsFile) : undefined
  if (connectionsDoc?.ok && isRecord(connectionsDoc.value) && Array.isArray(connectionsDoc.value['connections'])) {
    connectionsDoc.value['connections'].forEach((c: unknown, i: number) => {
      if (!isRecord(c)) return
      checkTokenUrl(c['resource'], `connections[${i}].resource`, CONNECTIONS_FILE, true)
      if (isRecord(c['config'])) for (const k of ['baseUrl', 'apiBase', 'base']) checkTokenUrl(c['config'][k], `connections[${i}].config.${k}`, CONNECTIONS_FILE, true)
    })
  }

  // ---- one per person: a unique key on `owner` binds only signed-in callers ----
  // A visitor who is not signed in has no owner, so a key holding the owner
  // field constrains nothing for them: a public create lets anyone vote again.
  for (const typeId of publicCreate) {
    const shape = entityShapes.get(typeId)
    if (!shape) continue
    const ownerField = [...shape.fields].find(([, server]) => server === 'owner')?.[0]
    if (!ownerField) continue
    for (const key of shape.unique) {
      if (!key.includes(ownerField)) continue
      add(
        'warning',
        'APP_UNIQUE_UNENFORCED',
        `${typeId} is unique on [${key.join(', ')}], but a public rule lets visitors who are not signed in create it: they have no ${ownerField}, so the key does not limit them. Grant create to member (one per signed-in person), or say on the page that visitors are not limited`,
        ENTITIES_FILE
      )
    }
  }

  // ---- app content: the records an app ships for every visitor ----
  // app/content/<typeId>.json is published into the record store once per
  // record (insert when the id is absent, never overwrite). Its ids must be
  // stable and server-grade. A content record has no creator, so a collection
  // the rules let visitors read only `own` records of shows it to nobody.
  const contentPaths = paths.filter((p) => p.startsWith(APP_CONTENT))
  if (contentPaths.length > 0) {
    const declared = new Set(entityNames.values())
    for (const path of contentPaths) {
      const rest = path.slice(APP_CONTENT.length)
      if (rest.includes('/') || !rest.endsWith('.json')) {
        add('warning', 'APP_UNEXPECTED_FILE', `${path} is not an app/content/<typeId>.json`, path)
        continue
      }
      const typeId = rest.slice(0, -'.json'.length)
      const parsed = parseJson(pack.files.get(path) as Uint8Array)
      if (!parsed.ok) continue // JSON_INVALID below
      if (!declared.has(typeId)) {
        add('error', 'APP_CONTENT_UNDECLARED', `${path} fills "${typeId}", which ${ENTITIES_FILE} does not declare`, path)
        continue
      }
      if (ruled.get(typeId) === false) {
        add('warning', 'APP_CONTENT_UNREADABLE', `${path} fills "${typeId}", but the access rules let nobody read it except their own records; no visitor sees this content`, path)
      }
      const doc = parsed.value
      if (!isRecord(doc) || !Array.isArray(doc['data'])) {
        add('error', 'APP_CONTENT_INVALID', `${path} must be { "data": [ ...records ] }`, path)
        continue
      }
      const seen = new Set<string>()
      doc['data'].forEach((row: unknown, i: number) => {
        const id = isRecord(row) ? row['id'] : undefined
        if (typeof id !== 'string' || !UUID.test(id)) {
          add('error', 'APP_CONTENT_ID', `${path} data[${i}] needs an "id" that is a UUID: it stays the record's id once published, and relations point at it`, path)
        } else if (seen.has(id.toLowerCase())) {
          add('error', 'APP_CONTENT_ID', `${path} data[${i}] repeats id ${id}`, path)
        } else seen.add(id.toLowerCase())
      })
    }
  }

  // ---- JSON well-formedness ----
  for (const path of paths) {
    if (!path.endsWith('.json') || path === IDENTITY_FILE || path === MEDIA_PROVENANCE) continue
    const parsed = parseJson(pack.files.get(path) as Uint8Array)
    if (parsed.ok) continue
    const severity = path.startsWith('app/') ? 'error' : 'warning'
    add(severity, 'JSON_INVALID', `${path} is not JSON: ${parsed.error}`, path)
  }

  // ---- atoms ----
  const firstDir = new Map<string, string>()
  const blockDirs = new Set<string>()
  const capabilityDirs = new Set<string>()
  for (const { ref, dir } of atomOccurrences(pack)) {
    const key = `${ref.kind}:${ref.id}`
    if (ref.kind === 'block') blockDirs.add(dir)
    if (ref.kind === 'capability') capabilityDirs.add(dir)
    const seenDir = firstDir.get(key)
    if (seenDir === undefined) firstDir.set(key, dir)
    else if (seenDir !== dir) {
      add('error', 'DUPLICATE_ATOM', `${key} comes from both ${seenDir} and ${dir}`, ref.relPath)
    }
  }
  // A block folder with a manifest but no entry the engine reads
  // (`component.tsx`, or a prebuilt `bundle.mjs`) defines no block: placing it
  // fails later as an unknown type, with nothing naming the file.
  for (const path of paths) {
    if (!/^atoms\/blocks\/.+\/manifest\.json$/.test(path)) continue
    const dir = path.slice(0, -'manifest.json'.length)
    if (pack.files.has(`${dir}component.tsx`) || pack.files.has(`${dir}bundle.mjs`)) continue
    const other = ['component.ts', 'component.jsx', 'component.js', 'index.tsx', 'index.ts'].find((name) => pack.files.has(`${dir}${name}`))
    add(
      'error',
      'BLOCK_ENTRY_MISSING',
      `${dir} has a manifest.json but no component.tsx${other ? ` (it has ${other}; rename it to component.tsx)` : ''}: the engine reads a block from component.tsx, or a prebuilt bundle.mjs`,
      path
    )
  }

  // A block's declared origins go into every app's Content Security Policy
  // that places it; a malformed one would open the policy wider than meant,
  // or not at all.
  for (const dir of blockDirs) {
    const path = `${dir}manifest.json`
    const bytes = pack.files.get(path)
    const parsed = bytes ? parseJson(bytes) : undefined
    if (!parsed?.ok || !isRecord(parsed.value) || !isRecord(parsed.value['definition'])) continue
    const origins = parsed.value['definition']['origins']
    if (origins === undefined) continue
    const over = isRecord(origins) ? Object.keys(origins).find((directive) => listOver(origins, directive, MAX_ORIGINS)) : undefined
    if (over !== undefined) {
      add('error', 'BLOCK_ORIGIN_INVALID', `${path} definition.origins — ${over}: more than ${MAX_ORIGINS} origins`, path)
      continue
    }
    const result = safeParseBlockOrigins(origins)
    if (!result.ok) {
      for (const issue of firstProblems(result.issues)) add('error', 'BLOCK_ORIGIN_INVALID', `${path} definition.origins — ${issue}`, path)
    }
  }

  // ---- capability modules (5.0): what an app can call ----
  const namespaces = new Map<string, string>()
  for (const dir of capabilityDirs) {
    const path = `${dir}manifest.json`
    const bytes = pack.files.get(path)
    const parsed = bytes ? parseJson(bytes) : undefined
    if (!parsed?.ok || !isRecord(parsed.value)) continue
    const m = parsed.value
    if (m['namespace'] === undefined) {
      add('warning', 'CAPABILITY_NOT_CALLABLE', `${path} declares no namespace: no app can call it (5.0 capabilities export helpers and actions under a namespace)`, path)
      continue
    }
    for (const problem of firstProblems(capabilityManifestProblems(m))) add('error', 'CAPABILITY_INVALID', `${path} — ${problem}`, path)
    const ns = m['namespace']
    if (typeof ns === 'string') {
      const other = namespaces.get(ns)
      if (other) add('error', 'CAPABILITY_NAMESPACE_DUPLICATE', `namespace "${ns}" is claimed by ${other} and ${path}`, path)
      else namespaces.set(ns, path)
    }
  }

  // ---- block events (5.0): what a behavior can listen to ----
  for (const dir of blockDirs) {
    const path = `${dir}manifest.json`
    const bytes = pack.files.get(path)
    const parsed = bytes ? parseJson(bytes) : undefined
    if (!parsed?.ok || !isRecord(parsed.value) || !isRecord(parsed.value['definition'])) continue
    const events = parsed.value['definition']['events']
    if (events === undefined) continue
    for (const problem of firstProblems(blockEventProblems(events))) add('error', 'BLOCK_EVENT_INVALID', `${path} definition.events — ${problem}`, path)
  }

  // ---- block props: the manifest is their only definition ----
  // A default is matched against the pattern beside it, both the pack's own:
  // the whole check keeps one deadline, thousands of times what it needs.
  let judged = { path: '', prop: '' }
  const finished = finishesWithin(PROP_CHECK_MS, () => {
    for (const dir of blockDirs) {
      const path = `${dir}manifest.json`
      const bytes = pack.files.get(path)
      const parsed = bytes ? parseJson(bytes) : undefined
      if (!parsed?.ok) continue
      for (const d of blockPropDescriptors(parsed.value) ?? []) {
        judged = { path, prop: d.name }
        const shape = (d as { jsonSchema?: unknown }).jsonSchema
        const problems = shape === undefined ? [] : propShapeProblems(shape, d.name)
        const fallback = d.default
        if (problems.length === 0 && fallback !== undefined && isRecord(shape)) {
          for (const i of checkPropValue(fallback, shape as PropShape, `${d.name} default`)) problems.push(i.message)
        }
        for (const problem of firstProblems(problems)) add('warning', 'BLOCK_PROP_DECLARATION', `${path} definition.props — ${problem}`, path)
      }
    }
  })
  if (!finished) {
    add('error', 'BLOCK_PROP_DECLARATION', `${judged.path} definition.props — ${judged.prop}: checking its default did not finish in ${PROP_CHECK_MS / 1000} seconds, so the props after it were not checked: write its pattern without a repetition inside a repetition, such as (a+)+`, judged.path)
  }

  // ---- sources: no zod (3.0) ----
  // A block's props are declared in its manifest and applied by the runtime
  // without a validation library; no visitor page carries zod. A source that
  // still imports it fails here, before the compiler refuses it.
  for (const path of paths) {
    if (!SOURCE_FILE.test(path) || TEST_FILE.test(path)) continue
    const text = new TextDecoder().decode(pack.files.get(path) as Uint8Array)
    const line = zodImportLine(text)
    if (line !== undefined) {
      add('error', 'BLOCK_IMPORTS_ZOD', `${path}:${line} imports zod. ${ZOD_REMEDY}`, path)
    }
  }

  // ---- container queries: a rule on the container itself never applies ----
  for (const path of paths) {
    if (!(SOURCE_FILE.test(path) || /\.css$/.test(path)) || TEST_FILE.test(path)) continue
    const found = containerQueryOnSelf(new TextDecoder().decode(pack.files.get(path) as Uint8Array))
    if (found) {
      add('warning', 'CONTAINER_QUERY_ON_SELF', `${path}:${found.line} an @container rule styles \`${found.selector}\`, the element that declares the container. A container query is measured on the nearest ANCESTOR container, never on the element itself, so this rule never applies. Put the rule on an inner element, or declare the container on a wrapper around \`${found.selector}\``, path)
    }
  }

  // ---- media ----
  const mediaFiles = paths.filter((p) => p.startsWith('media/') && p !== MEDIA_PROVENANCE)
  const declared = new Set<string>()
  // Undeclared media is only computed against a provenance record that is
  // valid; an invalid one is reported once, not once per media file.
  const provenance = readMediaProvenance(pack)
  if (provenance.state === 'invalid') {
    for (const issue of provenance.issues) add('error', 'MEDIA_PROVENANCE_INVALID', `media/provenance.json ${issue}`, MEDIA_PROVENANCE)
  } else if (provenance.state === 'valid') {
    for (const item of provenance.value.items) {
      declared.add(item.path)
      const bytes = pack.files.get(item.path)
      if (!bytes) {
        add('error', 'MEDIA_PROVENANCE_PATH_MISSING', `media/provenance.json lists ${item.path}, which the pack does not carry${item.path.startsWith('media/fonts/') ? ': a font taken out by hand leaves its records; pwf font remove <family> takes out the rest' : ': remove its entry, or put the file back'}`, item.path)
      } else if (item.hash.startsWith('sha256:') && item.hash !== `sha256:${sha256Hex(bytes)}`) {
        add('warning', 'MEDIA_HASH_MISMATCH', `${item.path} does not match the hash media/provenance.json records`, item.path)
      }
    }
  }
  for (const path of provenance.state === 'invalid' ? [] : mediaFiles) {
    // A font's licence text beside it need not be recorded (pwpack-format §1.3).
    if (!declared.has(path) && !/^media\/fonts\/[^/]+\.txt$/i.test(path)) add('warning', 'MEDIA_UNDECLARED', `${path} has no entry in media/provenance.json: record where it came from with pwf media add ${path} --source <generated|provided|uploaded|its address> (a picture drawn here is generated; several files may be given at once)`, path)
  }
  // An SVG among the media is served as the app's own file: a plain picture only (./svg.ts).
  for (const path of mediaFiles) {
    if (!path.toLowerCase().endsWith('.svg')) continue
    const reason = svgUnsafeReason(pack.files.get(path) as Uint8Array)
    if (reason) add('error', 'MEDIA_SVG_UNSAFE', `${path} ${reason}`, path)
  }

  // Declarations: which layout, and whether the bytes they name are there.
  issues.push(...mediaDeclarations(pack).issues)
  for (const { n, ...issue } of counts.values()) {
    if (n > MAX_SAME_ISSUES) issues.push({ ...issue, message: `${issue.path ?? 'the pack'} has ${n - MAX_SAME_ISSUES} more findings like the ${MAX_SAME_ISSUES} above` })
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
    identity,
    layout,
    atoms: deriveAtoms(pack),
  }
}

const EVENT_NAME = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/

/** What is wrong with a block manifest's `definition.events`: a list of `{ name, description, payload? }`, names `<namespace>:<name>` and unique. */
export function blockEventProblems(events: unknown): string[] {
  if (!Array.isArray(events)) return ['is not a list']
  const problems: string[] = []
  const seen = new Set<string>()
  events.forEach((event: unknown, i) => {
    if (!isRecord(event)) {
      problems.push(`[${i}] is not an object`)
      return
    }
    const extra = Object.keys(event).filter((k) => !['name', 'description', 'payload'].includes(k))
    if (extra.length) problems.push(`[${i}] has unknown member${extra.length > 1 ? 's' : ''} ${extra.join(', ')}`)
    const name = event['name']
    if (typeof name !== 'string' || !EVENT_NAME.test(name)) problems.push(`[${i}].name ${JSON.stringify(name ?? null)} is not <namespace>:<name> (e.g. block:click)`)
    else if (seen.has(name)) problems.push(`[${i}].name ${name} is declared twice`)
    else seen.add(name)
    if (typeof event['description'] !== 'string' || event['description'].trim() === '') problems.push(`[${i}].description is missing`)
    if (event['payload'] !== undefined && !isRecord(event['payload'])) problems.push(`[${i}].payload is not a JSON Schema object`)
  })
  return problems
}

const CAPABILITY_NAMESPACE = /^[a-z][a-z0-9_]{0,31}$/
const CAPABILITY_MEMBER = /^[a-z][A-Za-z0-9_]{0,63}$/

/** What is wrong with a 5.0 capability manifest: a namespace, and helpers and actions as `[{ name, description }]` with unique names. */
export function capabilityManifestProblems(m: Record<string, unknown>): string[] {
  const problems: string[] = []
  const ns = m['namespace']
  if (typeof ns !== 'string' || !CAPABILITY_NAMESPACE.test(ns)) problems.push(`namespace ${JSON.stringify(ns ?? null)} is not one an app can write (a-z, 0-9, _; a letter first; at most 32)`)
  const seen = new Set<string>()
  for (const list of ['helpers', 'actions'] as const) {
    const value = m[list]
    if (value === undefined) continue
    if (!Array.isArray(value)) {
      problems.push(`${list} is not a list`)
      continue
    }
    value.forEach((entry: unknown, i) => {
      const name = isRecord(entry) ? entry['name'] : undefined
      if (typeof name !== 'string' || !CAPABILITY_MEMBER.test(name)) problems.push(`${list}[${i}].name ${JSON.stringify(name ?? null)} is not a name (a lower-case letter, then letters, digits, _)`)
      else if (seen.has(name)) problems.push(`${list}[${i}].name ${name} is declared twice`)
      else seen.add(name)
      if (!isRecord(entry) || typeof entry['description'] !== 'string' || entry['description'].trim() === '') problems.push(`${list}[${i}].description is missing`)
    })
  }
  if (m['helpers'] === undefined && m['actions'] === undefined) problems.push('declares neither helpers nor actions')
  return problems
}
