/**
 * The look and accessibility findings `pwf validate` reports in REPORT MODE:
 * every one is a warning, so none of them fails a validation or a build yet.
 *
 *   THEME_CONTRAST_TEXT     a text pair of a theme the app wears is under its line
 *   THEME_CONTRAST_CONTROL  a control edge, focus ring or selected fill is under 3:1
 *   IMAGE_ALT_MISSING       a placed picture with no alt prop at all that is not declared decorative (alt: "" is decorative)
 *   ICON_UNKNOWN            an icon name neither the app's icons nor the icon set carry (drawn as a circle),
 *                           written, or bound to rows the app ships ({{item.icon}} over static or content rows)
 *   ICON_UNCHECKED          (info) an icon name bound to data validate cannot read: the field is named
 *   APP_ICON_INVALID        an app/icons/<name>.svg had unsafe content removed, or is not drawn like the set
 *   APP_ICON_UNUSED         (info) an app/icons/<name>.svg no page names
 *   SKIP_LINK_MISSING       a page with a navigation bar before its content and no working skip link
 *   MAIN_LANDMARK_MISSING   a page with a navigation bar and no block that is its main landmark
 *   HEADING_STRUCTURE       two level-1 headings on a page, or a skipped level
 *   FRAME_ORIGIN_UNKNOWN    an embed whose address gives no host for the policy's frame-src: the frame stays empty
 *   PATTERN_INVALID         (an ERROR, the one here) a field's `pattern` the browser cannot
 *                           compile with the v flag: it drops it and the field never errs
 *
 * Each rule judges only what it knows statically: a `{{…}}` value, a block
 * shown on a condition, a type no source defines are left alone.
 */
import {
  DEFAULT_APPEARANCE_THEME,
  layoutSlotProblems,
  localesOf,
  mergeSurfaceThemes,
  resolveAppearanceMode,
  resolveDarkTheme,
  themeContrastFindings,
  type SurfaceTheme,
  type ThemeContrastFinding,
} from '@pwfabric/contracts'
import { assemblePage, THEME_PRESETS } from '@pwfabric/runner'
import {
  blockPropDescriptors,
  isBinding,
  mediaDeclarations,
  namedBlocksOf,
  appIconsOf,
  resolveBlockType,
  walkReceiptBlocks,
  type BlockPropDescriptor,
  type BlockSource,
  type PackIssue,
  type PageReceipt,
} from '@pwfabric/pack'
import { servedPageKeys } from '../../dev/envelope.js'
import { addressShape, originOf } from '../../dev/csp.js'
import { APP_ICON_UNUSED, appIconFindings } from '../../dev/app-icons.js'
import { isRecord, jsonOf, type LoadedSources } from '../../dev/sources.js'
import {
  appearanceConfigOf,
  mergeGroups,
  namedThemeOf,
  resolveAppearance,
  resolvePageAppearance,
  resolveThemeBases,
  themeAtomOf,
  type ThemeAtom,
} from '../../dev/theme.js'
import type { AssembleDiagnostic } from '../../dev/diagnostics.js'

export const THEME_CONTRAST_TEXT = 'THEME_CONTRAST_TEXT'
export const THEME_CONTRAST_CONTROL = 'THEME_CONTRAST_CONTROL'
export const IMAGE_ALT_MISSING = 'IMAGE_ALT_MISSING'
export const ICON_UNKNOWN = 'ICON_UNKNOWN'
export const ICON_UNCHECKED = 'ICON_UNCHECKED'
export const SKIP_LINK_MISSING = 'SKIP_LINK_MISSING'
export const MAIN_LANDMARK_MISSING = 'MAIN_LANDMARK_MISSING'
export const HEADING_STRUCTURE = 'HEADING_STRUCTURE'
export const PATTERN_INVALID = 'PATTERN_INVALID'
export const FRAME_ORIGIN_UNKNOWN = 'FRAME_ORIGIN_UNKNOWN'

const APPEARANCE = 'app/definitions/appearance.json'
const LAYOUT_RECEIPT = 'app/layout.receipt.json'

// ── pages ──────────────────────────────────────────────────────────

/** One served page: its receipt as written and as drawn in the layout. */
export interface ServedPage extends PageReceipt {
  /** The receipt as the visitor gets it: drawn in the layout, when the app has one. */
  readonly drawn: unknown
}

export interface ServedPages {
  readonly pages: ServedPage[]
  /** The layout receipt, when it is a usable one (receipt §4). */
  readonly layout: Record<string, unknown> | undefined
  readonly layoutPath: string
  /** Problems drawing a page in the layout. */
  readonly problems: { page: ServedPage; kind: string; message: string }[]
}

/**
 * The pages `pwf build` serves — each `surfaceOrder` page (with the not-found
 * and sign-in pages) and its receipt per locale — each drawn in the layout as
 * the runner draws it.
 */
export function servedPages(loaded: LoadedSources): ServedPages {
  const { app, identity } = loaded
  const empty: ServedPages = { pages: [], layout: undefined, layoutPath: LAYOUT_RECEIPT, problems: [] }
  if (!app || !identity?.app) return empty
  const raw: PageReceipt[] = []
  for (const key of servedPageKeys(identity.app).keys) {
    const path = `app/surfaces/${key}.receipt.json`
    const receipt = jsonOf(app.folder, path)
    // A missing or unreadable receipt is the pack validation's finding.
    if (isRecord(receipt) && Array.isArray(receipt['blocks'])) raw.push({ key, path, receipt })
    // ...and its receipt for each locale that has one (envelope §2.3), judged the same way.
    for (const lang of localesOf(jsonOf(app.folder, 'app/plan.json'))?.locales ?? []) {
      const own = `app/surfaces/${key}.${lang}.receipt.json`
      const doc = jsonOf(app.folder, own)
      if (isRecord(doc) && Array.isArray(doc['blocks'])) raw.push({ key, path: own, receipt: doc })
    }
  }
  // The layout (receipt §4), when it is one: each page is judged as drawn in it.
  const layoutDoc = jsonOf(app.folder, LAYOUT_RECEIPT)
  const layout = isRecord(layoutDoc) && Array.isArray(layoutDoc['blocks']) && layoutSlotProblems(layoutDoc).length === 0 ? layoutDoc : undefined
  type Receipt = Parameters<typeof assemblePage>[1]
  const pages: ServedPage[] = []
  const problems: ServedPages['problems'] = []
  for (const page of raw) {
    const drawn = layout
      ? assemblePage(layout as unknown as Receipt, page.receipt as unknown as Receipt, { key: page.key, entry: identity.app.entry })
      : { receipt: page.receipt, problems: [] }
    const served: ServedPage = { ...page, drawn: drawn.receipt }
    pages.push(served)
    for (const p of drawn.problems) problems.push({ page: served, kind: p.kind, message: p.message })
  }
  return { pages, layout, layoutPath: LAYOUT_RECEIPT, problems }
}

// ── theme contrast ────────────────────────────────────────────────

/** The neutrals the cascade never moves: measured as written. */
const AS_WRITTEN = new Set(['text', 'textMuted'])

/**
 * THEME_CONTRAST_TEXT / THEME_CONTRAST_CONTROL for one resolved appearance
 * configuration: its light palette (unless it is dark only) and its dark one
 * (unless it is light only), with the extended pairs
 * (`themeContrastFindings(…, { extended: true })`). Text pairs (status inks
 * included) are THEME_CONTRAST_TEXT; the focus ring, the control edge and a
 * selected fill against its unselected neighbour are THEME_CONTRAST_CONTROL.
 */
export function themeContrastIssues(config: Record<string, unknown> | undefined, path: string, wearer: string): PackIssue[] {
  const cfg = withPreset(config ?? {})
  const { policy, contrast } = resolveAppearanceMode(cfg)
  const light = mergeSurfaceThemes(DEFAULT_APPEARANCE_THEME, cfg['theme'] as SurfaceTheme | undefined)
  const modes: [string, SurfaceTheme][] = []
  if (policy !== 'dark') modes.push(['light', light])
  if (policy !== 'light') modes.push(['dark', resolveDarkTheme(light, cfg['darkTheme'] as SurfaceTheme | undefined)])
  const issues: PackIssue[] = []
  for (const [mode, theme] of modes) {
    for (const f of themeContrastFindings(theme, { extended: true, contrast })) {
      issues.push({
        severity: 'warning',
        code: f.kind === 'text' ? THEME_CONTRAST_TEXT : THEME_CONTRAST_CONTROL,
        path,
        message: contrastMessage(f, mode, wearer),
      })
    }
  }
  return issues
}

function contrastMessage(f: ThemeContrastFinding, mode: string, wearer: string): string {
  const [fg, bg] = f.pair
  const what = f.kind === 'text' ? 'text' : f.group === 'selection' ? 'a selected item' : fg === 'focus.ringColor' ? 'the focus ring' : 'a control edge'
  const written = AS_WRITTEN.has(fg) ? `; ${fg} is measured as written (the cascade does not push it), so change it in the theme` : ''
  return `${wearer}, ${mode}: ${fg} on ${bg} is ${f.ratio}:1 (${f.foreground} on ${f.background}), ${what} needs ${f.min}:1${written}`
}

/** A configuration that names a runner preset no pack carries wears the preset (appearance-ref.ts). */
function withPreset(config: Record<string, unknown>): Record<string, unknown> {
  const use = config['use']
  if (typeof use !== 'string' || !use.trim()) return config
  const name = use.trim()
  const preset = THEME_PRESETS[name] ?? THEME_PRESETS[`theme-${name.replace(/^(appearance|theme)-/, '')}`]
  if (!preset) return config
  return { ...config, theme: mergeGroups(preset as Record<string, unknown>, config['theme']) }
}

/**
 * The contrast of every palette the app wears, resolved as `pwf build`
 * resolves it: the app's appearance (its `use` theme with its bases, its own
 * overrides) and each served page's own appearance. Not judged while a pinned
 * pack could not be read (its themes are unknown here).
 */
export function checkThemeContrast(loaded: LoadedSources): PackIssue[] {
  const { app, identity } = loaded
  if (!app || !identity?.app) return []
  if (loaded.packs.length !== (identity.packs ?? []).length) return []
  const own: ThemeAtom[] = []
  for (const source of [app, ...loaded.packs]) {
    for (const ref of source.validation.atoms) {
      if (ref.kind !== 'ui-appearance') continue
      const theme = themeAtomOf(ref.id, jsonOf(source.folder, ref.relPath), source.label || source.id)
      if (theme) own.push(theme)
    }
  }
  const scratch: AssembleDiagnostic[] = [] // the build's own findings; reported elsewhere
  const themes = resolveThemeBases(own, scratch)
  const doc = jsonOf(app.folder, APPEARANCE)
  if (doc instanceof Error) return []
  const config = appearanceConfigOf(resolveAppearance(doc, themes, scratch))
  const used = isRecord(doc) ? appearanceConfigOf(doc)?.['use'] : undefined
  const issues = themeContrastIssues(config, APPEARANCE, typeof used === 'string' && used.trim() ? `the app's theme (${used.trim()})` : `the app's theme`)
  const appTheme = { config, theme: namedThemeOf(doc, themes) }
  for (const key of servedPageKeys(identity.app).keys) {
    const path = `app/surfaces/${key}.receipt.json`
    const receipt = jsonOf(app.folder, path)
    if (!isRecord(receipt) || receipt['appearance'] === undefined) continue
    const page = resolvePageAppearance(receipt['appearance'], appTheme, themes, scratch, path)
    if (page.wears === 'own') issues.push(...themeContrastIssues(page.config, path, `page "${key}"'s own theme`))
  }
  return issues
}

// ── blocks on pages ───────────────────────────────────────────────

/** What the receipt rules read about the app and its packs. */
export interface LookContext {
  /** The manifest of the block a receipt `type` names, or undefined (unknown or ambiguous). */
  readonly manifestOf: (type: string) => Record<string, unknown> | undefined
  /** The icon names the app draws (app/icons) and the icon sets carry; undefined: neither has one (nothing judged). */
  readonly icons?: ReadonlySet<string>
  /** Whether the picture at `src` (or the slot it fills) is declared decorative. */
  readonly decorative: (src: string | undefined, slot: { pageKey: string; blockId: string; prop: string }) => boolean
  /** Whether a media declaration fills this slot when the receipt leaves it empty. */
  readonly slotFilled: (slot: { pageKey: string; blockId: string; prop: string }) => boolean
  /**
   * The rows a data source binds, when the app ships them: a `static`
   * source's `staticData`, an own-records `entity` source's records in
   * `app/content/<type>.json`. Undefined: not known here.
   */
  readonly rowsOf?: (source: Record<string, unknown>) => readonly unknown[] | undefined
}

const propsOf = (node: Record<string, unknown>): Record<string, unknown> => (isRecord(node['props']) ? node['props'] : {})
const declared = (manifest: Record<string, unknown> | undefined): BlockPropDescriptor[] => blockPropDescriptors(manifest) ?? []
const declares = (manifest: Record<string, unknown> | undefined, name: string): BlockPropDescriptor | undefined => declared(manifest).find((p) => p.name === name)
const manifestName = (manifest: Record<string, unknown> | undefined): string | undefined => (typeof manifest?.['name'] === 'string' ? manifest['name'] : undefined)
const typeOf = (node: Record<string, unknown>): string | undefined => (typeof node['type'] === 'string' ? node['type'] : undefined)
const idOf = (node: Record<string, unknown>): string | undefined => (typeof node['id'] === 'string' && node['id'] ? node['id'] : undefined)
const where = (node: Record<string, unknown>, at: string): string => (idOf(node) ? `block "${idOf(node)}"` : at)

/** An icon name as the icon sets spell them: lower-case words joined by hyphens. A glyph or an emoji is no name. */
const ICON_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** The props a block takes an icon name in, beyond the icon block's `name`: members of a declared prop, at any depth. */
const ICON_KEYS = new Set(['icon', 'iconDefault'])
/** Icon-name props the bundled set does not judge (a field's affix draws its own few glyphs), read only for use. */
const AFFIX_KEYS = new Set(['leadingIcon', 'trailingIcon'])

/**
 * Every icon name a receipt's blocks take: the icon block's `name`, every
 * `icon` / `iconDefault` member and `iconMap` value inside a prop the block
 * declares (a bar's `items[].icon`, a table's `columns[].icon`), and a
 * field's `leadingIcon` / `trailingIcon` (`judged: false`: its own glyphs).
 */
function forEachIconName(
  receipt: unknown,
  ctx: LookContext,
  use: (value: unknown, prop: string, node: Record<string, unknown>, at: string, type: string, judged: boolean) => void
): void {
  walkReceiptBlocks(receipt, (node, at) => {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    if (!manifest || !type) return
    const props = propsOf(node)
    if (manifestName(manifest) === 'icon' && declares(manifest, 'name')) use(props['name'], 'name', node, at, type, true)
    for (const d of declared(manifest)) {
      const visit = (v: unknown, at2: string, key: string): void => {
        if (Array.isArray(v)) return v.forEach((x, i) => visit(x, `${at2}[${i}]`, key))
        if (!isRecord(v)) {
          if (ICON_KEYS.has(key)) use(v, at2, node, at, type, true)
          else if (AFFIX_KEYS.has(key)) use(v, at2, node, at, type, false)
          return
        }
        if (key === 'iconMap') {
          for (const [mk, mv] of Object.entries(v)) use(mv, `${at2}.${mk}`, node, at, type, true)
          return
        }
        for (const [k, x] of Object.entries(v)) visit(x, `${at2}.${k}`, k)
      }
      if (d.name in props) visit(props[d.name], d.name, d.name)
    }
  })
}

/**
 * ICON_UNKNOWN: an icon name neither the app's own icons (app/icons) nor the
 * icon sets carry, where blocks take an icon name (see {@link forEachIconName}).
 * The block draws an empty circle in its place.
 */
export function checkIcons(receipt: unknown, path: string, ctx: LookContext): PackIssue[] {
  const icons = ctx.icons
  if (!icons) return []
  const issues: PackIssue[] = []
  const scopes = repeatScopes(receipt)
  const sources = new Map(receiptSources(receipt).map((s) => [s['id'] as string, s]))
  forEachIconName(receipt, ctx, (value, prop, node, at, type, judged) => {
    if (!judged || typeof value !== 'string') return
    if (isBinding(value)) {
      issues.push(...boundIconFindings(value, prop, node, at, type, scopes.get(node), sources, icons, path, ctx))
      return
    }
    if (!ICON_NAME.test(value) || icons.has(value)) return
    issues.push({ severity: 'warning', code: ICON_UNKNOWN, path, message: `${where(node, at)} (${type}) ${prop}: no icon is called "${value}"${nearIcon(value, icons)}, so an empty circle is drawn; draw it as app/icons/${value}.svg if the set has none that fits` })
  })
  return issues
}

/** `{{item.<field>}}` and nothing else: the field of the repeated row an icon name is read from. */
const ITEM_FIELD = /^\s*\{\{\s*item\.([A-Za-z_$][\w$]*)\s*\}\}\s*$/
/** `{{src}}` (or `{{src.slice(…)}}`): a repeat over a source's rows. */
const WHOLE_SOURCE = /^\s*\{\{\s*([A-Za-z_$][\w$]*)(?:\.slice\([^()]*\))?\s*\}\}\s*$/

/** The receipt's data sources (`platform/persistence` `config.dataSources`). */
function receiptSources(receipt: unknown): Record<string, unknown>[] {
  if (!isRecord(receipt) || !Array.isArray(receipt['capabilities'])) return []
  const out: Record<string, unknown>[] = []
  for (const cap of receipt['capabilities']) {
    if (!isRecord(cap) || !isRecord(cap['config']) || !Array.isArray(cap['config']['dataSources'])) continue
    for (const s of cap['config']['dataSources']) if (isRecord(s) && typeof s['id'] === 'string') out.push(s)
  }
  return out
}

/** For every block inside a `repeat` over a source (`{{src}}`), that source's id: what `item` is a row of there. */
function repeatScopes(receipt: unknown): Map<Record<string, unknown>, string | undefined> {
  const scopes = new Map<Record<string, unknown>, string | undefined>()
  const walk = (node: unknown, scope: string | undefined): void => {
    if (!isRecord(node)) return
    scopes.set(node, scope)
    const repeat = node['repeat']
    const inner = typeof repeat === 'string' && repeat.trim() ? WHOLE_SOURCE.exec(repeat)?.[1] : scope
    const children = node['children']
    if (Array.isArray(children)) for (const c of children) walk(c, inner)
  }
  if (isRecord(receipt) && Array.isArray(receipt['blocks'])) for (const b of receipt['blocks']) walk(b, undefined)
  return scopes
}

/**
 * An icon name bound to data. `{{item.<field>}}` in a repeat over rows the
 * app ships (a static source, its own records in app/content): each distinct
 * value is judged as a written name would be (ICON_UNKNOWN). Anything else
 * cannot be read here: one ICON_UNCHECKED (info) names the field, so the
 * author knows the values must be icon names (a bound `{{item.icon}}` drew
 * empty circles nothing reported).
 */
function boundIconFindings(
  value: string,
  prop: string,
  node: Record<string, unknown>,
  at: string,
  type: string,
  scope: string | undefined,
  sources: ReadonlyMap<string, Record<string, unknown>>,
  icons: ReadonlySet<string>,
  path: string,
  ctx: LookContext
): PackIssue[] {
  const who = `${where(node, at)} (${type}) ${prop}`
  const field = ITEM_FIELD.exec(value)?.[1]
  const source = scope !== undefined ? sources.get(scope) : undefined
  const rows = field !== undefined && source ? ctx.rowsOf?.(source) : undefined
  if (field === undefined || scope === undefined || rows === undefined) {
    const from = field !== undefined && scope !== undefined ? `field "${field}" of source "${scope}"` : `${value.trim()}`
    return [{ severity: 'info', code: ICON_UNCHECKED, path, message: `${who}: the icon name comes from ${from}, which validate cannot read; each value must be an icon name the app's icons or the icon set carry, or an empty circle is drawn` }]
  }
  const issues: PackIssue[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const v = isRecord(row) ? row[field] : undefined
    if (typeof v !== 'string' || v === '' || seen.has(v)) continue
    seen.add(v)
    if (ICON_NAME.test(v) && icons.has(v)) continue
    issues.push({ severity: 'warning', code: ICON_UNKNOWN, path, message: `${who}: field "${field}" of source "${scope}" holds "${v}", and no icon is called that${nearIcon(v, icons)}, so an empty circle is drawn for that row; use an icon name, or draw it as app/icons/<name>.svg` })
  }
  return issues
}

/** The icon names the receipts name, and whether any names one by a {{…}} value (then no icon is known unused). */
function iconNamesUsed(receipts: readonly unknown[], ctx: LookContext): { names: Set<string>; bound: boolean } {
  const names = new Set<string>()
  let bound = false
  for (const receipt of receipts) {
    forEachIconName(receipt, ctx, (value) => {
      if (typeof value !== 'string') return
      if (isBinding(value)) bound = true
      else names.add(value)
    })
  }
  return { names, bound }
}

/**
 * The app's own icons (app/icons/<name>.svg): APP_ICON_INVALID for a file
 * whose unsafe content was removed or that is not drawn like the set (see
 * dev/app-icons.ts), and APP_ICON_UNUSED (info) for an icon no page or the
 * layout names. Unused is not judged when a page names an icon by a {{…}}
 * value: the data may name it.
 */
export function checkAppIcons(loaded: LoadedSources, receipts: readonly unknown[], ctx: LookContext): PackIssue[] {
  if (!loaded.app) return []
  const read = appIconsOf(loaded.app.folder.files)
  const issues: PackIssue[] = appIconFindings(read).map((d) => ({ severity: d.severity, code: d.code, message: d.message, ...(d.path ? { path: d.path } : {}) }) as PackIssue)
  const drawn = read.files.filter((f) => !f.skipped)
  if (drawn.length === 0) return issues
  const used = iconNamesUsed(receipts, ctx)
  if (used.bound) return issues
  for (const f of drawn) {
    if (!used.names.has(f.name)) issues.push({ severity: 'info', code: APP_ICON_UNUSED, path: f.path, message: `no page names the icon "${f.name}"; place it (an icon block's name, a button's icon, a bar item's icon) or remove the file` })
  }
  return issues
}

function nearIcon(name: string, icons: ReadonlySet<string>): string {
  const head = name.split('-')[0] as string
  const near = [...icons].filter((i) => i.startsWith(head) || i.includes(name) || name.includes(i)).sort().slice(0, 3)
  return near.length ? ` (did you mean ${near.map((n) => `"${n}"`).join(', ')}?)` : ''
}

/** `pwpack/media/a.webp`, `/media/a.webp`, `./pwpack/media/a.webp` → `media/a.webp`. */
export function mediaPathOf(src: string): string {
  return src.trim().replace(/^\.?\//, '').replace(/^pwpack\//, '')
}

/** A src that draws a picture: not empty, not the platform placeholder. */
const isPicture = (src: unknown): src is string => typeof src === 'string' && src.trim() !== '' && !/pw-placeholder:/.test(src)

/**
 * IMAGE_ALT_MISSING: a block that draws a picture from `src` and names it
 * with `alt` (its manifest declares both, and no `name` it could be named by
 * instead, as an avatar is) shows a picture with no alt, and the picture is
 * not declared decorative (an explicit `alt: ""` on the placed block, or
 * `app/media/<key>.json` `decorative: true`, which `pwf media add
 * --decorative` writes). A `{{…}}` alt is not known here and
 * is not judged; neither is a `{{…}}` src, nor an empty one (the block draws
 * its empty slot) unless a media declaration fills it.
 */
export function checkImageAlts(receipt: unknown, path: string, pageKey: string, ctx: LookContext): PackIssue[] {
  const issues: PackIssue[] = []
  walkReceiptBlocks(receipt, (node, at) => {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    if (!manifest || !declares(manifest, 'src') || !declares(manifest, 'alt') || declares(manifest, 'name')) return
    const props = propsOf(node)
    const src = props['src']
    const slot = { pageKey, blockId: idOf(node) ?? '', prop: 'src' }
    if (isBinding(src)) return
    const drawn = isPicture(src) || (slot.blockId !== '' && ctx.slotFilled(slot))
    if (!drawn) return
    // An `alt` the page wrote says it: words, or exactly `""` (the HTML way to
    // mark a picture decorative). No `alt`, or only spaces, is reported.
    const alt = props['alt']
    if (alt === '' && Object.prototype.hasOwnProperty.call(props, 'alt')) return
    if (isBinding(alt) || (typeof alt === 'string' && alt.trim() !== '')) return
    if (ctx.decorative(isPicture(src) ? src : undefined, slot)) return
    issues.push({
      severity: 'warning',
      code: IMAGE_ALT_MISSING,
      path,
      message: `${where(node, at)} (${type}) shows ${isPicture(src) ? `"${src.length > 60 ? `${src.slice(0, 57)}…` : src}"` : 'a declared picture'} with no alt: write what it shows in alt, or mark it decorative with alt: \"\" (or \`pwf media add <file> --decorative\`)`,
    })
  })
  return issues
}

/** The blocks that draw their `src` in a frame, by their manifest's name. */
const FRAMING_BLOCKS = new Set(['embed', 'iframe'])

/**
 * FRAME_ORIGIN_UNKNOWN: a block that frames its `src` (an `embed`) with an
 * address whose host is not written: the whole address is an expression
 * (`{{state.url}}`), or its host is (`https://{{state.tenant}}.example.net`).
 * The build's policy allows a frame only from a host it can read (`frame-src`),
 * so the browser refuses the frame and the visitor sees an empty box. An
 * address with its host written and an expression after it is read, with or
 * without spaces inside the braces.
 */
export function checkFrameOrigins(receipt: unknown, path: string, ctx: LookContext): PackIssue[] {
  const issues: PackIssue[] = []
  walkReceiptBlocks(receipt, (node, at) => {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    const name = manifestName(manifest)
    if (!name || !FRAMING_BLOCKS.has(name) || !declares(manifest, 'src')) return
    const src = propsOf(node)['src']
    if (typeof src !== 'string' || !src.includes('{{')) return
    const shape = addressShape(src)
    if (/^https?:\/\//i.test(shape) && originOf(shape)) return
    issues.push({
      severity: 'warning',
      code: FRAME_ORIGIN_UNKNOWN,
      path,
      message: `${where(node, at)} (${type}) frames "${src.length > 60 ? `${src.slice(0, 57)}…` : src}", whose host is known only when the page runs: the app's policy has no frame-src for it, and the browser leaves the frame empty. Write the host in the address and bind only the rest (https://www.example.com/embed/{{state.id}})`,
    })
  })
  return issues
}

/** A block drawn only on a condition: a `visibleWhen` / `if`, a `repeat`, or a breakpoint list. */
function isConditional(node: Record<string, unknown>): boolean {
  if (node['visibleWhen'] !== undefined || node['if'] !== undefined || node['repeat'] !== undefined) return true
  const layout = node['layout']
  return isRecord(layout) && (layout['showOn'] !== undefined || layout['hideOn'] !== undefined)
}

/** Blocks in document order, each with whether it (or an ancestor) is drawn only on a condition. */
function blocksInOrder(receipt: unknown): { node: Record<string, unknown>; at: string; conditional: boolean }[] {
  const out: { node: Record<string, unknown>; at: string; conditional: boolean }[] = []
  const walk = (node: unknown, at: string, inherited: boolean): void => {
    if (!isRecord(node)) return
    const conditional = inherited || isConditional(node)
    out.push({ node, at, conditional })
    const children = node['children']
    if (Array.isArray(children)) children.forEach((c, i) => walk(c, `${at}.children[${i}]`, conditional))
  }
  if (isRecord(receipt) && Array.isArray(receipt['blocks'])) receipt['blocks'].forEach((b, i) => walk(b, `blocks[${i}]`, false))
  return out
}

/** Whether a manifest's `level` prop takes heading levels (`h1`…`h6`, by its schema or its default): a heading block. */
function headingLevelProp(manifest: Record<string, unknown> | undefined): BlockPropDescriptor | undefined {
  const d = declares(manifest, 'level')
  if (!d) return undefined
  return JSON.stringify(d.jsonSchema ?? {}).includes('"h1"') || (typeof d.default === 'string' && /^h[1-6]$/.test(d.default)) ? d : undefined
}

/** The level a heading block draws, or undefined when it is not known here (a binding). */
function headingLevel(value: unknown, fallback: unknown): number | undefined {
  if (isBinding(value)) return undefined
  const read = (v: unknown): number | undefined => {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 6) return v
    if (typeof v === 'string' && /^h[1-6]$/.test(v)) return Number(v.slice(1))
    return undefined
  }
  // An empty or unknown level is the block's default (the heading block's own rule).
  return read(value) ?? read(fallback)
}

/**
 * HEADING_STRUCTURE: among a page's heading blocks (a block whose `level`
 * takes h1–h6), in document order and as drawn in the layout, more than one
 * level-1 heading, or a level skipped on the way down (h2 → h4). Only
 * headings whose level is known count, and only those drawn on every visit:
 * a heading under a condition, a repeat or a breakpoint list is left out of
 * the h1 count and breaks the chain (the next one is not judged against it).
 * Headings other blocks draw of their own (a card's title) are not seen.
 */
export function checkHeadings(drawn: unknown, path: string, ctx: LookContext): PackIssue[] {
  const issues: PackIssue[] = []
  const h1s: string[] = []
  let prev: { level: number; who: string } | undefined
  for (const { node, at, conditional } of blocksInOrder(drawn)) {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    const prop = headingLevelProp(manifest)
    if (!prop) continue
    const fallback = prop.default ?? (isRecord(manifest?.['definition']) && isRecord((manifest['definition'] as Record<string, unknown>)['defaultProps']) ? ((manifest['definition'] as Record<string, unknown>)['defaultProps'] as Record<string, unknown>)['level'] : undefined)
    const level = headingLevel(propsOf(node)['level'], fallback)
    const who = where(node, at)
    if (level === undefined || conditional) {
      prev = undefined
      continue
    }
    if (level === 1) h1s.push(who)
    if (prev && level > prev.level + 1) {
      issues.push({ severity: 'warning', code: HEADING_STRUCTURE, path, message: `${who} is a level-${level} heading after ${prev.who} (level ${prev.level}): level ${prev.level + 1} is skipped; a screen reader's outline jumps there` })
    }
    prev = { level, who }
  }
  if (h1s.length > 1) {
    issues.unshift({ severity: 'warning', code: HEADING_STRUCTURE, path, message: `the page has ${h1s.length} level-1 headings (${h1s.join(', ')}): a page has one h1, its title; make the others h2` })
  }
  return issues
}

const SKIP_ID = /^[A-Za-z][A-Za-z0-9_-]*$/
/** The bars that draw a page's navigation and, unless their pack gives them `skipTo`, no skip link. */
const NO_SKIP_BARS = new Set(['bottom-bar', 'app-rail'])

/** Breakpoint lists that leave the bar out on the narrowest screen. */
function hiddenOnPhone(node: Record<string, unknown>): boolean {
  const layout = node['layout']
  if (!isRecord(layout)) return false
  const showOn = layout['showOn']
  const hideOn = layout['hideOn']
  return (Array.isArray(showOn) && !showOn.includes('xs')) || (Array.isArray(hideOn) && hideOn.includes('xs'))
}

/** How a bar is named in a finding: its id, else its kind. */
const barName = (node: Record<string, unknown>): string => where(node, `the ${typeOf(node) ?? 'bar'}`)

/** Why a bar with no `skipTo` of its own draws no skip link, and what to do. */
function noSkipFix(b: { node: Record<string, unknown>; name: string }): string {
  if (b.name === 'bottom-bar') return `${barName(b.node)} (bottom-bar) comes before the page in keyboard order; place it after the main landmark, as the bottom-bar frames do, and it needs none`
  return `${barName(b.node)} (${b.name}) draws no skip link in this foundation; foundation 3.5.0's app rail draws one with skipTo: update the foundation pack, or put a link to "#<main id>" before it (a skip link of the page's own)`
}

/**
 * SKIP_LINK_MISSING and MAIN_LANDMARK_MISSING for one page as drawn.
 *
 * Skip link: judged only on a page that draws a navigation bar BEFORE its
 * main landmark in keyboard order — a block that declares `skipTo` (the
 * navbar, foundation 3.5.0's app rail), or a bottom bar / an older app rail.
 * A bar after the page (a bottom bar, as the bottom-bar frames place it)
 * comes after the content in keyboard order: nothing to skip. Missing when
 * no bar with a skip link is there; broken when `skipTo` is not an id or
 * names a block the page does not have; partial when the bar that carries it
 * is left out on the narrowest screen while a bar with none stands in for it.
 *
 * A SKIP LINK OF THE PAGE'S OWN counts as well: a block whose `href` is
 * `#<id>`, drawn before the first bar and before the main landmark — a link
 * block first in the layout, shown when focused. The runner moves focus to
 * the element an in-page link names (router `jumpToAnchor`), so it works as
 * the navbar's does, and an app with no menu needs no link-less navbar.
 *
 * Main landmark: no block of the page has `landmark: "main"`.
 *
 * Both are judged only on a page that draws a navigation bar (a shell): a
 * page of content alone, such as a new app's starter page, is left alone.
 */
export function checkLandmarks(drawn: unknown, path: string, ctx: LookContext): PackIssue[] {
  const issues: PackIssue[] = []
  const blocks = blocksInOrder(drawn)
  const ids = new Set(blocks.map((b) => idOf(b.node)).filter((id): id is string => id !== undefined))
  const skipBars: Record<string, unknown>[] = []
  const otherBars: { node: Record<string, unknown>; name: string }[] = []
  /** Skip links of the page's own: `href: "#<id>"` before any bar and the main landmark. */
  const ownSkips: Record<string, unknown>[] = []
  let main = false
  let bars = 0
  for (const { node } of blocks) {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    if (propsOf(node)['landmark'] === 'main') main = true
    const href = propsOf(node)['href']
    if (!main && bars === 0 && typeof href === 'string' && /^#./.test(href)) ownSkips.push(node)
    if (!manifest) continue
    const name = manifestName(manifest)
    const isBar = declares(manifest, 'skipTo') || (name !== undefined && NO_SKIP_BARS.has(name))
    if (!isBar) continue
    bars += 1
    // After the main landmark: the visitor reaches the page first.
    if (main) continue
    if (declares(manifest, 'skipTo')) skipBars.push(node)
    else otherBars.push({ node, name: name as string })
  }
  // Judged only where the page has a frame: a page with no navigation bar is not a shell.
  if (bars === 0) return issues
  if (!main) {
    issues.push({ severity: 'warning', code: MAIN_LANDMARK_MISSING, path, message: `the page has navigation but no block of it is its main landmark: set "landmark": "main" on the box that holds the page's content (the layout's page box, when the app has a layout), so a screen reader can jump to it and the skip link has a target` })
  }
  // Every bar comes after the page: nothing to skip.
  if (skipBars.length === 0 && otherBars.length === 0) return issues
  const withSkip = skipBars.filter((n) => typeof propsOf(n)['skipTo'] === 'string' && propsOf(n)['skipTo'] !== '')
  if (withSkip.length === 0 && ownSkips.length > 0) {
    // The page's own skip link: it goes somewhere the page has, or it is said where it goes wrong.
    if (ownSkips.some((n) => ids.has((propsOf(n)['href'] as string).slice(1)))) return issues
    const first = ownSkips[0] as Record<string, unknown>
    issues.push({ severity: 'warning', code: SKIP_LINK_MISSING, path, message: `${where(first, 'the link')} links to "${propsOf(first)['href'] as string}", which no block of the page has: the skip link goes nowhere; link to the main landmark's id` })
    return issues
  }
  if (withSkip.length === 0) {
    const named = [...skipBars.map((n) => `${barName(n)} (${typeOf(n)})`), ...otherBars.map((b) => `${barName(b.node)} (${b.name})`)]
    const fix = skipBars.length > 0 ? `set skipTo on ${barName(skipBars[0] as Record<string, unknown>)} to the id of the main landmark` : otherBars.map(noSkipFix).join('; ')
    issues.push({ severity: 'warning', code: SKIP_LINK_MISSING, path, message: `the page's navigation (${named.join(', ')}) offers no "skip to content" link, so a keyboard user tabs through it on every page: ${fix}` })
    return issues
  }
  for (const bar of withSkip) {
    const target = propsOf(bar)['skipTo'] as string
    if (!SKIP_ID.test(target)) {
      issues.push({ severity: 'warning', code: SKIP_LINK_MISSING, path, message: `${barName(bar)} skipTo "${target}" is not an id (a letter, then letters, digits, - or _), so no skip link is drawn` })
    } else if (!ids.has(target)) {
      issues.push({ severity: 'warning', code: SKIP_LINK_MISSING, path, message: `${barName(bar)} skipTo names "${target}", which no block of the page has: the skip link goes nowhere; name the main landmark's id` })
    }
  }
  if (otherBars.length > 0 && withSkip.every(hiddenOnPhone)) {
    issues.push({ severity: 'warning', code: SKIP_LINK_MISSING, path, message: `on the narrowest screen the page's navigation is ${otherBars.map((b) => `${barName(b.node)} (${b.name})`).join(', ')}, which draws no skip link, and the bar that carries one is hidden there: ${otherBars.map(noSkipFix).join('; ')}` })
  }
  return issues
}

/**
 * PATTERN_INVALID: a `pattern` a placed block declares, written (not bound),
 * that is no regular expression under the `v` flag. HTML compiles a field's
 * pattern as `^(?:<pattern>)$` with `v`; one that does not compile is
 * IGNORED — no error, the field accepts anything, and its `patternMessage`
 * never shows. `v` is stricter than `u`: `-`, `(`, `)`, `[`, `{`,
 * `}`, `/` and `|` inside a class must be escaped (`[\w.+\-]`). An error:
 * the check the author asked for is silently gone.
 */
export function checkPatterns(receipt: unknown, path: string, ctx: LookContext): PackIssue[] {
  const issues: PackIssue[] = []
  walkReceiptBlocks(receipt, (node, at) => {
    const type = typeOf(node)
    const manifest = type ? ctx.manifestOf(type) : undefined
    if (!manifest || !declares(manifest, 'pattern')) return
    const pattern = propsOf(node)['pattern']
    if (typeof pattern !== 'string' || pattern === '' || isBinding(pattern)) return
    try {
      new RegExp(`^(?:${pattern})$`, 'v')
    } catch (err) {
      const why = err instanceof Error ? err.message.replace(/^Invalid regular expression: \/.*\/v: /, '') : String(err)
      issues.push({ severity: 'error', code: PATTERN_INVALID, path, message: `${where(node, at)} (${type}) pattern "${pattern}" is not a valid pattern for a browser (${why}): the browser ignores it, so the field accepts anything and never shows its error; inside [ ] escape - ( ) [ ] { } / | with a backslash, e.g. [\\w.+\\-]` })
    }
  })
  return issues
}

// ── wiring ────────────────────────────────────────────────────────

function blockSourcesOf(loaded: LoadedSources): BlockSource[] {
  if (!loaded.app) return []
  return [
    { folder: loaded.app.folder, atoms: loaded.app.validation.atoms },
    ...loaded.packs.map((s) => ({ folder: s.folder, atoms: s.validation.atoms, ...(s.label ? { label: s.label } : {}) })),
  ]
}

/** The icon names every source's icon set (`atoms/icons/icons.json` `icons`) carries; undefined when none carries one. */
export function iconNamesOf(sources: readonly BlockSource[]): Set<string> | undefined {
  let names: Set<string> | undefined
  for (const source of sources) {
    const doc = jsonOf(source.folder, 'atoms/icons/icons.json')
    if (!isRecord(doc) || !isRecord(doc['icons'])) continue
    names ??= new Set()
    for (const name of Object.keys(doc['icons'])) names.add(name)
  }
  return names
}

/** The context the receipt rules read, from the app and its pinned packs. */
export function lookContextOf(loaded: LoadedSources): LookContext {
  const sources = blockSourcesOf(loaded)
  const blocks = namedBlocksOf(sources)
  const memo = new Map<string, Record<string, unknown> | undefined>()
  const manifestOf = (type: string): Record<string, unknown> | undefined => {
    if (memo.has(type)) return memo.get(type)
    const hit = resolveBlockType(type, blocks)
    const manifest = hit && !('ambiguous' in hit) ? (blocks.find((b) => b.atom === hit.atom)?.manifest as Record<string, unknown> | undefined) : undefined
    memo.set(type, manifest)
    return manifest
  }
  const decorativeFiles = new Set<string>()
  const decorativeSlots = new Set<string>()
  const filledSlots = new Set<string>()
  const slotKey = (s: { pageKey: string; blockId: string; prop: string }): string => `${s.pageKey}\u0000${s.blockId}\u0000${s.prop}`
  if (loaded.app) {
    for (const { declaration } of mediaDeclarations(loaded.app.folder).declarations) {
      const slots = (declaration.slots ?? []).map((s) => slotKey({ pageKey: s.surfaceKey, blockId: s.blockId, prop: s.prop }))
      for (const s of slots) filledSlots.add(s)
      if (declaration.decorative !== true) continue
      if (declaration.file) decorativeFiles.add(mediaPathOf(declaration.file))
      if (declaration.url) decorativeFiles.add(mediaPathOf(declaration.url))
      for (const s of slots) decorativeSlots.add(s)
    }
  }
  const packIcons = iconNamesOf(sources)
  const appIcons = loaded.app ? Object.keys(appIconsOf(loaded.app.folder.files).icons) : []
  const icons = packIcons || appIcons.length > 0 ? new Set([...(packIcons ?? []), ...appIcons]) : undefined
  const appFolder = loaded.app?.folder
  const rowsOf = (source: Record<string, unknown>): readonly unknown[] | undefined => {
    if (source['kind'] === 'static') return Array.isArray(source['staticData']) ? source['staticData'] : undefined
    if (source['kind'] !== 'entity' || typeof source['entityType'] !== 'string' || source['aggregate'] !== undefined) return undefined
    if (typeof source['connector'] === 'string' && source['connector'] !== '') return undefined
    const doc = appFolder ? jsonOf(appFolder, `app/content/${source['entityType']}.json`) : undefined
    return isRecord(doc) && Array.isArray(doc['data']) ? doc['data'] : undefined
  }
  return {
    manifestOf,
    rowsOf,
    ...(icons ? { icons } : {}),
    decorative: (src, slot) => (src !== undefined && decorativeFiles.has(mediaPathOf(src))) || decorativeSlots.has(slotKey(slot)),
    slotFilled: (slot) => filledSlots.has(slotKey(slot)),
  }
}

/**
 * Every look finding of the app: the theme contrast, then per served page the
 * receipt rules. A finding that comes from the layout (the same on every page)
 * is reported once, at the layout. Block rules are not judged while a pinned
 * pack could not be read: its blocks are unknown here.
 */
export function checkLook(loaded: LoadedSources): PackIssue[] {
  const { app, identity } = loaded
  if (!app || !identity?.app) return []
  const issues: PackIssue[] = [...checkThemeContrast(loaded)]
  if (loaded.packs.length !== (identity.packs ?? []).length) return issues
  const ctx = lookContextOf(loaded)
  const served = servedPages(loaded)
  issues.push(...checkAppIcons(loaded, [...(served.layout ? [served.layout] : []), ...served.pages.map((p) => p.receipt)], ctx))
  if (served.layout) {
    issues.push(...checkIcons(served.layout, served.layoutPath, ctx))
    issues.push(...checkPatterns(served.layout, served.layoutPath, ctx))
    // A picture of the layout is drawn on every page; a slot names a page, so only its src is read.
    issues.push(...checkImageAlts(served.layout, served.layoutPath, '', ctx))
    issues.push(...checkFrameOrigins(served.layout, served.layoutPath, ctx))
  }
  // A page's look finding whose words are the same on every page comes from the layout.
  const perPage: PackIssue[] = []
  for (const page of served.pages) {
    issues.push(...checkIcons(page.receipt, page.path, ctx))
    issues.push(...checkPatterns(page.receipt, page.path, ctx))
    issues.push(...checkImageAlts(page.receipt, page.path, page.key, ctx))
    issues.push(...checkFrameOrigins(page.receipt, page.path, ctx))
    perPage.push(...checkHeadings(page.drawn, page.path, ctx), ...checkLandmarks(page.drawn, page.path, ctx))
  }
  if (served.layout && served.pages.length > 1) {
    const pagesOf = new Map<string, Set<string>>()
    for (const i of perPage) pagesOf.set(`${i.code}\u0000${i.message}`, (pagesOf.get(`${i.code}\u0000${i.message}`) ?? new Set()).add(i.path ?? ''))
    const everywhere = new Set([...pagesOf].filter(([, paths]) => paths.size === new Set(served.pages.map((p) => p.path)).size).map(([k]) => k))
    const said = new Set<string>()
    for (const i of perPage) {
      const k = `${i.code}\u0000${i.message}`
      if (!everywhere.has(k)) issues.push(i)
      else if (!said.has(k)) {
        said.add(k)
        issues.push({ ...i, path: served.layoutPath, message: `${i.message} (every page, as drawn in the layout)` })
      }
    }
  } else issues.push(...perPage)
  return issues
}
