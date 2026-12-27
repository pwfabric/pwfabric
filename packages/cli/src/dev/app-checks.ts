/**
 * The checks of an app that need nothing compiled, written once for the two
 * that make them: `pwf build` (and `pwf dev`) while it assembles the app, and
 * `pwf validate`, which reports the same findings without building.
 *
 * Each reads what the build needs and pushes a finding for what it cannot
 * take, so a build never stops on something validate let pass.
 *
 * @module @pwfabric/cli/dev/app-checks
 */
import { addressTable, executionIdentityFaults, localesOf, PAGE_SLOT_TYPE, receiptPathOf } from '@pwfabric/contracts'
import { editPolicyProblems } from '@pwfabric/contracts/edit-policy'
import { atomManifestPath, blockTypeFirstUses, resolveBlockType, type PackFolder, type PageReceipt } from '@pwfabric/pack'
import { pathHref, pluralProblems } from '@pwfabric/runner'
import { claimNamespaces, usesCapability } from './capabilities.js'
import type { AssembleDiagnostic } from './diagnostics.js'
import { localeDocuments, orderedLocales, pageDocuments, publicOriginOf, servesAddress } from './documents.js'
import { servedPageKeys } from './envelope.js'
import { planFrameAncestorsOf, planHeadersOf, planRedirectsOf } from './plan-site.js'
import { isRecord, jsonOf, type LoadedSources, type SourcePack } from './sources.js'

const PLAN = 'app/plan.json'
const IDENTITY = 'pwpack.json'
const EDIT_POLICY = 'app/definitions/edit-policy.json'
/** The app's layout in its source. */
export const LAYOUT_FILE = 'app/layout.receipt.json'

/** A non-empty trimmed string member of `doc`, or undefined. */
export function textOf(doc: unknown, key: string): string | undefined {
  const v = isRecord(doc) ? doc[key] : undefined
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

// ── words ─────────────────────────────────────────────────────────────

/** A map of words as the runner reads it: an entry that is no text, or a plural it cannot pick, is MESSAGES_INVALID. */
function wordsOf(raw: Record<string, unknown>, path: string, notText: string, diagnostics: AssembleDiagnostic[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      diagnostics.push({ severity: 'error', code: 'MESSAGES_INVALID', message: `messages["${id}"] is not a string${notText}`, path })
      continue
    }
    out[id] = value
    // A plural the runner cannot pick is written as its text (envelope §2.1).
    for (const problem of pluralProblems(value)) diagnostics.push({ severity: 'error', code: 'MESSAGES_INVALID', message: `messages["${id}"]: ${problem}`, path })
  }
  return out
}

/**
 * `plan.json` `messages`: the app's words, a flat map from message id to
 * string (envelope §2). An entry that is not a string is dropped with an
 * error (MESSAGES_INVALID) — a nested object or a number would only ever
 * read the fallback, silently. Absent: undefined.
 */
export function messagesOf(plan: unknown, diagnostics: AssembleDiagnostic[]): Record<string, string> | undefined {
  const raw = isRecord(plan) ? plan['messages'] : undefined
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    diagnostics.push({ severity: 'error', code: 'MESSAGES_INVALID', message: 'messages must be an object from message id to string', path: PLAN })
    return undefined
  }
  return wordsOf(raw, PLAN, '; the runner reads its fallback', diagnostics)
}

/** One locale's catalogue (`app/messages/<lang>.json`), checked the same way; empty when absent. */
export function catalogueOf(folder: PackFolder, lang: string, diagnostics: AssembleDiagnostic[]): Record<string, string> {
  const path = `app/messages/${lang}.json`
  const raw = jsonOf(folder, path)
  return isRecord(raw) ? wordsOf(raw, path, '', diagnostics) : {}
}

// ── the plan's public address and picture ─────────────────────────────

/** Where the app is published (`plan.json` `origin`): scheme and host only, else ORIGIN_INVALID. */
export function planOriginOf(plan: unknown, diagnostics: AssembleDiagnostic[]): string | undefined {
  const declared = textOf(plan, 'origin')
  const origin = publicOriginOf(declared)
  if (declared !== undefined && (origin === undefined || new URL(declared).pathname.replace(/\/+$/, '') !== '')) {
    diagnostics.push({
      severity: 'error',
      code: 'ORIGIN_INVALID',
      message: `plan.json "origin" is "${declared}": it is the app's public origin, scheme and host only (https://example.com); the path the app is served under is the build's --base`,
      path: PLAN,
    })
  }
  return origin
}

/** The picture a link preview shows (`plan.json` `image`): an address or a file of the app, else IMAGE_INVALID. */
export function planImageOf(plan: unknown, files: ReadonlyMap<string, Uint8Array>, diagnostics: AssembleDiagnostic[]): string | undefined {
  const image = textOf(plan, 'image')
  if (image !== undefined && !/^https?:\/\//i.test(image) && !files.has(image.replace(/^\.?\//, ''))) {
    diagnostics.push({
      severity: 'error',
      code: 'IMAGE_INVALID',
      message: `plan.json "image" is "${image}": it is an http(s) address or a file of the app (media/<file>), and the app has no such file`,
      path: PLAN,
    })
  }
  return image
}

// ── pages ─────────────────────────────────────────────────────────────

/** ENTRY_NOT_A_PAGE: the page the app opens on is not one of its routes. */
export function checkEntry(app: { readonly entry: string; readonly surfaceOrder: readonly string[] }): AssembleDiagnostic[] {
  if (app.surfaceOrder.includes(app.entry)) return []
  return [{ severity: 'error', code: 'ENTRY_NOT_A_PAGE', message: `app.entry "${app.entry}" is not in app.surfaceOrder`, path: IDENTITY }]
}

/** A receipt or the layout as read: the document, or RECEIPT_INVALID for one that is not an object with `blocks`. */
export function receiptOf(value: unknown, path: string, diagnostics: AssembleDiagnostic[]): Record<string, unknown> | undefined {
  if (!(value instanceof Error) && isRecord(value) && Array.isArray(value['blocks'])) return value
  diagnostics.push({
    severity: 'error',
    code: 'RECEIPT_INVALID',
    message: value instanceof Error ? `not JSON: ${value.message}` : `a ${path === LAYOUT_FILE ? 'layout' : 'receipt'} is an object with a "blocks" array`,
    path,
  })
  return undefined
}

/** EDIT_POLICY_INVALID for each thing wrong with the app's edit policy; none when it declares none. */
export function checkEditPolicy(doc: unknown): AssembleDiagnostic[] {
  if (doc === undefined) return []
  return editPolicyProblems(doc).map((message) => ({ severity: 'error', code: 'EDIT_POLICY_INVALID', message, path: EDIT_POLICY }))
}

// ── what the execution contract takes ─────────────────────────────────

/** A block or capability the app uses, and the folder it comes from. */
export interface UsedAtom {
  /** What a finding calls it: `block type "note"`, `capability "dates"`. */
  readonly name: string
  readonly atomId: string
  readonly relPath: string
  readonly source: Pick<SourcePack, 'origin' | 'id' | 'version'>
}

/** A {@link UsedAtom} with the folder it was read from. */
export interface UsedSourceAtom extends UsedAtom {
  readonly source: SourcePack
}

const ID_FORM = 'lower-case letters, digits, ".", "_" and "-", as "my-app" or "@scope/my-app"'
const VERSION_FORM = 'three numbers, as "0.1.0"'

/**
 * EXECUTION_BLOCKED for what keeps a used block or capability from running:
 * the execution contract takes it only under an app id, a pack id, a pack
 * version and an atom id of the right form. Each cause is said once, where it
 * is written: an app id with a space stops every block, and no block is to
 * blame for it.
 */
export function checkExecutionIdentity(app: Pick<SourcePack, 'id'>, used: readonly UsedAtom[]): AssembleDiagnostic[] {
  const causes = new Map<string, { message: string; path: string; stops: string[] }>()
  const blame = (message: string, path: string, name: string): void => {
    const cause = causes.get(message) ?? { message, path, stops: [] }
    if (!cause.stops.includes(name)) cause.stops.push(name)
    causes.set(message, cause)
  }
  for (const { name, atomId, relPath, source } of used) {
    const own = source.origin === 'app'
    const whose = own ? 'the app' : `the pinned pack ${source.id}@${source.version}`
    const faults = new Set(executionIdentityFaults({ appId: app.id, packId: source.id, packVersion: source.version, atomId }))
    if (faults.has('appId')) blame(`the app's id "${app.id}" is not one the build can run blocks under: write "id" in ${ID_FORM}`, IDENTITY, name)
    if (faults.has('packId') && !own) blame(`${whose}: its id is not one the build can run blocks of; a pack's id is ${ID_FORM}`, IDENTITY, name)
    if (faults.has('packVersion')) {
      blame(own ? `the app's version "${source.version}" is not one the build can run the app's own blocks under: write "version" as ${VERSION_FORM}` : `${whose}: its version is not one the build can run blocks of; a pack's version is ${VERSION_FORM}`, IDENTITY, name)
    }
    if (faults.has('atomId')) blame(`${name} (${relPath} of ${whose}) has the id "${atomId}", which the build cannot run: an id is its folder names in lower-case letters, digits, ".", "_" and "-", starting with a letter`, own ? relPath : IDENTITY, name)
  }
  return [...causes.values()].map(({ message, path, stops }) => {
    const others = stops.length > 4 ? `, and ${stops.length - 4} more` : ''
    return { severity: 'error', code: 'EXECUTION_BLOCKED', path, message: message.startsWith(stops[0] as string) ? message : `${message} (it stops ${stops.slice(0, 4).join(', ')}${others})` }
  })
}

/** The text of every JSON document under `app/`: where an app names the capabilities and icons it uses. */
export function appTextOf(folder: PackFolder): string {
  return [...folder.files].filter(([p]) => p.startsWith('app/') && p.endsWith('.json')).map(([, b]) => new TextDecoder().decode(b)).join('\n')
}

/** The blocks the receipts place and the capabilities the app calls, found without compiling, as the build finds them. */
function usedAtomsOf(loaded: LoadedSources, app: SourcePack, receipts: readonly PageReceipt[], diagnostics: AssembleDiagnostic[]): UsedSourceAtom[] {
  const atoms = [app, ...loaded.packs].flatMap((source) =>
    source.validation.atoms
      .filter((ref) => ref.kind === 'block' || ref.kind === 'capability')
      .map((ref) => {
        const manifest = jsonOf(source.folder, atomManifestPath(ref))
        return { kind: ref.kind, id: ref.id, atomId: ref.id, relPath: ref.relPath, source, ...(isRecord(manifest) ? { manifest } : {}) }
      })
  )
  const { claimed, problems } = claimNamespaces(atoms)
  // Within one folder it is the pack validation's finding.
  for (const p of problems) if (p.earlier && p.earlier.source !== p.atom.source) diagnostics.push(p.diagnostic)
  const text = appTextOf(app.folder)
  const used: UsedSourceAtom[] = [...claimed].filter(([namespace]) => usesCapability(text, namespace)).map(([namespace, atom]) => ({ ...atom, name: `capability "${namespace}"` }))
  const blocks = atoms.filter((a) => a.kind === 'block').map((atom) => ({ atom, id: atom.id, ...(atom.manifest ? { manifest: atom.manifest } : {}) }))
  for (const [type] of blockTypeFirstUses(receipts)) {
    const hit = type === PAGE_SLOT_TYPE ? undefined : resolveBlockType(type, blocks)
    if (hit && !('ambiguous' in hit)) used.push({ ...hit.atom, name: `block type "${type}"` })
  }
  return used
}

/**
 * The plan's redirects, against the addresses the app serves
 * (PLAN_REDIRECT_INVALID). The router is chosen at the build (`--router`), so
 * only what every build serves is an error here: the entry (`/`) and the
 * engine's folders. A page's own address is a document under path routing and
 * none under hash routing, where a redirect from it keeps an old link
 * (pwapp-format §2.6): that is a note, unless the target is a hash route, and
 * the build that routes by path refuses it.
 */
function checkRedirects(folder: PackFolder, identity: NonNullable<NonNullable<LoadedSources['identity']>['app']>, plan: unknown, diagnostics: AssembleDiagnostic[]): void {
  const always = new Set(['index.html'])
  const redirects = planRedirectsOf(plan, diagnostics, (from) => servesAddress(always, from) || /^\/+(?:assets|blocks|engines|pwpack|shims|capabilities)\//.test(from))
  if (redirects.length === 0) return
  const { entry, surfaceOrder } = identity
  const { notFoundKey } = servedPageKeys(identity)
  const input = { byPath: true, entry, routes: surfaceOrder, ...(notFoundKey !== undefined ? { notFound: notFoundKey } : {}), base: '/' }
  const locales = localesOf(plan)
  const pathOf = (key: string): Readonly<Record<string, string>> | undefined => receiptPathOf(jsonOf(folder, `app/surfaces/${key}.receipt.json`))
  const documents = locales
    ? localeDocuments(input, orderedLocales(locales), addressTable(locales, [...new Set(surfaceOrder)], entry, pathOf).addresses)
    : pageDocuments({ ...input, toHref: pathHref('/', entry) })
  const byPath = new Set(documents.map((d) => d.file))
  for (const { from, to } of redirects) {
    if (from.endsWith('*') || to.startsWith('/#') || !servesAddress(byPath, from)) continue
    diagnostics.push({
      severity: 'info',
      code: 'PLAN_REDIRECT_INVALID',
      message: `the redirect from ${from} works only when the app routes by hash: built with --router path, ${from} is an address the app serves, and the build refuses it`,
      path: PLAN,
    })
  }
}

/**
 * Everything above for one app, as `pwf validate` reports it, and the blocks
 * and capabilities it uses, for the checks that read their code. What only a
 * build can tell is not here: whether the code compiles, whether a file it
 * writes clashes with one of the plan's headers, redirects or public files,
 * and what follows from the router it is built with.
 */
export function checkApp(loaded: LoadedSources): { readonly diagnostics: readonly AssembleDiagnostic[]; readonly used: readonly UsedSourceAtom[] } {
  const { app, identity } = loaded
  if (!app || !identity?.app) return { diagnostics: [], used: [] }
  const out: AssembleDiagnostic[] = []
  const plan = jsonOf(app.folder, PLAN)
  const locales = localesOf(plan)?.locales ?? []
  out.push(...checkEntry(identity.app))
  const receipts: PageReceipt[] = []
  const read = (key: string, path: string, findings: AssembleDiagnostic[]): void => {
    const value = jsonOf(app.folder, path)
    // Absent, or not JSON: the pack validation's finding.
    if (value === undefined || value instanceof Error) return
    const receipt = receiptOf(value, path, findings)
    if (receipt) receipts.push({ key, path, receipt })
  }
  for (const key of servedPageKeys(identity.app).keys) {
    read(key, `app/surfaces/${key}.receipt.json`, out)
    for (const lang of locales) read(key, `app/surfaces/${key}.${lang}.receipt.json`, out)
  }
  // A layout that is none is the pack validation's finding (APP_LAYOUT_SLOT).
  read('layout', LAYOUT_FILE, [])
  messagesOf(plan, out)
  for (const lang of locales) catalogueOf(app.folder, lang, out)
  planOriginOf(plan, out)
  planImageOf(plan, app.folder.files, out)
  planHeadersOf(plan, out)
  planFrameAncestorsOf(plan, out)
  checkRedirects(app.folder, identity.app, plan, out)
  const policy = jsonOf(app.folder, EDIT_POLICY)
  if (!(policy instanceof Error)) out.push(...checkEditPolicy(policy))
  const used = usedAtomsOf(loaded, app, receipts, out)
  out.push(...checkExecutionIdentity(app, used))
  return { diagnostics: out, used }
}
