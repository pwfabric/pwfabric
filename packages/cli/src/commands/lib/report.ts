/**
 * Validation as the commands report it: the pack library's findings plus
 * the project's pins checked against its local cache.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { bundledFoundationPath, FOUNDATION_ID, notCachedMessage } from './foundation-source.js'
import {
  blockPropsCatalog,
  checkReceiptBlockProps,
  readPwpack,
  checkBlockIds,
  checkBlockProps,
  checkAmbiguousBlockTypes,
  checkBlockTypes,
  checkDefaultCopy,
  checkErrorsAsText,
  checkRowFields,
  connectionFieldSets,
  definedBlockTypes,
  hashPack,
  PackError,
  placedBlockWords,
  validatePack,
  type BlockSource,
  type PackFolder,
  type PackIssue,
  type PackValidation,
  type PlacedBlockWord,
  type PageReceipt,
} from '@pwfabric/pack'
import { checkDarkPalette, checkThemeBlocks, checkThemeReach } from '@pwfabric/pack'
import { IdentityMethodSchema, IdentityProviderSchema } from '@pwfabric/contracts/schemas'
import { recordPatternOf } from '@pwfabric/contracts/record-write'
import { RENDERER_MESSAGE_IDS, RUNNER_MESSAGE_IDS } from '@pwfabric/runner'
import { writeOnlySourceIds } from '@pwfabric/runtime/render/write-only-sources'
import { IDENTITY_METHODS, localesOf, PAGE_SLOT_TYPE, RUNTIME_CONTRACT } from '@pwfabric/contracts'
import { checkLook, servedPages } from './look.js'
import { checkPageData } from './page-data.js'
import { checkExpressionNames } from './unknown-names.js'
import { checkRecordSources } from './record-sources.js'
import { cacheDir, cacheRelDir, readCachedPack, readProject } from './project.js'
import { unreadableFinding, unreadablePinFinding } from './unreadable.js'
import { engineVersion, pinsOf } from './identity.js'
import { checkApp } from '../../dev/app-checks.js'
import { faviconOf } from '../../dev/favicon.js'
import { checkHostSubpaths } from '../../dev/host-subpath.js'
import { wornThemeFontIssues } from '../../dev/assemble.js'
import { createCompileCache, type CompileCache } from '../../dev/compile.js'
import { compileHostModule } from '../../dev/host-module.js'
import { appearanceConfigOf, missingThemeMessage, mixedAppearanceShape, THEME_NOT_FOUND, themeAtomOf, unsafeThemeValueMessage, unsafeThemeValues, type ThemeAtom } from '../../dev/theme.js'
import { bodyFontOf, fontAssetsOf, themeFontsOf, unreadableMetricsMessage } from '../../dev/fonts.js'
import { engineRangeDiagnostics, isRecord, jsonOf, loadSources, type LoadedSources, type PackMemo } from '../../dev/sources.js'
import { servedPageKeys } from '../../dev/envelope.js'
import { connectionEngineOf, withConnectionPaths, type ConnectionEngine } from '../../dev/connection-paths.js'
import { buildConnections } from '../../dev/envelope.js'
import { atomKindMeta, resolveSiblingEntry, satisfiesSemverRange } from '@pwfabric/contracts/pack'
import { collectCompanions } from '@pwfabric/compiler'
import type { AssembleDiagnostic } from '../../dev/diagnostics.js'
import { planScriptsOf, titleTemplateOf } from '../../dev/plan-site.js'
import { AppFileError, authDeclarationOf, readAuth, readEntities, readReceipt, readSeed, surfaceKeys, type AccessRuleDeclaration, type AuthDeclaration } from '../../host/definitions.js'
import { withSessionSources } from '../../host/session-sources.js'
import { rolesThatCannotAssign } from '../../host/records.js'

/** What a pinned pack's copy in the cache says of itself: the errors that stop a build, and its content hash when it can be read. */
interface PinnedCopy {
  readonly hash?: string
  readonly issues: readonly PackIssue[]
}

/**
 * What `pwf dev` keeps between its checks, so one edit costs one edit: the
 * pinned packs as read (their copies change only with `pwf add`) and the
 * compiled host hook.
 */
export interface CheckMemo {
  readonly packs: PackMemo
  readonly pins: Map<string, PinnedCopy>
  readonly compile: CompileCache
}

async function readPinned(dir: string, rel: string, pin: { readonly id: string; readonly version: string }): Promise<PinnedCopy> {
  let cached: PackFolder
  try {
    cached = await readCachedPack(dir)
  } catch (e) {
    if (e instanceof PackError) return { issues: [unreadablePinFinding(pin, rel, e)] }
    throw e
  }
  // A cached pack this engine cannot read (an older format, a category it
  // does not know): build refuses it, so validate says so, with each finding.
  const issues = validatePack(cached)
    .issues.filter((i) => i.severity === 'error')
    .map((i) => ({ ...i, path: `${rel}/${i.path ?? 'pwpack.json'}`, message: `${pin.id}@${pin.version}: ${i.message} (build refuses this pack; add a version made for this engine)` }))
  return { hash: hashPack(cached), issues }
}

/**
 * Checks every `packs[]` pin against `.pwf/packs/<id>@<version>/`.
 * A build that is not cached is an error (`PIN_NOT_CACHED`: `pwf add` it), as `pwf build` makes it;
 * a cached build whose content hash differs from the pin is an error
 * (`PIN_HASH_MISMATCH`).
 */
export async function checkPins(root: string, identity: PackValidation['identity'], memo: CheckMemo['pins'] = new Map()): Promise<PackIssue[]> {
  const issues: PackIssue[] = []
  for (const pin of pinsOf(identity)) {
    let dir: string
    try {
      dir = cacheDir(root, pin.id, pin.version)
    } catch (e) {
      issues.push({ severity: 'error', code: 'PIN_INVALID', path: 'pwpack.json', message: (e as Error).message })
      continue
    }
    const rel = cacheRelDir(pin.id, pin.version)
    if (!existsSync(dir)) {
      // An error, as `pwf build` makes it (PACK_NOT_CACHED), with the same fix.
      issues.push({
        severity: 'error',
        code: 'PIN_NOT_CACHED',
        path: rel,
        message: notCachedMessage(pin.id, pin.version, rel),
      })
      continue
    }
    const copy = memo.get(dir) ?? (await readPinned(dir, rel, pin))
    memo.set(dir, copy)
    issues.push(...copy.issues)
    if (copy.hash === undefined) continue
    const actual = copy.hash
    if (actual !== pin.hash) {
      issues.push({
        severity: 'error',
        code: 'PIN_HASH_MISMATCH',
        path: rel,
        message: `${pin.id}@${pin.version} is pinned at ${pin.hash} but the cached build hashes ${actual}`,
      })
    }
  }
  return issues
}

/**
 * A `requires` range the pinned build of the same pack does not satisfy is a
 * warning (`REQUIRES_EXCLUDES_PIN`): the app declares it needs a version its
 * own pin is not. The classic case is a 0.x pack required as `^0.0.0` — a
 * caret below 1.0.0 means one minor (or one patch) only.
 */
export function checkRequiresAgainstPins(identity: PackValidation['identity']): PackIssue[] {
  if (!identity) return []
  const pins = new Map(pinsOf(identity).map((p) => [p.id, p.version]))
  const requires = (identity as { requires?: unknown }).requires
  if (!Array.isArray(requires)) return []
  const issues: PackIssue[] = []
  for (const r of requires) {
    if (!r || typeof r !== 'object') continue
    const { id, range } = r as { id?: unknown; range?: unknown }
    if (typeof id !== 'string' || typeof range !== 'string') continue
    const version = pins.get(id)
    if (version === undefined || satisfiesSemverRange(version, range)) continue
    const fix = /^0\./.test(version) ? `>=${version.replace(/^(0\.\d+)\..*$/, '$1')}.0 <1.0.0` : `^${version.split('.')[0]}.0.0`
    issues.push({
      severity: 'warning',
      code: 'REQUIRES_EXCLUDES_PIN',
      path: 'pwpack.json',
      message: `requires ${id} "${range}", which the pinned ${id}@${version} does not satisfy${/^0\./.test(version) ? ' (a caret below 1.0.0 means one minor only)' : ''}; write "${fix}"`,
    })
  }
  return issues
}

/**
 * A block's value import the compiler refuses (`NOT_A_COMPANION`): the entry
 * may reach shared code only in `atoms/lib/` or a
 * `_shared-*` file. `pwf dev` reports it as a SCREEN warning and the build
 * fails on it; here it is an error before either (`BLOCK_IMPORT_NOT_COMPANION`),
 * with the same words as the compiler's screen.
 */
export function checkCompanionImports(pack: PackFolder, atoms: PackValidation['atoms']): PackIssue[] {
  const root = 'atoms/'
  const tree: Record<string, Uint8Array> = {}
  for (const [path, bytes] of pack.files) {
    if (path.startsWith(root)) tree[path.slice(root.length)] = bytes
  }
  const issues: PackIssue[] = []
  for (const ref of atoms) {
    if (atomKindMeta(ref.kind).entry !== 'identity' || !/\.(tsx?|jsx?)$/.test(ref.relPath)) continue
    if (!ref.relPath.startsWith(root)) continue
    const entry = ref.relPath.slice(root.length)
    if (!tree[entry]) continue
    const scan = collectCompanions(tree, entry)
    for (const v of scan.violations) {
      if (!/relative import/.test(v)) continue
      issues.push({
        severity: 'error',
        code: 'BLOCK_IMPORT_NOT_COMPANION',
        path: ref.relPath,
        message: `${v}. Shared code goes in ${root}lib/ or a _shared-*.ts(x) file; the build refuses this import (NOT_A_COMPANION)`,
      })
    }
  }
  return issues
}

/**
 * Reads every `app/data/<typeId>.json(l)` seed file with the same reader
 * `pwf dev` uses, so a file the dev host would reject is an error here
 * (`SEED_INVALID`) instead of a 500 on the first record request.
 */
export function checkSeeds(root: string): PackIssue[] {
  const dir = join(root, 'app', 'data')
  if (!existsSync(dir)) return []
  const issues: PackIssue[] = []
  const typeIds = new Set(
    readdirSync(dir)
      .filter((f) => f.endsWith('.json') || f.endsWith('.jsonl'))
      .map((f) => f.replace(/\.jsonl?$/, '')),
  )
  for (const typeId of typeIds) {
    try {
      readSeed(root, typeId)
    } catch (e) {
      issues.push({ severity: 'error', code: 'SEED_INVALID', ...inApp(root, e, `app/data/${typeId}`) })
    }
  }
  return issues
}

/** An error on a file of the app, with the file's place in the app in its words, not its place on this computer. */
function inApp(root: string, e: unknown, otherwise: string): { path: string; message: string } {
  const message = (e as Error).message
  if (!(e instanceof AppFileError)) return { path: otherwise, message }
  const path = relative(root, e.file).split(sep).join('/')
  return { path, message: message.split(e.file).join(path) }
}

/** Reads a page's receipt; throws when it is not JSON, as `readReceipt` does. */
type ReceiptReader = (key: string) => Record<string, unknown> | undefined

/** One reading of each receipt for every check of one validation. */
function receiptReader(root: string): ReceiptReader {
  const read = new Map<string, () => Record<string, unknown> | undefined>()
  return (key) => {
    let answer = read.get(key)
    if (!answer) {
      try {
        const receipt = readReceipt(root, key)
        answer = () => receipt
      } catch (e) {
        answer = () => {
          throw e
        }
      }
      read.set(key, answer)
    }
    return answer()
  }
}

const ENTITIES_SHAPE = '{ "entities": [ { "typeId": "…", "fields": [ { "name": "…", "type": "text", "required": true } ] } ] }'

/**
 * A text field's `minLength`, `maxLength` and `pattern`, and a number's `min`,
 * `max` and `integer`, as the record contract reads them (definitions, "Field
 * types"): a rule the server cannot keep is said here (`ENTITY_FIELD_RULE`, a
 * warning), where it was ignored in silence — a length on a number, a
 * negative or fractional length, a pattern that is not a regular expression,
 * a minimum over its maximum.
 */
function fieldRuleIssues(field: Record<string, unknown>, at: string, path: string): PackIssue[] {
  const out: PackIssue[] = []
  const say = (message: string): void => void out.push({ severity: 'warning', code: 'ENTITY_FIELD_RULE', path, message: `${at}${typeof field.name === 'string' ? ` ("${field.name}")` : ''} ${message}` })
  const type = typeof field.type === 'string' ? field.type : 'text'
  const textual = type === 'text' || type === 'email'
  for (const key of ['minLength', 'maxLength', 'pattern'] as const) {
    if (field[key] === undefined) continue
    if (!textual) say(`declares ${key} on a ${type} field; only text and email fields keep it, so the server ignores it`)
    else if (key === 'pattern') {
      if (typeof field.pattern !== 'string' || recordPatternOf(field.pattern) === null) say(`pattern ${JSON.stringify(field.pattern)} is not a regular expression; the server ignores it`)
    } else if (typeof field[key] !== 'number' || !Number.isInteger(field[key]) || (field[key] as number) < 0) {
      say(`${key} must be a whole number of characters, 0 or more; ${JSON.stringify(field[key])} is ignored`)
    }
  }
  if (textual && typeof field.minLength === 'number' && typeof field.maxLength === 'number' && field.minLength > field.maxLength) {
    say(`minLength ${field.minLength} is over maxLength ${field.maxLength}: no value can be written`)
  }
  for (const key of ['min', 'max', 'integer'] as const) {
    if (field[key] !== undefined && type !== 'number') say(`declares ${key} on a ${type} field; only number fields keep it, so the server ignores it`)
  }
  return out
}

/**
 * `app/definitions/entities.json` as `pwf dev` reads it: an entry without a
 * `typeId`, or a field without a `name`, is dropped there without a word, and the
 * page that writes to it fails in the browser with "Entity type … is not
 * registered". Here each is an error (`ENTITY_INVALID`), and so is a page that
 * binds an entity type the file does not declare (`ENTITY_UNDECLARED`).
 */
export function checkEntities(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  const issues: PackIssue[] = []
  const path = 'app/definitions/entities.json'
  const file = join(root, path)
  if (existsSync(file)) {
    let raw: unknown
    try { raw = JSON.parse(readFileSync(file, 'utf8')) } catch (e) {
      return [{ severity: 'error', code: 'ENTITY_INVALID', path, message: `not valid JSON: ${(e as Error).message}` }]
    }
    const list = raw && typeof raw === 'object' && Array.isArray((raw as { entities?: unknown }).entities)
      ? ((raw as { entities: unknown[] }).entities)
      : null
    if (!list) issues.push({ severity: 'error', code: 'ENTITY_INVALID', path, message: `must be ${ENTITIES_SHAPE}` })
    for (const [i, e] of (list ?? []).entries()) {
      const entry = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
      if (typeof entry.typeId !== 'string' || !entry.typeId) {
        issues.push({ severity: 'error', code: 'ENTITY_INVALID', path, message: `entities[${i}] has no "typeId" (it has: ${Object.keys(entry).join(', ') || 'nothing'}); expected ${ENTITIES_SHAPE}` })
      }
      for (const [j, f] of (Array.isArray(entry.fields) ? entry.fields : []).entries()) {
        const field = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>
        if (typeof field.name !== 'string' || !field.name) {
          issues.push({ severity: 'error', code: 'ENTITY_INVALID', path, message: `entities[${i}].fields[${j}] has no "name" (it has: ${Object.keys(field).join(', ') || 'nothing'})` })
        }
        issues.push(...fieldRuleIssues(field, `entities[${i}].fields[${j}]`, path))
      }
    }
  }
  const declared = new Set(readEntities(root).map((e) => e.typeId))
  const connections = connectionNamesOf(root)
  for (const key of surfaceKeys(root)) {
    const used = new Set<string>()
    const connectors = new Set<string>()
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(walk)
      if (!v || typeof v !== 'object') return
      // A source with a `connector` is served by that connection's engine, not
      // by the app's own records (data-protocol §2.2), so entities.json need
      // not declare its type. Only own-record uses (no connector) must be declared.
      const connector = (v as Record<string, unknown>).connector
      const served = typeof connector === 'string' && connector !== ''
      if (served && typeof (v as Record<string, unknown>).entityType === 'string') connectors.add(connector)
      for (const [k, x] of Object.entries(v)) {
        // What an action sends (`values`, `input`) is data, not a source: an
        // `entityType` key in it (a publisher's legal entity type) names no
        // record type. Nor does an expression, whose value is known only when
        // the page runs.
        if (k === 'values' || k === 'input') continue
        if (k === 'entityType' && typeof x === 'string' && x) {
          if (!served && !x.includes('{{')) used.add(x)
        } else walk(x)
      }
    }
    try { walk(receiptOf(key)) } catch { continue }
    for (const type of used) {
      if (!declared.has(type)) {
        issues.push({ severity: 'error', code: 'ENTITY_UNDECLARED', path: `app/surfaces/${key}.receipt.json`, message: `uses entity type "${type}", which ${path} does not declare` })
      }
    }
    // A connector-served source names a connection of connections.json
    // (data-protocol §2.2); a name no connection carries — a typo, a removed
    // connection — would draw only its fallback, silently.
    for (const name of connectors) {
      if (connections && !connections.has(name)) {
        issues.push({ severity: 'error', code: 'CONNECTION_NOT_FOUND', path: `app/surfaces/${key}.receipt.json`, message: `a source's connector names "${name}", which app/definitions/connections.json does not declare (it declares: ${[...(connections ?? [])].map((n) => `"${n}"`).join(', ') || 'nothing'})` })
      }
    }
  }
  return issues
}

/**
 * The connection names of app/definitions/connections.json: none when it is
 * missing; undefined when it cannot be read (that is its own finding, so the
 * names are not judged against it).
 */
function connectionNamesOf(root: string): Set<string> | undefined {
  const file = join(root, 'app/definitions/connections.json')
  if (!existsSync(file)) return new Set()
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { connections?: unknown }
    if (!Array.isArray(raw?.connections)) return undefined
    const list: unknown[] = raw.connections
    return new Set(list.flatMap((c) => (isRecord(c) && typeof c['name'] === 'string' && c['name'] ? [c['name']] : [])))
  } catch {
    return undefined
  }
}

/** The members a `statusKeys` may name (data-protocol §4.2). */
export const STATUS_KEY_MEMBERS: readonly string[] = ['loading', 'progress', 'success', 'error', 'reason', 'fields', 'detail']

/**
 * STATUS_KEY_UNKNOWN (a warning): a form binding's or a `write` action's
 * `statusKeys` names a member the runtime never writes, so whatever the page
 * binds to that state key never changes. The usual one is 2.2's `message`,
 * gone in 3.0: the failure is a code in `reason`, and the page writes its own
 * words for it.
 */
export function checkStatusKeys(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  const issues: PackIssue[] = []
  const known = new Set(STATUS_KEY_MEMBERS)
  for (const key of surfaceKeys(root)) {
    let receipt: unknown
    try { receipt = receiptOf(key) } catch { continue }
    const path = `app/surfaces/${key}.receipt.json`
    const walk = (v: unknown, at: string): void => {
      if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}[${i}]`))
      if (!isObj(v)) return
      for (const [k, x] of Object.entries(v)) {
        if (k === 'statusKeys' && isObj(x)) {
          for (const member of Object.keys(x)) {
            if (known.has(member)) continue
            const hint = member === 'message'
              ? '; 3.0 has no message: bind reason (a code) and write the words in the page'
              : ''
            issues.push({
              severity: 'warning',
              code: 'STATUS_KEY_UNKNOWN',
              path,
              message: `${at ? `${at}.` : ''}statusKeys.${member} is never written (a statusKeys names ${STATUS_KEY_MEMBERS.join(', ')})${hint}`,
            })
          }
        } else walk(x, at ? `${at}.${k}` : k)
      }
    }
    walk(receipt, '')
  }
  return issues
}

/** Names the page scope already gives: the visitor's identity (`me`, `__auth`) and every `__…` key. */
const RESERVED_ROOT = /^(?:me|__.*)$/

/**
 * SOURCE_ID_RESERVED (an error): a data source may not take a name the page
 * scope already gives. `{{me.name}}` is the visitor (session-protocol
 * "Identity on the page"); a source called `me` would never be read.
 */
export function checkReservedSources(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  const issues: PackIssue[] = []
  for (const key of surfaceKeys(root)) {
    let receipt: unknown
    try { receipt = receiptOf(key) } catch { continue }
    const caps = (receipt as { capabilities?: unknown } | undefined)?.capabilities
    for (const cap of Array.isArray(caps) ? caps : []) {
      const sources = (cap as { config?: { dataSources?: unknown } } | null)?.config?.dataSources
      for (const source of Array.isArray(sources) ? sources : []) {
        const id = (source as { id?: unknown } | null)?.id
        if (typeof id === 'string' && RESERVED_ROOT.test(id)) {
          issues.push({ severity: 'error', code: 'SOURCE_ID_RESERVED', path: `app/surfaces/${key}.receipt.json`, message: `data source "${id}" takes a name the page scope already gives (me, __auth, __…); rename it` })
        }
      }
    }
  }
  return issues
}

/**
 * A `static` source's `staticData` is data: bound as written, never resolved
 * (data-protocol §2), so a `{{t('…')}}` or `{{today()}}` in it shows as
 * written (`STATIC_DATA_EXPRESSION`, warning). One finding per source, at
 * the first string that holds one.
 */
export function checkStaticData(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  const issues: PackIssue[] = []
  const firstExpression = (value: unknown, at: string): string | undefined => {
    if (typeof value === 'string') return value.includes('{{') ? at : undefined
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const found = firstExpression(value[i], `${at}[${i}]`)
        if (found) return found
      }
      return undefined
    }
    if (isObj(value)) {
      for (const [k, v] of Object.entries(value)) {
        const found = firstExpression(v, `${at}.${k}`)
        if (found) return found
      }
    }
    return undefined
  }
  for (const key of surfaceKeys(root)) {
    let receipt: unknown
    try { receipt = receiptOf(key) } catch { continue }
    const caps = (receipt as { capabilities?: unknown } | undefined)?.capabilities
    for (const cap of Array.isArray(caps) ? caps : []) {
      const sources = (cap as { config?: { dataSources?: unknown } } | null)?.config?.dataSources
      for (const source of Array.isArray(sources) ? sources : []) {
        if (!isObj(source) || source['kind'] !== 'static') continue
        const at = firstExpression(source['staticData'], 'staticData')
        if (!at) continue
        issues.push({
          severity: 'warning',
          code: 'STATIC_DATA_EXPRESSION',
          path: `app/surfaces/${key}.receipt.json`,
          message:
            `data source "${String(source['id'])}" holds a {{…}} at ${at}: a static source's data is bound as written, never resolved, so it shows as written. ` +
            `Write the words in the block's props, where {{t('…')}} is read, or as they stand (a page per language holds its own staticData)`,
        })
      }
    }
  }
  return issues
}

/**
 * An own-records list source that asks for no `limit` reads the host's
 * default page — 100 records — and no more (`SOURCE_LIMIT_DEFAULT`, info,
 * data-protocol §5.1). A tracker or a log outgrows it silently unless the page
 * says so: ask for a `limit` (at most 500), page with `pagination.page`, and
 * show `{{__hasMore.<id>}}`.
 */
export function checkSourceLimits(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  let declared: Set<string>
  try {
    declared = new Set(readEntities(root).map((e) => e.typeId))
  } catch {
    return []
  }
  if (declared.size === 0) return []
  const issues: PackIssue[] = []
  for (const key of surfaceKeys(root)) {
    let receipt: unknown
    try { receipt = receiptOf(key) } catch { continue }
    const caps = (receipt as { capabilities?: unknown } | undefined)?.capabilities
    // A source the page only writes to is never fetched (data-protocol): no list to cut off.
    const allSources = (Array.isArray(caps) ? caps : []).flatMap((cap) => {
      const s = (cap as { config?: { dataSources?: unknown } } | null)?.config?.dataSources
      return Array.isArray(s) ? s.filter((x): x is { id: string } => isObj(x) && typeof x['id'] === 'string') : []
    })
    const writeOnly = writeOnlySourceIds({
      blocks: Array.isArray((receipt as { blocks?: unknown } | undefined)?.blocks) ? ((receipt as { blocks: unknown[] }).blocks) : [],
      dataSources: allSources,
      capabilities: Array.isArray(caps) ? caps : [],
      behaviors: (Array.isArray(caps) ? caps : []).flatMap((cap) => {
        const b = (cap as { config?: { behaviors?: unknown } } | null)?.config?.behaviors
        return Array.isArray(b) ? b : []
      }),
    })
    for (const cap of Array.isArray(caps) ? caps : []) {
      const sources = (cap as { config?: { dataSources?: unknown } } | null)?.config?.dataSources
      for (const source of Array.isArray(sources) ? sources : []) {
        if (!isObj(source) || source['kind'] !== 'entity' || source['aggregate'] !== undefined) continue
        if (typeof source['id'] === 'string' && writeOnly.has(source['id'])) continue
        // One record by id (`recordId`) reads no page.
        if (source['recordId'] !== undefined) continue
        if (typeof source['connector'] === 'string' && source['connector']) continue
        const type = source['entityType']
        if (typeof type !== 'string' || !declared.has(type)) continue
        const query = isObj(source['query']) ? source['query'] : undefined
        const pagination = query && isObj(query['pagination']) ? query['pagination'] : undefined
        if (pagination && pagination['limit'] !== undefined && pagination['limit'] !== null && pagination['limit'] !== '') continue
        issues.push({
          severity: 'info',
          code: 'SOURCE_LIMIT_DEFAULT',
          path: `app/surfaces/${key}.receipt.json`,
          message:
            `data source "${String(source['id'])}" reads ${type} records with no query.pagination.limit, so the server answers its default page: ` +
            `the first 100 records and no more. Set a limit (at most 500), page with "pagination": { "limit": 50, "page": "{{state.page}}" }, ` +
            `and show {{__hasMore.${String(source['id'])}}} when there are more`,
        })
      }
    }
  }
  return issues
}

const normName = (s: string): string => s.toLowerCase().replace(/[\s_-]/g, '')

/**
 * Every model the app declares must be named by an `access` rule
 * (`ACCESS_RULE_MISSING`, an error).
 *
 * A host that publishes an app serves only what the rules grant: a model no
 * rule names is closed, and an app with no `access` block serves its pages and
 * no records. `pwf dev` is more forgiving (an app with no rule at all stays
 * open there), so without this check an author would find out only after
 * publishing. Public data needs an explicit `public` rule.
 */
export function checkAccess(root: string): PackIssue[] {
  const entities = readEntities(root)
  if (entities.length === 0) return []
  const path = 'app/definitions/auth.json'
  let auth: AuthDeclaration | undefined
  try {
    auth = readAuth(root)
  } catch {
    return [] // not valid JSON: reported by the pack validation
  }
  const rules = auth?.access.rules ?? []
  const named = new Set(rules.map((r) => normName(r.model)))
  const issues: PackIssue[] = []
  for (const e of entities) {
    if (named.has(normName(e.typeId)) || (e.displayName && named.has(normName(e.displayName)))) continue
    const where = rules.length === 0 ? `${path} has no access rules` : `no rule in ${path} access.rules names it`
    issues.push({
      severity: 'error',
      code: 'ACCESS_RULE_MISSING',
      path,
      message:
        `model "${e.typeId}" has no access rule (${where}), so a published app serves its records to nobody. ` +
        `Add one to access.rules, e.g. { "subject": "public", "model": "${e.typeId}", "rule": "read" } for public data, ` +
        `{ "subject": "member", "model": "${e.typeId}", "rule": "create, read own" } for each visitor's own records, or { "subject": "public", "model": "${e.typeId}", "rule": "none" } for a model no visitor may touch`,
    })
  }
  return issues
}

/**
 * A role that may create records of a model whose rules have a `match`, but
 * holds no `update` on it without `own` or `match`
 * (`ACCESS_CREATE_CANNOT_ASSIGN`, a warning).
 *
 * By design a matched field decides who reads the record, and only a role that
 * manages every record of the model (`update`, neither `own` nor `match`) may
 * set it to another person's value (definitions, "Who may set a matched
 * field"). Staff given `create` alone are refused every record they make for
 * someone else, and nothing said so before a visitor met the 403.
 */
export function checkAssignRights(root: string): PackIssue[] {
  let entities: ReturnType<typeof readEntities>
  let auth: AuthDeclaration | undefined
  try {
    entities = readEntities(root)
    auth = readAuth(root)
  } catch {
    return [] // not valid JSON: reported by the pack validation
  }
  const path = 'app/definitions/auth.json'
  const issues: PackIssue[] = []
  for (const e of entities) {
    for (const { role, fields } of rolesThatCannotAssign(e, auth)) {
      const named = fields.map((f) => `"${f}"`).join(', ')
      issues.push({
        severity: 'warning',
        code: 'ACCESS_CREATE_CANNOT_ASSIGN',
        path,
        message:
          `role "${role}" may create ${e.typeId} records but not assign them: a create that sets ${named} to someone else's value is refused (403 FORBIDDEN), ` +
          `as only a role with "update" on ${e.typeId} without "own" or "match" may assign a record. ` +
          `Give it one ({ "subject": "${role}", "model": "${e.typeId}", "rule": "update" }), or let it set ${named} only to its own value`,
      })
    }
  }
  return issues
}

/**
 * A page that lists records a visitor who is not signed in may not read, with
 * nothing that tells that visitor so (`SOURCE_NEEDS_SIGN_IN`, a warning).
 *
 * The build marks such an own-records source `requiresSession`
 * (host/session-sources.ts, the record host's own verdict), and signed out
 * the runtime settles it as the refusal: no rows. On an app that does not
 * require sign-in, a page that shows that source's rows renders an empty
 * list, and the visitor has no way to tell why. Not reported for a source
 * the page only writes through (a form bound to it), nor when the app
 * requires sign-in (the gate covers every page), when the page reads the source's refusal (`__errors.<id>`, `__errorCodes.<id>`,
 * `__status.<id>`), or when the visitor has a way in on the page: a door
 * (`auth.json` methods, or an issuer) and either the account control
 * (`navigation.json` `account`) or a block that fires `auth:signIn`.
 */
export function checkSignedOutSources(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  let entities: ReturnType<typeof readEntities>
  let auth: AuthDeclaration | undefined
  try {
    entities = readEntities(root)
    auth = readAuth(root)
  } catch {
    return [] // not valid JSON: reported by the pack validation
  }
  if (entities.length === 0 || auth?.required === true) return []
  const door = auth !== undefined && (auth.topology === 'external' ? auth.issuer !== undefined : auth.methods.length > 0 || (auth.providers ?? []).length > 0)
  const navigation = readJsonFile(join(root, 'app', 'definitions', 'navigation.json'))
  const layout = readJsonFile(join(root, 'app', 'layout.receipt.json'))
  const signInOn = (text: string): boolean => door && (isObj(navigation) && navigation['account'] !== undefined || text.includes('auth:signIn'))
  const layoutText = layout === undefined ? '' : JSON.stringify(layout)
  const issues: PackIssue[] = []
  for (const key of surfaceKeys(root)) {
    let receipt: Record<string, unknown> | undefined
    try { receipt = receiptOf(key) } catch { continue }
    if (!receipt) continue
    const marked = withSessionSources(receipt, entities, auth)
    const caps = Array.isArray(marked['capabilities']) ? marked['capabilities'] : []
    const sources = caps
      .flatMap((c: unknown) => (isObj(c) && isObj(c['config']) && Array.isArray(c['config']['dataSources']) ? c['config']['dataSources'] : []))
      .filter((s: unknown): s is Record<string, unknown> => isObj(s) && s['requiresSession'] === true && typeof s['id'] === 'string')
    if (sources.length === 0) continue
    const text = JSON.stringify(receipt['blocks'] ?? [])
    if (signInOn(text + layoutText)) continue
    for (const source of sources) {
      const id = String(source['id'])
      const name = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const refusal = new RegExp(String.raw`__(?:errors|errorCodes|status)(?:\.${name}\b|\[['"]${name}['"]\])`)
      if (refusal.test(text) || refusal.test(layoutText)) continue
      // Only a page that SHOWS the rows: a source a form only writes through
      // (a public request form beside a staff-only list) reads nothing signed out.
      const rows = new RegExp(String.raw`\{\{[^}]*(?<![\w.$])${name}\b`)
      if (!rows.test(text)) continue
      const type = String(source['entityType'])
      const readers = [
        ...new Set(
          (auth?.access.rules ?? [])
            .filter((r) => normName(r.model) === normName(type) && /\b(?:read|list)\b/.test(r.rule))
            .map((r) => r.subject)
        ),
      ]
      const who = readers.length > 0 ? `only ${readers.join(', ')} may read them (app/definitions/auth.json access)` : 'no access rule lets a visitor who is not signed in read them'
      issues.push({
        severity: 'warning',
        code: 'SOURCE_NEEDS_SIGN_IN',
        path: `app/surfaces/${key}.receipt.json`,
        message:
          `data source "${id}" reads ${type} records and ${who}, but the app does not require sign-in, ` +
          `${door ? 'the page shows no sign-in control' : 'the app has no way to sign in (auth.json names no method or issuer)'} ` +
          `and nothing on the page reads {{__errors.${id}}}: a visitor who is not signed in sees an empty page. ` +
          `Fix: ${door ? '' : 'give auth.json a way to sign in (methods, or an issuer), then '}` +
          `set "required": true in auth.json (every page asks for sign-in) or declare the account control (navigation.json "account"); ` +
          `or show a message when {{__errorCodes.${id}}} is set`,
      })
    }
  }
  return issues
}

/** An access rule that grants something only to a signed-in visitor: a `member` or role subject, an `own` rule, a `match` on the caller. */
function needsCaller(rule: AccessRuleDeclaration): boolean {
  const subject = rule.subject.trim()
  if (subject !== '' && subject !== 'public') return true
  return rule.match !== undefined || /\bown\b/i.test(rule.rule)
}

/**
 * The app's sign-in, judged from `app/definitions/auth.json` (warnings, unless said otherwise):
 *
 *  - `AUTH_NO_WAY_IN`: sign-in is required, or an access rule grants records
 *    to a signed-in visitor (`member`, a role, `own`, a `match` on the
 *    caller), but the `app` topology names no `methods`. Nobody can sign in,
 *    so those records reach nobody.
 *  - `AUTH_METHOD_INVALID` (error): `methods` is not a list, or names a way
 *    in that is not built in (`IDENTITY_METHODS`). A third-party sign-in is a
 *    `providers` entry.
 *  - `PROVIDER_INVALID` (error): a `providers` entry that is not a valid
 *    declaration (see `IdentityProviderSchema`): a missing address, a public
 *    client without PKCE, a secret written into the file, a duplicate id.
 *  - `REGISTRATION_UNSTATED`: a password door with no `registration`. The
 *    default (`registrationOf`: `closed` when sign-in is required, else
 *    `open`) decides who may make an account, and with `open` every `member`
 *    rule is open to whoever registers; the app should say which it means.
 */
export function checkSignIn(root: string): PackIssue[] {
  const path = 'app/definitions/auth.json'
  const raw = readJsonFile(join(root, path))
  // Absent, empty or not JSON: nothing to judge (a broken file is the pack validation's finding).
  const auth = authDeclarationOf(raw)
  if (!auth || !isObj(raw)) return []
  const issues: PackIssue[] = []
  const methods = raw['methods']
  const unknown = Array.isArray(methods) ? methods.filter((m) => !IdentityMethodSchema.safeParse(m).success) : []
  if ((methods !== undefined && !Array.isArray(methods)) || unknown.length > 0) {
    const builtIn = IDENTITY_METHODS.map((m) => `"${m}"`).join(', ')
    issues.push({
      severity: 'error',
      code: 'AUTH_METHOD_INVALID',
      path,
      message:
        (unknown.length > 0 ? `"methods" names ${unknown.map((m) => JSON.stringify(m)).join(', ')}, which the engine does not have` : '"methods" is not a list') +
        `: the built-in ways in are ${builtIn}. Sign-in at a third party is an entry of "providers" (OpenID Connect or OAuth 2.0: its "id", "label", "kind", "clientId" and addresses), not a method`,
    })
  }
  const declared: unknown[] = Array.isArray(raw['providers']) ? raw['providers'] : []
  const seen = new Set<string>()
  declared.forEach((entry, i) => {
    const parsed = IdentityProviderSchema.safeParse(entry)
    const id = isObj(entry) && typeof entry['id'] === 'string' ? entry['id'] : undefined
    const problems = parsed.success ? [] : parsed.error.issues.map((x) => `${x.path.join('.') || 'provider'}: ${x.message}`)
    if (id && seen.has(id)) problems.push(`id: "${id}" is declared twice`)
    if (id) seen.add(id)
    if (problems.length > 0) {
      issues.push({ severity: 'error', code: 'PROVIDER_INVALID', path, message: `providers[${i}]${id ? ` ("${id}")` : ''} is not a valid provider: ${problems.join('; ')}` })
    }
  })
  if (auth.topology === 'app' && auth.methods.length === 0 && (auth.providers ?? []).length === 0) {
    const callers = auth.access.rules.filter(needsCaller)
    if (auth.required || callers.length > 0) {
      const named = [...new Set(callers.map((r) => `"${r.subject}" ${r.model}: ${r.rule}${r.match ? ' (match)' : ''}`))]
      const why = auth.required
        ? 'sign-in is required ("required": true)'
        : `access rules give records only to signed-in visitors (${named.slice(0, 3).join('; ')}${named.length > 3 ? '; …' : ''})`
      issues.push({
        severity: 'warning',
        code: 'AUTH_NO_WAY_IN',
        path,
        message:
          `${why}, but "methods" names no way to sign in, so no visitor can ever be one of them. ` +
          `Add "methods": ["password"] (the app's own accounts, with "registration": "open", "invite" or "closed"), ` +
          `a declared "providers" entry (OpenID Connect or OAuth 2.0), or "topology": "external" with your own "issuer"`,
      })
    }
  }
  if (auth.topology === 'app' && auth.methods.includes('password') && raw['registration'] === undefined) {
    const fallback = auth.registration
    issues.push({
      severity: 'warning',
      code: 'REGISTRATION_UNSTATED',
      path,
      message:
        `the password door does not state "registration", so it is "${fallback}" by default` +
        (fallback === 'open'
          ? ' (sign-in is optional): anyone may make an account, and every "member" rule is open to them'
          : ' (sign-in is required): nobody may make an account of their own') +
        `. State it: "open" (anyone may register), "invite" (only with the owner's invitation) or "closed" (the owner adds every account)`,
    })
  }
  return issues
}

function readJsonFile(path: string): unknown {
  try {
    const text = readFileSync(path, 'utf8')
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown
  } catch {
    return undefined
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The runner's message ids this app can reach — the screens and labels the
 * runner draws for it, from what it declares:
 *
 *  - `notFound.*` unless `pwpack.json` `app.notFound` names its own page;
 *  - with a way in (`auth.json` methods, or an issuer): `auth.error.*` when a
 *    sign-in round trip can send the visitor back with `?auth_error=` (a
 *    provider method or an issuer; a password-only door never does), and the runner's own
 *    sign-in screen (`gate.*`) unless `app.signIn` names the app's — its
 *    password fields with a password method, one
 *    `gate.provider.<method>` per provider, `gate.noProvider` for a door of
 *    providers alone (the line drawn on a host that runs none of them),
 *    `gate.title` only when the plan
 *    has no title; the account control's `account.*` when `navigation.json`
 *    declares `account`, else the fallback pill (`pill.*`); `bridge.*` for an
 *    external issuer; `session.*` with a password method, whichever screen
 *    signs in (the app's own screen signs in through the runner's door too);
 *  - the renderer's `ui.retry` (a block whose module failed to load is a
 *    retry button) on every app with a page. Its `ui.loading` is never drawn
 *    by the runner, which paints at once.
 */
export function reachableMessageIds(root: string): string[] {
  const pwpack = readJsonFile(join(root, 'pwpack.json'))
  const app = isObj(pwpack) && isObj(pwpack['app']) ? pwpack['app'] : {}
  const plan = readJsonFile(join(root, 'app', 'plan.json'))
  const navigation = readJsonFile(join(root, 'app', 'definitions', 'navigation.json'))
  let auth: AuthDeclaration | undefined
  try {
    auth = readAuth(root)
  } catch {
    auth = undefined
  }
  const named = (v: unknown): boolean => typeof v === 'string' && v.length > 0
  const ids = new Set<string>()
  const all = (prefix: string): void => {
    for (const id of RUNNER_MESSAGE_IDS) if (id.startsWith(prefix)) ids.add(id)
  }
  if (!named(app['notFound'])) all('notFound.')
  // A way in: an issuer, or at least one method. An auth.json that only
  // carries access rules signs nobody in, so the runner draws none of these.
  const door = auth !== undefined && (auth.topology === 'external' ? auth.issuer !== undefined : auth.methods.length > 0 || (auth.providers ?? []).length > 0)
  if (auth && door) {
    const password = auth.topology === 'app' && auth.methods.includes('password')
    const providers = auth.providers ?? []
    // `?auth_error=` comes back from a provider or an issuer only.
    if (providers.length > 0 || auth.topology === 'external') all('auth.error.')
    // The password door's answers are the runner's to word whichever screen
    // asked: its own gate, or the app's sign-in screen through `auth:signIn`.
    if (password) all('session.')
    if (!named(app['signIn'])) {
      if (!(isObj(plan) && named(plan['title']))) ids.add('gate.title')
      // The wall's sentence only on the wall; the on-demand dialog has none.
      ids.add(auth.required ? 'gate.body' : 'gate.close')
      ids.add('gate.signIn')
      if (password) {
        for (const id of ['gate.email', 'gate.password'] as const) ids.add(id)
        // Sign-up is offered only by a door that takes anyone.
        if (auth.registration === 'open') {
          for (const id of ['gate.name', 'gate.register', 'gate.toRegister', 'gate.toSignIn'] as const) ids.add(id)
        }
      }
      if (password && providers.length > 0) ids.add('gate.or')
      // A door of providers alone, on a host that runs none of them (one that
      // ships no provider registration): the gate's one line says there is no way in yet.
      if (!password && auth.topology === 'app') ids.add('gate.noProvider')
    }
    const account = isObj(navigation) && isObj(navigation['account']) ? navigation['account'] : undefined
    if (account) {
      for (const id of ['account.signIn', 'account.signOut', 'account.greeting'] as const) ids.add(id)
      if (named(account['profileHref'])) ids.add('account.profile')
    } else if (!named(app['signIn'])) all('pill.')
    if (auth.topology === 'external') all('bridge.')
  }
  const pages = isObj(app) && Array.isArray(app['surfaceOrder']) && app['surfaceOrder'].length > 0
  const renderer: string[] = pages ? RENDERER_MESSAGE_IDS.filter((id) => id === 'ui.retry') : []
  return [...RUNNER_MESSAGE_IDS.filter((id) => ids.has(id)), ...renderer]
}

/**
 * The block types the runner injects `account` into (session-protocol §6):
 * `navigation.json` `account.placement` (one type or a list), when the app
 * has a way in — the same verdict as {@link reachableMessageIds}. A word a
 * block declares `when: "account"` is then read on every visit
 * (`placedBlockWords`): the account button's name, which the receipt never
 * sets because the receipt never sets `account`.
 */
export function injectedProps(root: string): (type: string) => readonly string[] {
  const navigation = readJsonFile(join(root, 'app', 'definitions', 'navigation.json'))
  const account = isObj(navigation) && isObj(navigation['account']) ? navigation['account'] : undefined
  if (!account) return () => []
  let auth: AuthDeclaration | undefined
  try {
    auth = readAuth(root)
  } catch {
    auth = undefined
  }
  const door = auth !== undefined && (auth.topology === 'external' ? auth.issuer !== undefined : auth.methods.length > 0 || (auth.providers ?? []).length > 0)
  if (!door) return () => []
  const placement = account['placement']
  const types = new Set((Array.isArray(placement) ? placement : [placement]).filter((t): t is string => typeof t === 'string'))
  return (type) => (types.has(type) ? ['account'] : [])
}

/**
 * MESSAGES_MISSING: the runner message ids this app can reach
 * ({@link reachableMessageIds}) that `plan.json` `messages` does not set — an
 * ERROR, whatever the app's language. The engine writes no visitor word
 * (3.0.1): the visitor reads nothing where each one goes, and a control is
 * named by the bare id.
 */
export function checkMessages(root: string, blockWords: readonly PlacedBlockWord[] = []): PackIssue[] {
  // A pack (no `app` member) is not opened as an app: no visitor reaches a
  // runner message through it, so it has none to set.
  const pwpack = readJsonFile(join(root, 'pwpack.json'))
  if (!isObj(pwpack) || !isObj(pwpack['app'])) return []
  const { unset, path: wordsPath } = messagesOf(root)
  const missing = reachableMessageIds(root).filter(unset)
  const blockIssues = blockWordsMissing(blockWords.filter((w) => unset(w.id)), wordsPath)
  if (missing.length === 0) return blockIssues
  return [
    ...blockIssues,
    {
      severity: 'error',
      code: 'MESSAGES_MISSING',
      path: wordsPath,
      message:
        `the app can show ${missing.length} runner message${missing.length === 1 ? '' : 's'} it does not set in messages, ` +
        `and the engine writes no words of its own, so the visitor reads nothing there: ${missing.join(', ')}`,
    },
  ]
}

/** The file that holds the app's messages (the default locale's, in an app with locales), and whether an id is not set there. */
export function messagesOf(root: string): { readonly path: string; readonly unset: (id: string) => boolean } {
  // An app with no plan sets no words: every id it can reach is missing.
  const plan = readJsonFile(join(root, 'app', 'plan.json'))
  // An app with locales keeps its words per locale (envelope §2.3): the
  // default locale's catalogue is the one every id must be in.
  const locales = localesOf(plan)
  const catalogueOf = (lang: string): Record<string, unknown> => {
    const doc = readJsonFile(join(root, 'app', 'messages', `${lang}.json`))
    return isObj(doc) ? doc : {}
  }
  const messages = locales ? catalogueOf(locales.defaultLocale) : isObj(plan) && isObj(plan['messages']) ? plan['messages'] : {}
  return {
    path: locales ? `app/messages/${locales.defaultLocale}.json` : 'app/plan.json',
    unset: (id) => !(typeof messages[id] === 'string' && messages[id] !== ''),
  }
}

/**
 * MESSAGES_MISSING for the `ui.*` words placed blocks read of their own
 * (their manifests' `definition.messages`) that the app does not set: one
 * finding, each word once, with the first block that reads it.
 */
function blockWordsMissing(words: readonly PlacedBlockWord[], path: string): PackIssue[] {
  if (words.length === 0) return []
  const byId = new Map<string, PlacedBlockWord[]>()
  for (const w of words) byId.set(w.id, [...(byId.get(w.id) ?? []), w])
  const listed = [...byId].map(([id, all]) => {
    const [first] = all as [PlacedBlockWord, ...PlacedBlockWord[]]
    const more = all.length > 1 ? ` and ${all.length - 1} more` : ''
    return `${id} (${first.atomId}, read by ${first.block} in ${first.path}${more})`
  })
  return [
    {
      severity: 'error',
      code: 'MESSAGES_MISSING',
      path,
      message:
        `placed blocks read ${byId.size} word${byId.size === 1 ? '' : 's'} of the app's that it does not set in messages, ` +
        `and the engine writes no words of its own, so the visitor (or a screen reader) reads nothing there: ${listed.join('; ')}`,
    },
  ]
}

/**
 * The app's icon (`app/definitions/appearance.json` `brand.favicon`): the
 * build's rule and words (`FAVICON_INVALID`, dev/favicon.ts).
 */
export function checkFavicon(root: string, pack: PackFolder): PackIssue[] {
  const appearance = readJsonFile(join(root, 'app', 'definitions', 'appearance.json'))
  const brand = isObj(appearance) ? appearance['brand'] : undefined
  const { problem } = faviconOf(isObj(brand) ? brand['favicon'] : undefined, pack.files)
  return problem ? [{ severity: 'error', code: 'FAVICON_INVALID', path: 'app/definitions/appearance.json', message: problem }] : []
}

/**
 * The app's font files whose metrics cannot be read (`FONT_METRICS_UNREADABLE`,
 * a warning, as `pwf build` gives it): their family is drawn with a plain
 * stand-in, and the text may move when the font arrives.
 */
export function checkFontMetrics(root: string, pack: PackFolder): PackIssue[] {
  const doc = readJsonFile(join(root, 'app', 'definitions', 'appearance.json'))
  if (!isObj(doc)) return []
  const config = appearanceConfigOf(doc) as Record<string, unknown> | undefined
  return fontAssetsOf(themeFontsOf(config), pack.files, bodyFontOf(config)).unreadable.map((u) => ({
    severity: 'warning',
    code: 'FONT_METRICS_UNREADABLE',
    path: u.src ?? 'app/definitions/appearance.json',
    message: unreadableMetricsMessage(u),
  }))
}

/** The app's theme values the build leaves out of its stylesheet (`THEME_VALUE_UNSAFE`, a warning, as `pwf build` gives it). */
export function checkThemeValues(root: string): PackIssue[] {
  const path = 'app/definitions/appearance.json'
  const doc = readJsonFile(join(root, ...path.split('/')))
  if (!isObj(doc)) return []
  return unsafeThemeValues(appearanceConfigOf(doc) as Record<string, unknown> | undefined).map((name) => ({ severity: 'warning', code: 'THEME_VALUE_UNSAFE', path, message: unsafeThemeValueMessage(name) }))
}

/**
 * The app's title template (`app/plan.json` `titleTemplate`, receipt §1.1),
 * read as `pwf build` reads it (`PLAN_TITLE_TEMPLATE_INVALID`): exactly one
 * `%s`, `%%` for a `%`, and no `{{…}}`.
 */
export function checkTitleTemplate(root: string): PackIssue[] {
  const diagnostics: AssembleDiagnostic[] = []
  titleTemplateOf(readJsonFile(join(root, 'app', 'plan.json')), diagnostics)
  return diagnostics.map(asIssue)
}

/**
 * The app's third-party scripts (`app/plan.json` `scripts`), checked as
 * `pwf build` checks them: the same PLAN_SCRIPT_INVALID findings, so a
 * script the build refuses does not pass `pwf validate`.
 */
export function checkPlanScripts(root: string): PackIssue[] {
  const diagnostics: AssembleDiagnostic[] = []
  planScriptsOf(readJsonFile(join(root, 'app', 'plan.json')), diagnostics)
  return diagnostics.map(asIssue)
}

/**
 * Block props in the folder's receipts (`app/surfaces/*.receipt.json`) that do not fit the blocks' manifests
 * (`BLOCK_PROP_UNKNOWN`, `BLOCK_PROP_ENUM`, `BLOCK_PROP_TYPE`,
 * `BLOCK_PROP_NOT_BINDABLE`, `BLOCK_PROP_SHAPE`, `BLOCK_PROP_WITH_CHILDREN`; warnings, as the
 * runtime renders them anyway). Block types resolve as `pwf dev` resolves them:
 * the app's own blocks first, then its pinned packs from `.pwf/packs/` in pin
 * order. A pack that is not cached contributes nothing (its pin is reported).
 */
export async function checkProps(root: string, identity: PackValidation['identity']): Promise<PackIssue[]> {
  return propIssues(await atomSources(root, identity))
}

/**
 * THEME_NOT_FOUND as the build reports it (dev/theme.ts): the app's appearance or
 * a served page's own names a theme neither the app nor its pinned packs (nor the
 * runner's presets) carry — after a pack upgrade that removed it, say. An error,
 * so `pwf validate` stops where the build would, and the author picks a theme on
 * purpose. Judged on what the build resolves: the app's appearance and each
 * served base page (a locale receipt wears its base page's; the layout's
 * `appearance` is not read). Not judged while a pinned pack could not be read:
 * its themes are unknown here, and its pin is already reported.
 */
export function checkThemeNames(loaded: LoadedSources): PackIssue[] {
  const { app, identity } = loaded
  if (!app || !identity?.app) return []
  if (loaded.packs.length !== (identity.packs ?? []).length) return []
  const themes: ThemeAtom[] = []
  for (const source of blockSourcesOf(loaded)) {
    for (const ref of source.atoms) {
      if (ref.kind !== 'ui-appearance') continue
      const theme = themeAtomOf(ref.id, jsonOf(source.folder, ref.relPath), source.label ?? 'app')
      if (theme) themes.push(theme)
    }
  }
  const issues: PackIssue[] = []
  const judge = (doc: unknown, path: string): void => {
    const config = isRecord(doc) ? appearanceConfigOf(doc) : undefined
    const use = config?.['use']
    if (typeof use !== 'string' || !use.trim()) return
    const missing = missingThemeMessage(use, themes)
    if (missing) issues.push({ severity: 'error', code: THEME_NOT_FOUND, message: missing, path })
  }
  judge(jsonOf(app.folder, 'app/definitions/appearance.json'), 'app/definitions/appearance.json')
  for (const key of servedPageKeys(identity.app).keys) {
    const path = `app/surfaces/${key}.receipt.json`
    const receipt = jsonOf(app.folder, path)
    if (isRecord(receipt) && receipt['appearance'] !== undefined) judge(receipt['appearance'], path)
  }
  return issues
}

/**
 * The paths each connection may be called on, judged as the build writes them
 * (dev/connection-paths.ts): a path the build cannot derive and the author did
 * not declare is an error naming the connection, an unused connection a warning.
 */
export function checkConnectionPaths(pack: PackFolder, sources: readonly BlockSource[]): PackIssue[] {
  // The same inputs the build reads: the connections without credential-like keys …
  // What the build refuses in the file itself (a name declared twice, origins
  // that are not origins) is reported here too: validate refuses what build does.
  const declared: AssembleDiagnostic[] = []
  const connections = buildConnections(jsonOf(pack, 'app/definitions/connections.json'), declared)?.connections ?? []
  const fileIssues: PackIssue[] = declared.map((d) => ({ severity: d.severity === 'error' ? 'error' : 'warning', code: d.code, message: d.message, ...(d.path ? { path: d.path } : {}) }))
  if (connections.length === 0) return fileIssues
  // … every page a visitor can be served (and its locale receipts), and the layout …
  const identity = jsonOf(pack, 'pwpack.json')
  const app = isRecord(identity) && isRecord(identity['app']) ? identity['app'] : {}
  // No surfaceOrder (an invalid identity, reported elsewhere): judge every receipt.
  const served = Array.isArray(app['surfaceOrder']) ? new Set(servedPageKeys(app as never).keys) : null
  const receipts = [...pack.files.keys()]
    .filter((p) => {
      const m = /^app\/surfaces\/([^/.]+)(?:\.[^/.]+)?\.receipt\.json$/.exec(p)
      return m !== null && (served === null || served.has(m[1]!))
    })
    .sort()
    .map((path) => ({ path, doc: jsonOf(pack, path) }))
  const layout = pack.files.has(LAYOUT_RECEIPT) ? { path: LAYOUT_RECEIPT, doc: jsonOf(pack, LAYOUT_RECEIPT) } : undefined
  // … and the same engine rule (connectionEngineOf): code when an engine source sits beside the manifest.
  const engineOf = (name: string, conn: Record<string, unknown>): ConnectionEngine | undefined => {
    const wanted = typeof conn['connector'] === 'string' ? conn['connector'] : name
    for (const source of sources) {
      for (const ref of source.atoms) {
        if (ref.kind !== 'connector' && ref.kind !== 'provider') continue
        const manifest = jsonOf(source.folder, ref.relPath)
        if (!isRecord(manifest) || manifest['connection'] !== wanted) continue
        const sibling = resolveSiblingEntry(ref.kind, ref.relPath)
        return connectionEngineOf(conn, { manifest, hasCode: Boolean(sibling && source.folder.files.has(sibling.enginePath)) })
      }
    }
    return connectionEngineOf(conn, undefined)
  }
  const found: AssembleDiagnostic[] = []
  withConnectionPaths(connections, receipts, layout, engineOf, found)
  return [...fileIssues, ...found.map((d): PackIssue => ({ severity: d.severity === 'error' ? 'error' : 'warning', code: d.code, message: d.message, ...(d.path ? { path: d.path } : {}) }))]
}

const LAYOUT_RECEIPT = 'app/layout.receipt.json'

/** A finding of the build's, as validation reports it. */
function asIssue(d: AssembleDiagnostic): PackIssue {
  return { severity: d.severity, code: d.code, message: d.message, ...(d.path ? { path: d.path } : {}) }
}

function propIssues(sources: readonly BlockSource[]): PackIssue[] {
  const app = sources[0]
  if (!app) return []
  const catalog = blockPropsCatalog(sources)
  return [...checkBlockProps(app.folder, catalog), ...checkDefaultCopy(app.folder, catalog), ...checkErrorsAsText(app.folder, catalog)]
}

/**
 * The folders atoms resolve from, as `pwf dev` resolves them: the app first,
 * then its pinned packs from `.pwf/packs/` in pin order (each labelled with
 * its cache path). Empty without an identity or a readable app.
 */
async function atomSources(root: string, identity: PackValidation['identity']): Promise<BlockSource[]> {
  if (!identity) return []
  const sources = await loadSources(root)
  if (!sources.app) return []
  return blockSourcesOf(sources)
}

export function blockSourcesOf(sources: LoadedSources): BlockSource[] {
  if (!sources.app) return []
  return [
    { folder: sources.app.folder, atoms: sources.app.validation.atoms },
    ...sources.packs.map((s) => ({ folder: s.folder, atoms: s.validation.atoms, label: s.label })),
  ]
}

/**
 * The pages `pwf build` serves, judged as it judges them: a block type that
 * neither the app nor a pinned pack defines (`UNKNOWN_BLOCK_TYPE`) and a block
 * id used twice on one page (`BLOCK_ID_DUPLICATE`), both errors, with the
 * build's own code and words (@pwfabric/pack `checkBlockTypes`,
 * `checkBlockIds`). Block types are not judged while a pinned pack could not
 * be read: its blocks are unknown here, and its pin is already reported.
 */
/**
 * Whether the engine performs the actions a block of `type` is given: a block
 * of the kit (Foundation, its Lit twin, Widgets) hands them to the runtime; a
 * block of the app's own, or of another pack, sends them itself. The app's
 * own atoms resolve first, then the packs in pin order.
 */
function kitPerforms(loaded: LoadedSources): (type: string) => boolean {
  const KIT = /^@pwpack\/(?:[^/]+\/)?(?:foundation|foundation-lit|widgets)$/
  const owner = new Map<string, boolean>()
  const sources = [...(loaded.app ? [{ id: '', atoms: loaded.app.validation.atoms }] : []), ...loaded.packs.map((p) => ({ id: p.id, atoms: p.validation.atoms }))]
  for (const s of sources) {
    for (const a of s.atoms) {
      if (a.kind !== 'block') continue
      const type = a.id.split('.').pop() as string
      if (!owner.has(type)) owner.set(type, KIT.test(s.id))
      if (!owner.has(a.id)) owner.set(a.id, KIT.test(s.id))
    }
  }
  return (type) => owner.get(type) ?? true
}

export function checkPages(loaded: LoadedSources): PackIssue[] {
  const { app, identity } = loaded
  if (!app || !identity?.app) return []
  const served = servedPages(loaded)
  const { pages, layout, layoutPath, problems } = served
  const issues: PackIssue[] = []
  for (const page of pages) issues.push(...checkBlockIds({ path: page.path, receipt: page.drawn }))
  issues.push(...checkPageData(pages, kitPerforms(loaded)))
  issues.push(...checkExpressionNames(served, blockPropsCatalog(blockSourcesOf(loaded))))
  for (const problem of problems) {
    if (problem.kind === 'source') issues.push({ severity: 'error', code: 'SOURCE_ID_DUPLICATE', path: problem.page.path, message: `${problem.message} (${layoutPath})` })
  }
  const allPacksRead = loaded.packs.length === (identity.packs ?? []).length
  if (allPacksRead) {
    const known = definedBlockTypes(blockSourcesOf(loaded))
    const judged: PageReceipt[] = layout ? [...pages, { key: 'layout', path: layoutPath, receipt: layout }] : pages
    issues.push(...checkBlockTypes(judged, (type) => type === PAGE_SLOT_TYPE || known.has(type)))
    // A type two blocks answer to by a short name is the build's error too.
    issues.push(...checkAmbiguousBlockTypes(judged, blockSourcesOf(loaded)))
  }
  return issues
}

/**
 * The app's host hook (`app/host.mjs`), compiled as `pwf build` compiles it
 * and never run: one that does not compile is `HOST_MODULE_INVALID`, after the
 * compiler's own findings, in the build's words.
 */
export async function checkHostModule(pack: PackFolder, cache: CompileCache = createCompileCache(null)): Promise<PackIssue[]> {
  const compiled = await compileHostModule(pack.files, cache)
  return (compiled?.diagnostics ?? []).map(asIssue)
}

/**
 * `validatePack` plus {@link checkApp} (what the build needs and judges with the same code),
 * {@link checkPins}, {@link checkPlanScripts}, {@link checkSeeds}, {@link checkEntities},
 * {@link checkAccess}, {@link checkPages}, {@link checkProps}, {@link checkHostModule} and the pack library's `checkRowFields`
 * (`FIELD_UNKNOWN` warnings: a receipt reading a row field its data source's rows
 * do not have; a connector-served source is known from the engine that serves
 * its connection, the app's own or a pinned pack's), as one result.
 */
export async function validateProject(root: string, pack: PackFolder, memo?: CheckMemo): Promise<PackValidation> {
  return (await validateLoaded(root, pack, memo)).result
}

async function validateLoaded(root: string, pack: PackFolder, memo?: CheckMemo): Promise<{ readonly result: PackValidation; readonly loaded: LoadedSources | null }> {
  const result = validatePack(pack)
  const receiptOf = receiptReader(root)
  const pinIssues = await checkPins(root, result.identity, memo?.pins)
  const loaded = result.identity ? await loadSources(root, memo?.packs) : null
  const sources = loaded ? blockSourcesOf(loaded) : []
  // A block a theme names may belong to a pack the folder requires but does
  // not pin here (a theme pack styling foundation's blocks): unknown names are
  // judged only when every required pack is read.
  const pinnedIds = new Set((loaded?.packs ?? []).map((p) => p.id))
  const requiredIds = (result.identity?.requires ?? []).map((r) => (typeof r === 'string' ? r : r.id))
  const themeNamesJudged = requiredIds.every((id) => pinnedIds.has(id))
  const fieldIssues = checkRowFields(pack, connectionFieldSets(pack, sources), blockPropsCatalog(sources))
  const patternIssues = await checkPatternProps(pack, sources.length > 0 ? sources : [{ folder: pack, atoms: result.atoms }], requiredIds, pinnedIds)
  const engineIssues: PackIssue[] = loaded
    ? engineRangeDiagnostics(loaded, engineVersion()).map(asIssue)
    : []
  // A folder that states an engine range and no runtime contract: still read, but the range is the old way to say it.
  if (result.identity?.engines?.pwfabric && result.identity.runtime === undefined) {
    engineIssues.push({
      severity: 'warning',
      code: 'RUNTIME_NOT_DECLARED',
      path: 'pwpack.json',
      message: `pwpack.json declares engines.pwfabric "${result.identity.engines.pwfabric}" and no runtime; add "runtime": "${RUNTIME_CONTRACT.split('.')[0]}" (the runtime contract the ${result.identity.app ? 'app' : 'pack'} is made for) and remove engines`,
    })
  }
  const hostIssues = result.identity?.app ? await checkHostModule(pack, memo?.compile) : []
  const appearanceDoc = readJsonFile(join(root, 'app', 'definitions', 'appearance.json'))
  const mixedShape = isRecord(appearanceDoc) ? mixedAppearanceShape(appearanceDoc) : undefined
  const shapeIssues: PackIssue[] = mixedShape ? [{ severity: 'error', code: 'APPEARANCE_SHAPE_MIXED', path: 'app/definitions/appearance.json', message: mixedShape }] : []
  const judged = loaded ? checkApp(loaded) : { diagnostics: [], used: [] }
  const appIssues = judged.diagnostics.map(asIssue)
  // The folder's own blocks and capabilities, and those the app uses of its packs: what stops the build.
  const subpathIssues = (
    await checkHostSubpaths([
      ...result.atoms.filter((a) => a.kind === 'block' || a.kind === 'capability').map((a) => ({ folder: pack, relPath: a.relPath, label: '' })),
      ...judged.used.filter((u) => u.source.origin === 'pack').map((u) => ({ folder: u.source.folder, relPath: u.relPath, label: u.source.label })),
    ])
  ).map(asIssue)
  // The entry that is no route stops the build (ENTRY_NOT_A_PAGE): the pack format's own warning of it would say it twice.
  const own = appIssues.some((i) => i.code === 'ENTRY_NOT_A_PAGE') ? result.issues.filter((i) => i.code !== 'APP_ENTRY_NOT_IN_ORDER') : result.issues
  const issues = [...own, ...appIssues, ...shapeIssues, ...pinIssues, ...checkRequiresAgainstPins(result.identity), ...checkCompanionImports(pack, result.atoms), ...subpathIssues, ...engineIssues, ...checkSeeds(root), ...checkEntities(root, receiptOf), ...checkAccess(root), ...checkAssignRights(root), ...checkSignIn(root), ...checkSignedOutSources(root, receiptOf), ...checkMessages(root, placedBlockWords(sources, injectedProps(root))), ...checkTitleTemplate(root), ...checkPlanScripts(root), ...checkFavicon(root, pack), ...checkFontMetrics(root, pack), ...checkThemeValues(root), ...checkReservedSources(root, receiptOf), ...checkSourceLimits(root, receiptOf), ...checkStaticData(root, receiptOf), ...checkRecordSources(root, receiptOf), ...checkStatusKeys(root, receiptOf), ...(loaded ? checkPages(loaded) : []), ...propIssues(sources), ...(loaded ? checkThemeBlocks(pack, sources, { judgeNames: themeNamesJudged }) : []), ...(loaded ? checkDarkPalette(pack, sources) : []), ...checkThemeReach(pack), ...(loaded ? checkConnectionPaths(pack, sources) : []), ...(loaded ? checkThemeNames(loaded) : []), ...(loaded ? wornThemeFontIssues(loaded).map(asIssue) : []), ...fieldIssues, ...patternIssues, ...hostIssues, ...(loaded ? checkLook(loaded) : [])]
  return { result: { ...result, issues, ok: !issues.some((i) => i.severity === 'error') }, loaded }
}

/**
 * Reads the folder at `root` and validates it. One that cannot be read (a
 * link in it, a name no pack may hold) is a finding like any other, with no
 * `pack`; what every command that judges a folder starts with. `loaded` is the
 * app and its packs as read here, for an assembly that follows.
 */
export async function validateFolder(root: string, memo?: CheckMemo): Promise<{ readonly result: PackValidation; readonly pack?: PackFolder; readonly loaded?: LoadedSources }> {
  let pack: PackFolder
  try {
    pack = await readProject(root)
  } catch (e) {
    if (!(e instanceof PackError)) throw e
    return { result: { ok: false, issues: [unreadableFinding(e, 'APP_UNREADABLE')], identity: null, layout: 'empty', atoms: [] } }
  }
  const { result, loaded } = await validateLoaded(root, pack, memo)
  return { result, pack, ...(loaded ? { loaded } : {}) }
}

const PATTERN_FILE = /^atoms\/patterns\/[^/]+\.json$/
const PATTERN_PROP_CODES = new Set(['BLOCK_PROP_UNKNOWN', 'BLOCK_PROP_ENUM', 'BLOCK_PROP_TYPE'])

/**
 * A pack's patterns judged as a page placing them would be: each snippet's
 * props against the blocks the pack and the packs it requires define
 * (BLOCK_PROP_UNKNOWN, _ENUM, _TYPE), so a wrong prop is found in the pack,
 * not later in an app. A required foundation the folder does not pin is
 * judged by the one shipped with pwf. A prop a placeholder fills is not
 * judged (the app's value is not known yet); a block type nobody here
 * defines is not judged either.
 */
async function checkPatternProps(pack: PackFolder, sources: readonly BlockSource[], requiredIds: readonly string[], pinnedIds: ReadonlySet<string>): Promise<PackIssue[]> {
  const paths = [...pack.files.keys()].filter((p) => PATTERN_FILE.test(p)).sort()
  if (paths.length === 0 || sources.length === 0) return []
  const all: BlockSource[] = [...sources]
  const bundled = bundledFoundationPath()
  if (requiredIds.includes(FOUNDATION_ID) && !pinnedIds.has(FOUNDATION_ID) && bundled) {
    try {
      const folder = await readPwpack(new Uint8Array(readFileSync(bundled)))
      all.push({ folder, atoms: validatePack(folder).atoms, label: 'the foundation shipped with pwf' })
    } catch {
      // Unreadable: those blocks stay unjudged, as an unpinned pack's are.
    }
  }
  const catalog = blockPropsCatalog(all)
  const issues: PackIssue[] = []
  for (const path of paths) {
    let pattern: unknown
    try { pattern = JSON.parse(new TextDecoder().decode(pack.files.get(path))) } catch { continue }
    if (!pattern || typeof pattern !== 'object') continue
    const p = pattern as { snippet?: unknown; placeholders?: unknown }
    const holes = new Set(p.placeholders && typeof p.placeholders === 'object' ? Object.keys(p.placeholders) : [])
    const fills = (v: unknown): boolean => typeof v === 'string' && [...holes].some((h) => v.includes(h))
    const strip = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(strip)
      if (!v || typeof v !== 'object') return v
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) {
        if (k === 'props' && x && typeof x === 'object' && !Array.isArray(x)) {
          out[k] = Object.fromEntries(Object.entries(x).filter(([, y]) => !fills(y) && !JSON.stringify(y ?? null).match(/\{\{[A-Z][A-Z0-9_]*\}\}/)).map(([n, y]) => [n, strip(y)]))
        } else out[k] = strip(x)
      }
      return out
    }
    const snippet = strip(p.snippet)
    const blocks = Array.isArray(snippet) ? snippet : [snippet]
    for (const i of checkReceiptBlockProps({ blocks }, catalog, path)) if (PATTERN_PROP_CODES.has(i.code)) issues.push(i)
  }
  return issues
}

// Printing lives in ./issues.ts (light: `guard` uses it); re-exported for the commands.
export { countLine, printIssues } from './issues.js'
