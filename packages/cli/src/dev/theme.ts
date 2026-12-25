/**
 * The app's appearance, and each page's own: resolving a theme named by `use`
 * against the themes the app and its packs carry, and the stylesheet the shell
 * links so the page has its identity before any script runs.
 */
import { mergeColorLayers, mergeThemeBlocks } from '@pwfabric/contracts'
import { projectAppearanceRef, THEME_PRESETS } from '@pwfabric/runner'
import {
  DEFAULT_APPEARANCE_THEME,
  mergeSurfaceThemes,
  resolveAppearanceMode,
  resolveDarkTheme,
  surfaceThemeToCSS,
  extraColorVars,
  type SurfaceTheme,
} from '@pwfabric/contracts'
import { cssStringText, cssValueText, isCssPropertyName } from '@pwfabric/contracts/secure-url'
import { fallbackFamilyName, themeFontsOf, withFontFallbacks } from './fonts.js'
import type { AssembleDiagnostic } from './diagnostics.js'
import { isRecord } from './sources.js'

/** A `ui-appearance` atom an app can name: its id and its token sets. */
export interface ThemeAtom {
  readonly id: string
  /** The manifest's own `id`, when it differs from the path-derived one. */
  readonly manifestId?: string
  readonly theme: Record<string, unknown>
  readonly darkTheme?: Record<string, unknown>
  /** The theme it builds on (`extends`), before {@link resolveThemeBases} lays it underneath. */
  readonly extends?: string
  /** Where it came from, for diagnostics. */
  readonly from: string
}

/** Builds a {@link ThemeAtom} from a `ui-appearance` manifest, or null when it carries no token set. */
export function themeAtomOf(id: string, manifest: unknown, from: string): ThemeAtom | null {
  if (!isRecord(manifest)) return null
  const base = typeof manifest['extends'] === 'string' && manifest['extends'].trim() ? manifest['extends'].trim() : undefined
  // A theme that builds on another may set nothing of its own in light.
  if (!isRecord(manifest['theme']) && !base) return null
  const manifestId = typeof manifest['id'] === 'string' ? manifest['id'] : undefined
  return {
    id,
    ...(manifestId && manifestId !== id ? { manifestId } : {}),
    theme: isRecord(manifest['theme']) ? manifest['theme'] : {},
    ...(isRecord(manifest['darkTheme']) ? { darkTheme: manifest['darkTheme'] } : {}),
    ...(base ? { extends: base } : {}),
    from,
  }
}

export const THEME_BASE_NOT_FOUND = 'THEME_BASE_NOT_FOUND'
export const THEME_BASE_CYCLE = 'THEME_BASE_CYCLE'

/**
 * Every theme with its base laid underneath (appearance §3.5): a theme that
 * `extends` another writes only what differs, and is drawn as the base's token
 * sets merged per group with its own on top (light over light, dark over dark).
 * Bases chain (a base may extend another). A base that cannot be found, or a
 * chain that comes back to itself, is a warning and that theme is drawn from its
 * own tokens alone — a warning, because a pinned pack may ship a theme the app
 * never wears, and its broken base must not fail the app's build.
 */
export function resolveThemeBases(themes: readonly ThemeAtom[], diagnostics: AssembleDiagnostic[]): ThemeAtom[] {
  const done = new Map<ThemeAtom, ThemeAtom>()
  const resolve = (t: ThemeAtom, seen: readonly ThemeAtom[]): ThemeAtom => {
    const hit = done.get(t)
    if (hit) return hit
    if (!t.extends) return t
    const { extends: name, ...own } = t
    const base = findTheme(name, themes)
    let out: ThemeAtom = own
    if (!base) {
      diagnostics.push({ severity: 'warning', code: THEME_BASE_NOT_FOUND, message: `theme "${t.id}" extends "${name}", which no theme of the app or its packs is called (from ${t.from})` })
    } else if (base === t || seen.includes(base)) {
      diagnostics.push({ severity: 'warning', code: THEME_BASE_CYCLE, message: `theme "${t.id}" extends "${name}", which comes back to it: ${[...seen, t, base].map((x) => x.id).join(' → ')}` })
    } else {
      const b = resolve(base, [...seen, t])
      const dark = b.darkTheme || own.darkTheme ? { darkTheme: mergeGroups(b.darkTheme ?? {}, own.darkTheme) } : {}
      out = { ...own, theme: mergeGroups(b.theme, own.theme), ...dark }
    }
    done.set(t, out)
    return out
  }
  return themes.map((t) => resolve(t, []))
}

/**
 * The theme a name points at. Matched as given, then as `theme-<name>`, then
 * with an `appearance-` / `theme-` prefix removed; the first atom wins (the
 * app's own themes come before its packs').
 */
export function findTheme(name: string, themes: readonly ThemeAtom[]): ThemeAtom | undefined {
  const bare = name.trim().replace(/^(appearance|theme)-/, '')
  const wanted = [name.trim(), `theme-${bare}`, bare]
  for (const w of wanted) {
    const hit = themes.find((t) => t.id === w || t.manifestId === w)
    if (hit) return hit
  }
  return undefined
}

/** Per-group merge, `over` winning. */
export function mergeGroups(base: Record<string, unknown>, over: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(base)) out[k] = isRecord(v) ? { ...v } : v
  if (isRecord(over)) {
    for (const [k, v] of Object.entries(over)) {
      const prev = out[k]
      // blocks merge per block, per token (appearance §3.4).
      // colors: a layer that states its own ground drops the lower layers' extra colours (appearance §3).
      out[k] =
        k === 'blocks'
          ? mergeThemeBlocks(prev, v)
          : k === 'colors' && isRecord(v) && isRecord(prev)
            ? mergeColorLayers(prev as Record<string, string>, v as Record<string, string>)
            : isRecord(v) && isRecord(prev)
              ? { ...prev, ...v }
              : v
    }
  }
  return out
}

export const THEME_NOT_FOUND = 'THEME_NOT_FOUND'

/**
 * Why a `use` names no theme the app or its packs carry, or undefined when it
 * names one (or is `default`, the platform's own look). An error, not a quiet
 * fallback: an app whose theme went away — a pack's next major removed it — would
 * otherwise draw in another look nobody chose. The message names the theme and
 * the ones there are, so the author moves the app to one of them on purpose or
 * writes the app's own theme.
 */
export function missingThemeMessage(use: string, themes: readonly ThemeAtom[]): string | undefined {
  if (use.trim() === 'default' || findTheme(use, themes) || isRunnerPreset(use)) return undefined
  const known = [...new Set([...themes.map((t) => t.id), ...Object.keys(THEME_PRESETS)])]
  return `appearance names theme "${use.trim()}", which neither the app nor its packs carry — a pack upgrade may have removed it. Name one of ${known.map((k) => `"${k}"`).join(', ')}, or write the app's own theme (a theme atom that "extends" one of them and sets what differs)`
}

/**
 * A theme the runner itself carries (its presets: the foundation's kept themes).
 * It draws as named even when no pinned pack carries the atom, so it is no
 * finding — only a name nothing at all can draw is.
 */
function isRunnerPreset(use: string): boolean {
  const name = use.trim()
  return Object.hasOwn(THEME_PRESETS, name) || Object.hasOwn(THEME_PRESETS, `theme-${name.replace(/^(appearance|theme)-/, '')}`)
}

/** The theme `use` names, or undefined with THEME_NOT_FOUND reported at `path`. */
function namedTheme(
  use: string,
  themes: readonly ThemeAtom[],
  diagnostics: AssembleDiagnostic[],
  path: string
): ThemeAtom | undefined {
  const missing = missingThemeMessage(use, themes)
  if (missing) diagnostics.push({ severity: 'error', code: THEME_NOT_FOUND, message: missing, path })
  return findTheme(use, themes)
}

function resolveConfig(
  doc: Record<string, unknown>,
  themes: readonly ThemeAtom[],
  diagnostics: AssembleDiagnostic[],
  path: string
): Record<string, unknown> {
  const use = doc['use']
  if (typeof use !== 'string' || !use.trim()) return doc
  const theme = namedTheme(use, themes, diagnostics, path)
  if (!theme) return doc
  const { use: _use, ...rest } = doc
  const out: Record<string, unknown> = { ...rest, theme: mergeGroups(theme.theme, rest['theme']) }
  if (theme.darkTheme) out['darkTheme'] = mergeGroups(theme.darkTheme, rest['darkTheme'])
  return out
}

/**
 * The app-wide appearance as the envelope carries it. A theme named by `use`
 * is resolved to its tokens here, so the published app does not depend on
 * the runner knowing the name. The three shapes a reader accepts are kept:
 * a reference (`{ config }`) stays a reference, everything else becomes a
 * bare configuration.
 */
export function resolveAppearance(
  doc: unknown,
  themes: readonly ThemeAtom[],
  diagnostics: AssembleDiagnostic[],
  path = 'app/definitions/appearance.json'
): Record<string, unknown> | undefined {
  if (!isRecord(doc)) return undefined
  const mixed = mixedAppearanceShape(doc)
  if (mixed) diagnostics.push({ severity: 'error', code: 'APPEARANCE_SHAPE_MIXED', path, message: mixed })
  if (isRecord(doc['config'])) return { ...doc, config: resolveConfig(doc['config'], themes, diagnostics, path) }
  return resolveConfig(doc, themes, diagnostics, path)
}

/** The configuration members a reference (`{ config }`) carries inside `config`, never beside it. */
const CONFIG_MEMBERS = ['use', 'theme', 'darkTheme', 'styleVariables', 'keyframes', 'extensions', 'mode', 'brand']

/**
 * An appearance written as a reference (`{ "config": … }`) with configuration
 * members beside `config` as well: only `config` is read, so a `use` (or a
 * theme) beside it is dropped without a word and the page wears the default
 * palette. The message names what to move; undefined when the shape is clean.
 */
export function mixedAppearanceShape(doc: Record<string, unknown>): string | undefined {
  if (!isRecord(doc['config'])) return undefined
  const beside = CONFIG_MEMBERS.filter((m) => doc[m] !== undefined)
  if (beside.length === 0) return undefined
  return `appearance.json has "config" and also ${beside.map((m) => `"${m}"`).join(', ')} beside it; with "config" present only "config" is read, so ${beside.join(', ')} is ignored. Move ${beside.length === 1 ? 'it' : 'them'} into "config", or drop "config" and write the configuration at the top level`
}

/** The configuration inside any of the three appearance shapes. */
export function appearanceConfigOf(doc: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!doc) return undefined
  return isRecord(doc['config']) ? doc['config'] : doc
}

/** The theme atom an appearance document names by `use` (in any of its shapes), or undefined. Reports nothing. */
export function namedThemeOf(doc: unknown, themes: readonly ThemeAtom[]): ThemeAtom | undefined {
  const config = isRecord(doc) ? appearanceConfigOf(doc) : undefined
  const use = config?.['use']
  return typeof use === 'string' && use.trim() ? findTheme(use, themes) : undefined
}

/** What a page wears: the app's appearance, its own (resolved), or its receipt's `appearance` as written. */
export type PageAppearance =
  | { readonly wears: 'app' }
  | { readonly wears: 'own'; readonly config: Record<string, unknown> }
  | { readonly wears: 'as-written' }

/** `value` as JSON with every object's keys sorted: two configurations compare equal whatever order they were written in. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v
  )
}

/**
 * A PAGE'S OWN APPEARANCE (its receipt's `appearance`), resolved at build to
 * the whole configuration the page wears (appearance §1):
 *
 *  - a page that names a theme (`use`) wears it: that theme's tokens, light
 *    and dark (the atom's own `darkTheme`; without one the renderer derives
 *    the dark variant), with the app's other members (`mode`,
 *    `styleVariables`, `brand`, …) kept. A page that names the theme the app
 *    wears gets the app's tokens, overrides included;
 *  - a page that names none starts from the app's configuration;
 *  - the page's own members then apply over that: `theme` and `darkTheme`
 *    per group, an object member per key, anything else replaced.
 *
 * The result carries its fonts' stand-ins in its stacks, as the app's does (fonts.ts).
 * A page that comes out wearing exactly the app's configuration — no
 * `appearance`, or one that changes nothing — wears the app's (`'app'`). A
 * theme name neither the app nor its packs carry is THEME_NOT_FOUND, as for
 * the app, and the receipt keeps it as written (`'as-written'`).
 *
 * @param app the app's resolved configuration (`appearanceConfigOf`, stand-ins
 *   named) and the theme atom its `use` names.
 */
export function resolvePageAppearance(
  raw: unknown,
  app: { readonly config: Record<string, unknown> | undefined; readonly theme: ThemeAtom | undefined },
  themes: readonly ThemeAtom[],
  diagnostics: AssembleDiagnostic[],
  path: string
): PageAppearance {
  if (raw === undefined) return { wears: 'app' }
  if (!isRecord(raw)) return { wears: 'as-written' }
  const doc = appearanceConfigOf(raw) as Record<string, unknown>
  const { use, ...own } = doc
  const appConfig = app.config ?? {}
  let base: Record<string, unknown> = appConfig
  if (typeof use === 'string' && use.trim()) {
    const theme = namedTheme(use, themes, diagnostics, path)
    if (!theme) return { wears: 'as-written' }
    if (theme !== app.theme) {
      const { theme: _theme, darkTheme: _darkTheme, ...members } = appConfig
      base = { ...members, theme: theme.theme, ...(theme.darkTheme ? { darkTheme: theme.darkTheme } : {}) }
    }
  }
  const config: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(own)) {
    const prev = base[key]
    config[key] =
      key === 'theme' || key === 'darkTheme'
        ? mergeGroups(isRecord(prev) ? prev : {}, value)
        : isRecord(value) && isRecord(prev)
          ? { ...prev, ...value }
          : value
  }
  const resolved = withFontFallbacks(config) as Record<string, unknown>
  return canonicalJson(resolved) === canonicalJson(appConfig) ? { wears: 'app' } : { wears: 'own', config: resolved }
}

/** `--name: value;` per line. One that could end its declaration or rule is left out ({@link unsafeThemeValues} names it). */
function declList(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([name, value]) => [name, isCssPropertyName(name) ? cssValueText(value) : undefined])
    .filter(([, text]) => text !== undefined)
    .map(([name, text]) => `  ${name}: ${text};`)
    .join('\n')
}

/** The custom properties of a configuration that {@link buildThemeCss} leaves out: their name or value could end the rule they are written in. */
export function unsafeThemeValues(config: Record<string, unknown> | undefined): string[] {
  const { light, dark } = paletteVarsOf(config)
  const unsafe = [...Object.entries(light), ...Object.entries(dark)].filter(([name, value]) => !isCssPropertyName(name) || cssValueText(value) === undefined)
  return [...new Set(unsafe.map(([name]) => name))]
}

/** The THEME_VALUE_UNSAFE finding's words. */
export function unsafeThemeValueMessage(name: string): string {
  return `the value of ${name} is left out of the theme stylesheet: it could end the rule it is written in (an unmatched quote or bracket, a ";", a brace or a "<")`
}

/** The selectors one palette is written under: its light rule, and that rule refined by a mode (`[data-pw-theme="dark"]`, `:not(…)`). */
interface PaletteScope {
  readonly light: readonly string[]
  readonly refined: (refinement: string) => readonly string[]
}

/** The app's palette: the document and every surface. */
const APP_SCOPE: PaletteScope = {
  light: [':root', '[data-pw-surface]'],
  refined: (r) => [`:root${r}`, `[data-pw-surface]${r}`],
}

/**
 * A palette pages wear of their own: the document while it shows one of them
 * (`<html data-pw-page="<key>">`). Several pages are one `:is(…)`, which weighs
 * what one attribute does.
 */
function pageScope(keys: readonly string[]): PaletteScope {
  const pages = keys.map((key) => `[data-pw-page="${cssStringText(key)}"]`)
  const root = `:root${pages.length === 1 ? pages[0] : `:is(${pages.join(',')})`}`
  // On its surfaces too: the app's palette is written on [data-pw-surface] itself,
  // which a rule on the document alone does not reach.
  return { light: [root, `${root} [data-pw-surface]`], refined: (r) => [`${root}${r}`, `${root}${r} [data-pw-surface]`] }
}

function modeBlocks(
  scope: PaletteScope,
  policy: 'light' | 'dark' | 'system',
  lightVars: string,
  darkVars: string,
  darkOverLightVars: string
): string {
  // Native controls (date pickers, checkboxes, select popups, scrollbars) draw in the scheme worn.
  const light = `  color-scheme: light;\n${lightVars}`
  const dark = `  color-scheme: dark;\n${darkVars}`
  const darkOverLight = `  color-scheme: dark;\n${darkOverLightVars}`
  const lightSel = scope.light.join(', ')
  if (policy === 'light') return `${lightSel} {\n${light}\n}`
  if (policy === 'dark') return `${lightSel} {\n${darkOverLight}\n}`
  return `${lightSel} {
${light}
}

${scope.refined('[data-pw-theme="dark"]').join(',\n')} {
${dark}
}

@media (prefers-color-scheme: dark) {
  ${scope.refined(':not([data-pw-theme="light"])').join(',\n  ')} {
${dark}
  }
}`
}

/** One configuration's custom properties: the light map (its `styleVariables` over the tokens), the dark map, and the mode policy. */
interface PaletteVars {
  readonly policy: 'light' | 'dark' | 'system'
  /** The light map as the tokens give it, before `styleVariables`. */
  readonly tokenLight: Record<string, string>
  readonly light: Record<string, string>
  readonly dark: Record<string, string>
  /** The full light theme (the platform default under the configuration's). */
  readonly lightTheme: SurfaceTheme
}

/** The custom properties one configuration writes: the one computation {@link paletteCss} and {@link resolvedThemeOf} share. */
function paletteVarsOf(config: Record<string, unknown> | undefined): PaletteVars {
  const cfg = config as { theme?: SurfaceTheme; darkTheme?: SurfaceTheme; styleVariables?: Record<string, unknown> } | undefined
  const { policy, contrast } = resolveAppearanceMode(cfg)
  const options = { contrast }
  const tokenLight = surfaceThemeToCSS(cfg?.theme, DEFAULT_APPEARANCE_THEME, undefined, options)
  const lightVars = { ...tokenLight }
  if (isRecord(cfg?.styleVariables)) {
    for (const [key, value] of Object.entries(cfg.styleVariables)) {
      if (typeof value !== 'string') continue
      lightVars[key.startsWith('--') ? key : `--${key}`] = value
    }
  }
  const light = mergeSurfaceThemes(DEFAULT_APPEARANCE_THEME, cfg?.theme)
  const darkVars = surfaceThemeToCSS(resolveDarkTheme(light, cfg?.darkTheme), undefined, undefined, options)
  return { policy, tokenLight, light: lightVars, dark: darkVars, lightTheme: light }
}

/** One configuration's palette (light, and dark per its mode policy) under `scope`. */
function paletteCss(config: Record<string, unknown> | undefined, scope: PaletteScope, resets: readonly string[] = []): string {
  const { policy, light: lightVars, dark: darkVars, lightTheme: light } = paletteVarsOf(config)
  // A block colour the app sets and this page does not is reset, so the app's
  // value (chosen for its ground) does not reach the page's own (appearance §3.1).
  for (const name of resets) {
    if (!(name in lightVars)) lightVars[name] = 'initial'
    if (!(name in darkVars)) darkVars[name] = 'initial'
  }
  // Its own dark the same way: a block colour its light sets and its dark does not
  // is reset there, or the light value (a dark heading) reaches the dark ground.
  // Custom styleVariables are the author's and stay as written.
  for (const name of Object.keys(extraColorVars(light.colors as Record<string, string> | undefined))) {
    if (!(name in darkVars)) darkVars[name] = 'initial'
  }
  return modeBlocks(scope, policy, declList(lightVars), declList(darkVars), declList({ ...lightVars, ...darkVars }))
}

/** A page that wears its own appearance: its key and its resolved configuration ({@link resolvePageAppearance}). */
export interface PageTheme {
  readonly key: string
  readonly config: Record<string, unknown>
}

/**
 * `assets/theme.css`: the full token set as custom properties (light, the
 * dark variant per the mode policy) and the document binding — page margin,
 * body font and colours — so the app wears its identity before hydration.
 * Each page that wears its own appearance (`pages`) has its palette under
 * `:root[data-pw-page="<key>"]`, after the app's, so the document's ground is
 * the page's from the first paint. Pages that come out with the same palette
 * (one theme worn by many) share its rules: the values are written once. The app's fonts — an `@font-face` per file
 * and each family's stand-in (fonts.ts `fontAssetsOf`) — come first.
 */
export function buildThemeCss(config: Record<string, unknown> | undefined, pages: readonly PageTheme[] = [], fontCss = ''): string {
  const faces = fontCss
  const appCfg = config as { theme?: SurfaceTheme; darkTheme?: SurfaceTheme } | undefined
  const appExtras = Object.keys({ ...extraColorVars(appCfg?.theme?.colors as Record<string, string> | undefined), ...extraColorVars(appCfg?.darkTheme?.colors as Record<string, string> | undefined) })
  const worn = new Map<string, { config: Record<string, unknown>; keys: string[] }>()
  for (const { key, config: own } of pages) {
    const palette = paletteCss(own, APP_SCOPE, appExtras)
    const same = worn.get(palette)
    if (same) same.keys.push(key)
    else worn.set(palette, { config: own, keys: [key] })
  }
  const palettes = [paletteCss(config, APP_SCOPE), ...[...worn.values()].map((w) => paletteCss(w.config, pageScope(w.keys), appExtras))].join('\n\n')
  return `${faces ? `${faces}\n` : ''}${palettes}

html, body {
  margin: 0;
  font-family: var(--pw-font-family, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: var(--pw-font-size-base, 16px);
  color: var(--pw-color-text, #1e293b);
  background: var(--pw-color-background, #ffffff);
}
body {
  /* The base size is set once, on html: a rem base (1.125rem) on both was
     applied twice (body measured against html: 20.25px for 18px). */
  font-size: 100%;
}
h1, h2, h3, h4, h5, h6 {
  font-family: var(--pw-font-family-heading, inherit);
}
code, pre, kbd {
  font-family: var(--pw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
${PRINT_CSS}`
}

/**
 * ON PAPER every app is dark ink on white, whatever it wears on screen: a dark
 * theme printed its pale text on the printer's white. The ground and ink
 * tokens are set on every element (the brand colours are kept), and what is
 * marked `data-pw-print="hide"` — the runner's session bar and sign-in wall,
 * a block's navigation or toolbar — is left out.
 *
 * In a layer, with `!important`: an important declaration in a layer outweighs
 * every unlayered one, whatever its selector, so the dark palette the runtime
 * writes on a surface (important, and more specific) gives way on paper.
 */
const PRINT_CSS = `
@layer pw-print {
  @media print {
    *, ::before, ::after {
      --pw-color-background: #ffffff !important;
      --pw-color-card: #ffffff !important;
      --pw-color-surface-muted: #f4f4f4 !important;
      --pw-color-text: #111111 !important;
      --pw-color-text-on-card: #111111 !important;
      --pw-color-text-muted: #444444 !important;
      --pw-color-text-muted-on-card: #444444 !important;
      --pw-color-border: #999999 !important;
      --pw-color-control-border: #999999 !important;
      color-scheme: light !important;
    }
    html, body {
      background: #ffffff !important;
      color: #111111 !important;
    }
    [data-pw-print="hide"] {
      display: none !important;
    }
  }
}
`


// ============================================================
// pwpack/theme.resolved.json (pwapp-format §2.7)
// ============================================================

/** Where the build writes the app's resolved theme. */
export const RESOLVED_THEME_FILE = 'pwpack/theme.resolved.json'

/** The eight colours a host brands its own pages with. */
export interface ResolvedPalette {
  readonly primary: string
  readonly onPrimary: string
  readonly background: string
  readonly surface: string
  readonly text: string
  readonly muted: string
  readonly border: string
  readonly error: string
}

/** `pwpack/theme.resolved.json`: the app's theme, resolved, for hosts to brand host-owned pages. The runtime does not read it. */
export interface ResolvedTheme {
  readonly version: 1
  readonly mode: 'light' | 'dark' | 'system'
  readonly light: ResolvedPalette
  readonly dark: ResolvedPalette | null
  readonly font: { readonly family: string; readonly files: readonly string[] } | null
}

/**
 * Each key and the custom property the page wears it from: the same values
 * `assets/theme.css` writes (light and dark maps of `paletteVarsOf`).
 */
export const RESOLVED_THEME_KEYS: Readonly<Record<keyof ResolvedPalette, string>> = {
  primary: '--pw-color-primary',
  onPrimary: '--pw-color-text-on-primary',
  background: '--pw-color-background',
  surface: '--pw-color-card',
  text: '--pw-color-text',
  muted: '--pw-color-text-muted',
  border: '--pw-color-border',
  error: '--pw-color-error',
}

const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNCTION_COLOUR = /^(?:rgba?|hsla?)\(\s*[0-9.,%\s/+-]*(?:deg|grad|rad|turn)?[0-9.,%\s/+-]*\)$/i

/** Whether a value is a colour a host can use as it is: hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`. */
export function isPlainColour(value: unknown): value is string {
  return typeof value === 'string' && (HEX_COLOUR.test(value.trim()) || FUNCTION_COLOUR.test(value.trim()))
}

// eslint-disable-next-line no-control-regex -- control characters are what it refuses
const QUOTED_FAMILY = /^"[^"'\\;{}<>()/*\u0000-\u001f\u007f]+"$|^'[^"'\\;{}<>()/*\u0000-\u001f\u007f]+'$/
const BARE_FAMILY = /^[A-Za-z0-9 _-]+$/

/**
 * Whether one part of a font stack is a family a host can write into a page as
 * it is: a quoted name with no quote, backslash, `;`, `{`, `}`, `<`, `>`, `(`,
 * `)`, `/`, `*` or control character in it, or a bare name or generic family
 * of letters, digits, spaces, `_` and `-`.
 */
export function isPlainFamily(part: string): boolean {
  return QUOTED_FAMILY.test(part) || BARE_FAMILY.test(part)
}

/** Whether a path is a font file as the build serves it: `assets/fonts/<name>.woff2`, relative, nothing above it. */
export function isServedFontPath(path: string | undefined): path is string {
  return typeof path === 'string' && /^assets\/fonts\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.woff2$/.test(path) && !path.includes('..')
}

/** The first plain colour of `maps` for each key. */
function paletteOf(...maps: readonly Record<string, string>[]): ResolvedPalette {
  const out: Record<string, string> = {}
  for (const [key, name] of Object.entries(RESOLVED_THEME_KEYS)) {
    const hit = maps.map((m) => m[name]).find(isPlainColour)
    // The platform default is last in every chain and sets every key.
    out[key] = (hit ?? '').trim()
  }
  return out as unknown as ResolvedPalette
}

/**
 * The app's resolved theme (pwapp-format §2.7), from the same custom
 * properties `assets/theme.css` writes for it: the theme named by `use`
 * resolved and the app's own tokens over it, `styleVariables` over those,
 * the dark map derived and overridden as the renderer does. A theme only the
 * runner carries (its presets) is laid underneath as the runner lays it.
 *
 * A colour a host cannot use as it is (a `var()`, `color-mix()`, a named or
 * `oklch()` colour) gives way to the tokens' value, then the platform
 * default's. `dark` is null under the `light` policy (the app never wears
 * dark). `font` is the body family the app wears and the files the build
 * serves for the app's own families (`assets/fonts/…`); null when the app
 * ships no font and wears the platform's system stack.
 *
 * @param fontFiles the font files the build serves: the source path in the pack → the served path.
 */
export function resolvedThemeOf(config: Record<string, unknown> | undefined, fontFiles: ReadonlyMap<string, string> = new Map()): ResolvedTheme {
  const cfg = config && Object.hasOwn(config, 'use') ? (projectAppearanceRef(config)?.config ?? config) : config
  const own = paletteVarsOf(cfg)
  const base = paletteVarsOf(undefined)
  const light = paletteOf(own.light, own.tokenLight, base.light)
  const dark = own.policy === 'light' ? null : paletteOf(own.dark, base.dark)
  const shipped = themeFontsOf(cfg)
  const files = [...new Set(shipped.flatMap((f) => f.files.map((file) => fontFiles.get(file.src)).filter(isServedFontPath)))].sort()
  const standIns = new Set(shipped.map((f) => `"${fallbackFamilyName(f.family)}"`.toLowerCase()))
  const defaultStack = base.light['--pw-font-family'] ?? ''
  const parts = (own.light['--pw-font-family'] ?? defaultStack)
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !standIns.has(p.toLowerCase()))
  // A host writes the stack into its own page: one part it cannot write as it is, and the stack is the platform's.
  const family = parts.length > 0 && parts.every(isPlainFamily) ? parts.join(', ') : defaultStack
  const font = files.length === 0 && family === defaultStack ? null : { family, files }
  return { version: 1, mode: own.policy, light, dark, font }
}

/** `value` as JSON, every object's keys sorted, two-space indented, with a final newline: the same input gives the same bytes. */
export function resolvedThemeJson(theme: ResolvedTheme): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v
  return `${JSON.stringify(sorted(theme), null, 2)}\n`
}
