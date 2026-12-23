/**
 * `pwf font add <family> --from <path|https-url|npm:<package>>` — put a font
 * family's WOFF2 files into the app (`media/fonts/`), its licence text beside
 * them, record them in `media/provenance.json`, and declare them in the
 * theme's `fonts` (appearance §3.3). Fonts are the app's own files: nothing
 * is fetched at build time, only when this command runs. Running it again
 * changes nothing that is already there.
 *
 * @module @pwfabric/cli/commands/font
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { readTar } from '@pwfabric/pack'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { guard, stringFlag, stringFlags, UsageError } from './lib/flags.js'
import { CommandFailure } from './lib/failure.js'
import { resolveFrom } from './lib/project.js'
import { isWoff2 } from '../dev/font-file.js'
import { findTheme, themeAtomOf, type ThemeAtom } from '../dev/theme.js'
import type { Fetch } from '../phiwebs/oauth.js'

/** A font file may be at most 500 KB (appearance §3.3). */
const FONT_FILE_MAX = 512_000
/** The npm registry a `npm:` source is resolved through. */
export const NPM_REGISTRY = 'https://registry.npmjs.org'
/** The subsets taken from a package that splits a family by script. */
const DEFAULT_SUBSETS = ['latin', 'latin-ext']

/** One file to put into the app. */
interface FontFace {
  /** Its name under media/fonts/. */
  readonly name: string
  readonly bytes: Uint8Array
  readonly weight: number | string
  readonly style: 'normal' | 'italic'
  readonly unicodeRange?: string
}

/** What a source gives: the faces, a licence text, and where they came from. */
interface FontSource {
  readonly faces: FontFace[]
  readonly licence?: { readonly name: string; readonly bytes: Uint8Array }
  /**
   * Where the files came from, as provenance records it: an `https://`
   * address, or none. A local path is not an origin — it names a folder on
   * the machine that ran the command, which nobody reading the app can open
   * (and a provenance `origin` is a URL).
   */
  readonly origin?: string
  /** How the command names the source in a refusal (the path, the address, the package). */
  readonly label: string
  readonly license?: string
  /** The family's generic family, from the package's metadata (Fontsource `category`). */
  readonly category?: string
}

export interface FontAddOptions {
  /** The app folder. */
  readonly root: string
  readonly family: string
  /** A local `.woff2` file or folder, an `https://` address, or `npm:<package>[@<version>]`. */
  readonly from: string
  /** The weights to take (`400`, `"100 900"`); default 400. */
  readonly weights?: readonly string[]
  /** The styles to take; default normal. */
  readonly styles?: readonly ('normal' | 'italic')[]
  /** The subsets an npm package's files are taken in (`latin`, `greek`, …, or `all`); default latin and latin-ext. */
  readonly subsets?: readonly string[]
  readonly fallback?: string
  /** The app's own theme to declare the family in (its id, as appearance `use` names it); default the one app/definitions/appearance.json uses. */
  readonly theme?: string
  readonly fetch?: Fetch
  /** The clock provenance records (`createdAt`). */
  readonly now?: () => Date
}

export interface FontAddResult {
  readonly family: string
  /** media/fonts/… paths written (new or changed). */
  readonly written: string[]
  /** media/fonts/… paths already there with the same bytes. */
  readonly kept: string[]
  /** Whether the theme's `fonts` changed. */
  readonly declared: boolean
  /** The file the theme's `fonts` are in: the app's own theme atom its appearance uses, else app/definitions/appearance.json. */
  readonly declaredIn: string
  /** The family's declared fallback, when it has one. */
  readonly fallback?: string
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'font'
const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '')

/** A weight as the theme writes it: a number, or a variable range `"100 900"`. */
function weightOf(raw: string): number | string {
  const t = raw.trim().replace(/\s+/g, ' ')
  const inRange = (n: string): boolean => /^[1-9]\d{0,3}$/.test(n) && Number(n) <= 1000
  if (inRange(t)) return Number(t)
  const [lo, hi, more] = t.split(' ')
  if (lo !== undefined && hi !== undefined && more === undefined && inRange(lo) && inRange(hi) && Number(lo) <= Number(hi)) return t
  throw new UsageError(`--weight "${raw}" is not a weight from 1 to 1000 or a range like "100 900"`)
}

/** The generic family a Fontsource `category` stands for. */
const CATEGORY_FALLBACK: Readonly<Record<string, string>> = { 'sans-serif': 'sans-serif', serif: 'serif', monospace: 'monospace', handwriting: 'cursive' }

function styleOf(raw: string): 'normal' | 'italic' {
  if (raw === 'normal' || raw === 'italic') return raw
  throw new UsageError(`--style "${raw}" is not normal or italic`)
}

/** A licence text by its name: LICENSE, LICENCE, OFL, COPYING (any extension). */
const LICENCE_NAME = /^(?:licen[cs]e|ofl|copying)(?:[._-].*)?$/i

/**
 * The licence text of a font folder: beside the files, else in the folder
 * above them — a font package keeps its files in a sub-folder (`files/`,
 * `fonts/webfonts/`) and its LICENSE / OFL.txt at its root.
 */
async function licenceNear(dir: string): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  for (const at of [dir, dirname(dir)]) {
    const names = await readdir(at).catch(() => [] as string[])
    for (const name of names.filter((n) => LICENCE_NAME.test(n)).sort()) {
      const info = await stat(join(at, name)).catch(() => null)
      if (info?.isFile()) return { name, bytes: new Uint8Array(await readFile(join(at, name))) }
    }
    if (dirname(at) === at) break
  }
  return undefined
}

/** Faces from a local `.woff2` file or a folder of them, with a licence text found beside them or in the folder above. */
async function fromPath(path: string, family: string, weight: number | string, style: 'normal' | 'italic'): Promise<FontSource> {
  const info = await stat(path).catch(() => null)
  if (!info) throw new CommandFailure('FONT_SOURCE_MISSING', `${path} does not exist`)
  const dir = info.isDirectory() ? path : resolve(path, '..')
  const names = info.isDirectory() ? (await readdir(path)).filter((n) => n.toLowerCase().endsWith('.woff2')).sort() : [basename(path)]
  if (names.length === 0) throw new CommandFailure('FONT_SOURCE_EMPTY', `${path} holds no .woff2 file`)
  const faces: FontFace[] = []
  for (const n of names) {
    const own = n.replace(/\.woff2$/i, '')
    // In a folder of several faces, each file's name says its weight and style when it can (inter-700-italic).
    const named = names.length > 1 ? /(?:^|[-_])([1-9]00)(?:[-_]|$)/.exec(own)?.[1] : undefined
    const italic = names.length > 1 && /italic/i.test(own)
    faces.push({
      name: `${safeName(own.toLowerCase().startsWith(slug(family)) ? own : `${slug(family)}-${own}`)}.woff2`,
      bytes: new Uint8Array(await readFile(join(dir, n))),
      weight: named ? Number(named) : weight,
      style: italic ? 'italic' : style,
    })
  }
  const licence = await licenceNear(dir)
  // No origin: a local path is no address anyone else can open.
  return { faces, ...(licence ? { licence } : {}), label: path }
}

/** One face downloaded from an `https://` address. */
async function fromUrl(url: string, family: string, weight: number | string, style: 'normal' | 'italic', fetchFn: Fetch): Promise<FontSource> {
  if (!/^https:\/\//i.test(url)) throw new UsageError('--from takes a local path, an https:// address or npm:<package>')
  const res = await fetchFn(url)
  if (!res.ok) throw new CommandFailure('FONT_DOWNLOAD_FAILED', `${url} answered ${res.status}`)
  const name = safeName(decodeURIComponent(new URL(url).pathname.split('/').pop() ?? 'font.woff2'))
  return { faces: [{ name: name.startsWith(slug(family)) ? name : `${slug(family)}-${name}`, bytes: new Uint8Array(await res.arrayBuffer()), weight, style }], origin: url, label: url }
}

/** The `unicode-range` of each file a package's CSS declares, by file name. */
function unicodeRangesOf(files: ReadonlyMap<string, Uint8Array>): Map<string, string> {
  const out = new Map<string, string>()
  const decoder = new TextDecoder()
  for (const [path, bytes] of files) {
    if (!path.endsWith('.css')) continue
    for (const block of decoder.decode(bytes).split('@font-face').slice(1)) {
      const file = /url\(["']?[^)"']*?([^/)"']+\.woff2)["']?\)/.exec(block)?.[1]
      const range = /unicode-range:\s*([^;}]+)/.exec(block)?.[1]?.trim()
      if (file && range && !out.has(file)) out.set(file, range.replace(/\s*,\s*/g, ', '))
    }
  }
  return out
}

/** The npm page of a package at one version (`https://www.npmjs.com/package/@fontsource/inter/v/5.1.0`). */
export function npmPageOf(pkg: string, version: string): string {
  return `https://www.npmjs.com/package/${pkg}/v/${encodeURIComponent(version)}`
}

/**
 * The faces of an npm font package (a Fontsource package, which ships its
 * files as `files/<id>-<subset>-<weight>-<style>.woff2`, or
 * `<id>-<subset>-wght-<style>.woff2` for a variable family): the requested
 * weights and styles, in the subsets asked for (default latin and latin-ext), each with the
 * `unicode-range` its CSS gives, and the package's licence text.
 */
async function fromNpm(
  spec: string,
  family: string,
  weights: readonly (number | string)[],
  styles: readonly ('normal' | 'italic')[],
  /** The subsets asked for; undefined: latin and latin-ext, those of them the package has. */
  asked: readonly string[] | undefined,
  fetchFn: Fetch
): Promise<FontSource> {
  const at = spec.lastIndexOf('@')
  const [pkg, version] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, 'latest']
  if (!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(pkg)) throw new UsageError(`npm:${spec} does not name an npm package`)
  const metaUrl = `${NPM_REGISTRY}/${pkg.replace('/', '%2f')}/${encodeURIComponent(version)}`
  const meta = await fetchFn(metaUrl)
  if (!meta.ok) throw new CommandFailure('FONT_PACKAGE_NOT_FOUND', `the npm registry has no ${pkg}@${version} (${meta.status})`)
  const doc = (await meta.json()) as { version?: string; license?: unknown; dist?: { tarball?: string } }
  const tarball = doc.dist?.tarball
  if (!tarball || !/^https:\/\//.test(tarball)) throw new CommandFailure('FONT_PACKAGE_NOT_FOUND', `${pkg}@${version} names no tarball`)
  const tgz = await fetchFn(tarball)
  if (!tgz.ok) throw new CommandFailure('FONT_DOWNLOAD_FAILED', `${tarball} answered ${tgz.status}`)
  const entries = readTar(gunzipSync(new Uint8Array(await tgz.arrayBuffer())), { maxEntries: 20_000, maxEntryBytes: 20_000_000, maxTotalBytes: 400_000_000 })
  const files = new Map<string, Uint8Array>()
  for (const e of entries) if (e.type === 'file') files.set(e.name.replace(/^package\//, ''), e.data)
  const ranges = unicodeRangesOf(files)
  let metadata: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(new TextDecoder().decode(files.get('metadata.json') ?? new Uint8Array()) || '{}') as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>
  } catch {
    // no metadata: no category, the default variable range
  }
  const wght = (metadata['variable'] as { wght?: { min?: unknown; max?: unknown } } | undefined)?.wght
  const variableRange = wght && /^\d+$/.test(String(wght.min)) && /^\d+$/.test(String(wght.max)) ? `${String(wght.min)} ${String(wght.max)}` : '100 900'
  const category = typeof metadata['category'] === 'string' ? metadata['category'] : undefined
  // The package's subsets (metadata.json), else what its file names say.
  const declared = Array.isArray(metadata['subsets']) ? (metadata['subsets'] as unknown[]).filter((s): s is string => typeof s === 'string' && /^[a-z0-9-]+$/.test(s)) : []
  const subsetPattern = declared.length > 0 ? [...declared].sort((a, b) => b.length - a.length).join('|') : '[a-z]+(?:-ext)?'
  const fileOf = new RegExp(`(?:^|/)([a-z0-9-]+?)-(${subsetPattern})-(\\d+|wght)-(normal|italic)\\.woff2$`)
  const present = new Set<string>(declared)
  for (const path of files.keys()) {
    const m = fileOf.exec(path)
    if (m) present.add(m[2] as string)
  }
  const subsets = asked ?? DEFAULT_SUBSETS
  const all = subsets.includes('all')
  const unknown = all || asked === undefined ? [] : subsets.filter((s) => !present.has(s))
  if (unknown.length > 0) {
    throw new UsageError(`--subset ${unknown.join(', ')}: ${pkg} has the subsets ${[...present].sort().join(', ') || '(none)'} (or "all")`)
  }
  const faces: FontFace[] = []
  const wanted = new Set(weights.map((w) => String(w)))
  for (const [path, bytes] of [...files].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const m = fileOf.exec(path)
    if (!m) continue
    const [, , subset, w, style] = m as unknown as [string, string, string, string, 'normal' | 'italic']
    if ((!all && !subsets.includes(subset)) || !styles.includes(style)) continue
    const weight: number | string = w === 'wght' ? variableRange : Number(w)
    if (w !== 'wght' && !wanted.has(w)) continue
    const name = basename(path)
    faces.push({ name: `${slug(family)}-${subset}-${w}-${style}.woff2`, bytes, weight, style, ...(ranges.has(name) ? { unicodeRange: ranges.get(name) as string } : {}) })
  }
  if (faces.length === 0) {
    throw new CommandFailure('FONT_SOURCE_EMPTY', `${pkg}@${doc.version ?? version} has no .woff2 file in the subsets ${subsets.join(', ')} of weight ${[...wanted].join(', ')} and style ${styles.join(', ')}`)
  }
  const licencePath = [...files.keys()].find((p) => !p.includes('/') && LICENCE_NAME.test(p))
  return {
    faces,
    ...(licencePath ? { licence: { name: licencePath, bytes: files.get(licencePath) as Uint8Array } } : {}),
    // The package's page on npm, the version taken: an address a reader can open.
    origin: npmPageOf(pkg, doc.version ?? version),
    label: `npm:${pkg}@${doc.version ?? version}`,
    ...(typeof doc.license === 'string' ? { license: doc.license } : {}),
    ...(category ? { category } : {}),
  }
}

/**
 * Where the app's theme tokens are written: the app's own `ui-appearance`
 * atom (`atoms/appearance/<theme>/manifest.json`) its appearance.json names
 * by `use`; undefined when there is none (appearance.json itself).
 */
async function themeHome(
  root: string,
  appearance: Record<string, unknown>,
  chosen?: string
): Promise<{ path: string; rel: string; doc: Record<string, unknown> } | undefined> {
  const config = appearance['config'] && typeof appearance['config'] === 'object' ? (appearance['config'] as Record<string, unknown>) : appearance
  const use = chosen ?? config['use']
  if (typeof use !== 'string' || !use.trim()) return undefined
  const dir = join(root, 'atoms', 'appearance')
  const themes: ThemeAtom[] = []
  const docs = new Map<string, Record<string, unknown>>()
  for (const name of existsSync(dir) ? (await readdir(dir)).sort() : []) {
    const doc = await readJsonFile(join(dir, name, 'manifest.json')).catch(() => ({}))
    const theme = themeAtomOf(name, doc, name)
    if (theme) {
      themes.push(theme)
      docs.set(name, doc)
    }
  }
  const hit = findTheme(use, themes)
  // --theme names one of the app's own themes; a stock theme's fonts are the pack's.
  if (!hit && chosen !== undefined) {
    const own = themes.map((t) => t.id)
    throw new UsageError(`--theme ${chosen}: the app has no theme of its own by that name (${own.length > 0 ? `its own: ${own.join(', ')}` : 'it has none under atoms/appearance/'})`)
  }
  if (!hit) return undefined
  return { path: join(dir, hit.id, 'manifest.json'), rel: `atoms/appearance/${hit.id}/manifest.json`, doc: docs.get(hit.id) as Record<string, unknown> }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.byteLength === b.byteLength && a.every((x, i) => x === b[i])

/** Reads a JSON file, `{}` when it is not there. */
async function readJsonFile(path: string): Promise<Record<string, unknown>> {
  if (!existsSync(path)) return {}
  const value = JSON.parse(await readFile(path, 'utf8')) as unknown
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Adds a family's files to the app and declares them (see the module note). */
export async function fontAdd(options: FontAddOptions): Promise<FontAddResult> {
  const family = options.family.trim()
  if (!family || /["';{}<>\\,]/.test(family)) throw new UsageError(`"${options.family}" is not a font family name`)
  const weights = (options.weights?.length ? options.weights : ['400']).map(weightOf)
  const styles = options.styles?.length ? [...options.styles] : (['normal'] as const)
  const fetchFn = options.fetch ?? fetch
  const from = options.from
  let source: FontSource
  if (from.startsWith('npm:')) source = await fromNpm(from.slice(4), family, weights, styles, options.subsets?.length ? options.subsets : undefined, fetchFn)
  else if (/^https?:\/\//i.test(from)) source = await fromUrl(from, family, weights[0] as number | string, styles[0] as 'normal' | 'italic', fetchFn)
  else source = await fromPath(resolve(options.root, from), family, weights[0] as number | string, styles[0] as 'normal' | 'italic')

  for (const face of source.faces) {
    if (!isWoff2(face.bytes)) throw new CommandFailure('FONT_FILE_INVALID', `${face.name} from ${source.label} is not WOFF2 (its bytes do not start with wOF2)`)
    if (face.bytes.byteLength > FONT_FILE_MAX) throw new CommandFailure('FONT_FILE_INVALID', `${face.name} is ${face.bytes.byteLength} bytes, more than the 500 KB a font file may be`)
  }

  const fontsDir = join(options.root, 'media', 'fonts')
  await mkdir(fontsDir, { recursive: true })
  const written: string[] = []
  const kept: string[] = []
  const put = async (name: string, bytes: Uint8Array): Promise<void> => {
    const path = join(fontsDir, name)
    const rel = `media/fonts/${name}`
    if (existsSync(path) && sameBytes(new Uint8Array(await readFile(path)), bytes)) kept.push(rel)
    else {
      await writeFile(path, bytes)
      written.push(rel)
    }
  }
  for (const face of source.faces) await put(face.name, face.bytes)
  // A licence text is served as it is beside the fonts; .txt needs no provenance.
  if (source.licence) await put(`${slug(family)}-${safeName(source.licence.name).replace(/\.(md|txt)$/i, '')}.txt`, source.licence.bytes)

  // Provenance: each font file, where it came from, its hash and licence.
  const provenancePath = join(options.root, 'media', 'provenance.json')
  const provenance = await readJsonFile(provenancePath)
  const items = Array.isArray(provenance['items']) ? [...(provenance['items'] as Record<string, unknown>[])] : []
  let provenanceChanged = false
  const createdAt = (options.now ?? (() => new Date()))().toISOString()
  for (const face of source.faces) {
    const path = `media/fonts/${face.name}`
    const hash = `sha256:${createHash('sha256').update(face.bytes).digest('hex')}`
    const at = items.findIndex((i) => i && i['path'] === path)
    if (at >= 0 && items[at]?.['hash'] === hash) continue
    const entry = { path, hash, source: 'provided', createdAt, ...(source.license ? { license: source.license } : {}), ...(source.origin ? { origin: source.origin } : {}) }
    if (at >= 0) items[at] = entry
    else items.push(entry)
    provenanceChanged = true
  }
  if (provenanceChanged) {
    await writeFile(provenancePath, `${JSON.stringify({ formatVersion: provenance['formatVersion'] ?? '1.0', ...provenance, items }, null, 2)}\n`)
  }

  // The theme's fonts: the family once, each file once.
  const appearancePath = join(options.root, 'app', 'definitions', 'appearance.json')
  const appearance = await readJsonFile(appearancePath)
  const home = await themeHome(options.root, appearance, options.theme)
  const holder = home ? home.doc : appearance['config'] && typeof appearance['config'] === 'object' ? (appearance['config'] as Record<string, unknown>) : appearance
  const theme = holder['theme'] && typeof holder['theme'] === 'object' ? { ...(holder['theme'] as Record<string, unknown>) } : {}
  const fonts = Array.isArray(theme['fonts']) ? [...(theme['fonts'] as Record<string, unknown>[])] : []
  let at = fonts.findIndex((f) => typeof f?.['family'] === 'string' && (f['family'] as string).toLowerCase() === family.toLowerCase())
  const before = JSON.stringify(fonts)
  // Without --fallback, the package's category says it (a serif family stands in as serif).
  const fallback = options.fallback ?? (source.category ? CATEGORY_FALLBACK[source.category] : undefined)
  if (at < 0) {
    fonts.push({ family, ...(fallback ? { fallback } : {}), files: [] })
    at = fonts.length - 1
  }
  const entry = { ...(fonts[at] as Record<string, unknown>) }
  const files = Array.isArray(entry['files']) ? [...(entry['files'] as Record<string, unknown>[])] : []
  for (const face of source.faces) {
    const src = `media/fonts/${face.name}`
    if (files.some((f) => f?.['src'] === src)) continue
    files.push({ src, weight: face.weight, ...(face.style !== 'normal' ? { style: face.style } : {}), ...(face.unicodeRange ? { unicodeRange: face.unicodeRange } : {}) })
  }
  entry['files'] = files
  if (fallback && entry['fallback'] === undefined) entry['fallback'] = fallback
  fonts[at] = entry
  const declared = JSON.stringify(fonts) !== before
  if (declared) {
    theme['fonts'] = fonts
    holder['theme'] = theme
    if (home) await writeFile(home.path, `${JSON.stringify(home.doc, null, 2)}\n`)
    else {
      await mkdir(join(options.root, 'app', 'definitions'), { recursive: true })
      await writeFile(appearancePath, `${JSON.stringify(appearance, null, 2)}\n`)
    }
  }
  const declaredFallback = typeof entry['fallback'] === 'string' ? entry['fallback'] : undefined
  return { family, written, kept, declared, declaredIn: home ? home.rel : 'app/definitions/appearance.json', ...(declaredFallback ? { fallback: declaredFallback } : {}) }
}

/**
 * A font file's path on disk from an app-written `src` (a theme's
 * `fonts[].files[].src`, a provenance `path`), or undefined when it is not
 * a plain name directly under media/fonts/. An app folder may come from
 * someone else (an imported .pwpack, a shared repo): "media/fonts/../../x"
 * must never reach `rm`. Refused: "..", a backslash, an absolute path or a
 * drive prefix, a sub-folder, and anything that resolves outside the folder.
 */
export function fontFileIn(root: string, src: string): string | undefined {
  const prefix = 'media/fonts/'
  if (!src.startsWith(prefix)) return undefined
  const name = src.slice(prefix.length)
  if (name === '' || name.includes('/') || name.includes('\\') || name.includes('..') || name.includes(':') || name.includes('\0') || isAbsolute(name)) return undefined
  const dir = resolve(root, 'media', 'fonts')
  const path = resolve(dir, name)
  return path.startsWith(dir + sep) ? path : undefined
}

/**
 * Deletes `path` (a file `fontFileIn` gave) only when it is a regular file
 * (never a symbolic link or a folder) AND the folders above it are the app's
 * own: `media` or `media/fonts` may itself be a symbolic link or a Windows
 * junction pointing outside the app, which a check of the last name alone
 * does not see. The real media/fonts folder must be exactly
 * realpath(root)/media/fonts, and so must the real folder the file is in.
 * Whether it deleted.
 */
async function removeFontFile(root: string, path: string): Promise<boolean> {
  const realRoot = await realpath(root).catch(() => undefined)
  if (realRoot === undefined) return false
  for (const dir of [join(root, 'media'), join(root, 'media', 'fonts')]) {
    const info = await lstat(dir).catch(() => undefined)
    if (!info || !info.isDirectory() || info.isSymbolicLink()) return false
  }
  const expected = join(realRoot, 'media', 'fonts')
  const realFonts = await realpath(join(root, 'media', 'fonts')).catch(() => undefined)
  const realParent = await realpath(dirname(path)).catch(() => undefined)
  if (realFonts !== expected || realParent !== expected) return false
  const info = await lstat(path).catch(() => undefined)
  if (!info || !info.isFile() || info.isSymbolicLink()) return false
  await rm(path)
  return true
}

export interface FontRemoveResult {
  readonly family: string
  /** Whether the family was declared in the theme (and is no more). */
  readonly undeclared: boolean
  readonly declaredIn: string
  /** media/fonts/… files deleted. */
  readonly deleted: string[]
  /** media/fonts/… files kept because another theme of the app declares them. */
  readonly stillUsed: string[]
  /** media/provenance.json entries dropped. */
  readonly unrecorded: string[]
}

/** The `fonts[].files[].src` every theme of the app declares: its own theme atoms and appearance.json. */
async function declaredFontFiles(root: string, appearance: Record<string, unknown>): Promise<Set<string>> {
  const out = new Set<string>()
  const take = (holder: unknown): void => {
    const theme = holder && typeof holder === 'object' ? (holder as Record<string, unknown>)['theme'] : undefined
    const fonts = theme && typeof theme === 'object' ? (theme as Record<string, unknown>)['fonts'] : undefined
    for (const f of Array.isArray(fonts) ? fonts : []) {
      const files = f && typeof f === 'object' ? (f as Record<string, unknown>)['files'] : undefined
      for (const file of Array.isArray(files) ? files : []) {
        const src = file && typeof file === 'object' ? (file as Record<string, unknown>)['src'] : undefined
        if (typeof src === 'string') out.add(src)
      }
    }
  }
  take(appearance['config'] && typeof appearance['config'] === 'object' ? appearance['config'] : appearance)
  const dir = join(root, 'atoms', 'appearance')
  for (const name of existsSync(dir) ? (await readdir(dir)).sort() : []) take(await readJsonFile(join(dir, name, 'manifest.json')).catch(() => ({})))
  return out
}

/**
 * Takes a family out of the app (see the usage): its declaration in the
 * theme, the files no other theme declares, their provenance and licence
 * text, and the provenance of its files already deleted by hand — which
 * `pwf validate` reported as MEDIA_PROVENANCE_PATH_MISSING with nothing to
 * run.
 */
export async function fontRemove(options: { readonly root: string; readonly family: string; readonly theme?: string }): Promise<FontRemoveResult> {
  const family = options.family.trim()
  if (!family) throw new UsageError('missing <family>')
  const appearancePath = join(options.root, 'app', 'definitions', 'appearance.json')
  const appearance = await readJsonFile(appearancePath)
  const home = await themeHome(options.root, appearance, options.theme)
  const holder = home ? home.doc : appearance['config'] && typeof appearance['config'] === 'object' ? (appearance['config'] as Record<string, unknown>) : appearance
  const theme = holder['theme'] && typeof holder['theme'] === 'object' ? { ...(holder['theme'] as Record<string, unknown>) } : {}
  const fonts = Array.isArray(theme['fonts']) ? [...(theme['fonts'] as Record<string, unknown>[])] : []
  const at = fonts.findIndex((f) => typeof f?.['family'] === 'string' && (f['family'] as string).toLowerCase() === family.toLowerCase())
  const declaredIn = home ? home.rel : 'app/definitions/appearance.json'
  const files: string[] = []
  if (at >= 0) {
    const entry = fonts[at] as Record<string, unknown>
    for (const f of Array.isArray(entry['files']) ? (entry['files'] as Record<string, unknown>[]) : []) {
      if (typeof f?.['src'] === 'string') files.push(f['src'] as string)
    }
    fonts.splice(at, 1)
    if (fonts.length > 0) theme['fonts'] = fonts
    else delete theme['fonts']
    holder['theme'] = theme
    if (home) await writeFile(home.path, `${JSON.stringify(home.doc, null, 2)}\n`)
    else await writeFile(appearancePath, `${JSON.stringify(appearance, null, 2)}\n`)
  }
  // What another theme still draws stays; the rest goes, with its record.
  const stillDeclared = await declaredFontFiles(options.root, appearance)
  const deleted: string[] = []
  const stillUsed: string[] = []
  for (const src of files) {
    const path = fontFileIn(options.root, src)
    if (path === undefined) continue
    if (stillDeclared.has(src)) {
      stillUsed.push(src)
      continue
    }
    if (await removeFontFile(options.root, path)) deleted.push(src)
  }
  // The family's licence text, when no file the app still declares carries the family's name
  // (another theme's copy of it, or a family whose name starts the same: Inter, Inter Tight).
  const prefix = `${slug(family)}-`
  const fontsDir = join(options.root, 'media', 'fonts')
  const namesake = [...stillDeclared].some((src) => src.startsWith(`media/fonts/${prefix}`))
  if (!namesake && existsSync(fontsDir)) {
    for (const name of (await readdir(fontsDir)).sort()) {
      if (name.startsWith(prefix) && name.toLowerCase().endsWith('.txt')) {
        const path = fontFileIn(options.root, `media/fonts/${name}`)
        if (path !== undefined && (await removeFontFile(options.root, path))) deleted.push(`media/fonts/${name}`)
      }
    }
  }
  // Provenance: the files deleted now, and the family's files already gone.
  const provenancePath = join(options.root, 'media', 'provenance.json')
  const provenance = await readJsonFile(provenancePath)
  const items = Array.isArray(provenance['items']) ? (provenance['items'] as Record<string, unknown>[]) : []
  const unrecorded: string[] = []
  const kept = items.filter((i) => {
    const path = typeof i?.['path'] === 'string' ? (i['path'] as string) : ''
    const ours = files.includes(path) || (path.startsWith(`media/fonts/${prefix}`) && !stillDeclared.has(path))
    // Only a plain media/fonts/ name is judged: a record naming anything else is not the font's.
    const onDisk = fontFileIn(options.root, path)
    const gone = onDisk !== undefined && !existsSync(onDisk)
    if (onDisk !== undefined && ours && gone) {
      unrecorded.push(path)
      return false
    }
    return true
  })
  if (unrecorded.length > 0) await writeFile(provenancePath, `${JSON.stringify({ ...provenance, items: kept }, null, 2)}\n`)
  if (at < 0 && deleted.length === 0 && unrecorded.length === 0) {
    throw new CommandFailure('FONT_NOT_DECLARED', `${family} is not declared in ${declaredIn} theme.fonts and has no files or records under media/fonts/ to remove`)
  }
  return { family, undeclared: at >= 0, declaredIn, deleted, stillUsed, unrecorded }
}

async function runFont(args: ParsedArgs, io: CommandIO): Promise<number> {
  const [sub, family, extra] = args.positionals
  if (sub !== 'add' && sub !== 'remove') throw new UsageError(sub === undefined ? 'missing "add" or "remove"' : `unknown subcommand "${sub}"`)
  if (!family) throw new UsageError('missing <family>')
  const theme = stringFlag(args, 'theme')
  if (sub === 'remove') {
    if (extra !== undefined) throw new UsageError(`unexpected argument "${extra}" (quote a family name with spaces)`)
    const result = await fontRemove({ root: resolveFrom(io.cwd, stringFlag(args, 'dir')), family, ...(theme ? { theme } : {}) })
    io.out(result.undeclared ? `Removed ${result.family} from ${result.declaredIn} theme.fonts` : `${result.family} was not declared in ${result.declaredIn}; its leftovers are cleaned up`)
    for (const f of result.deleted) io.out(`  deleted ${f}`)
    for (const f of result.stillUsed) io.out(`  kept ${f} (another theme declares it)`)
    for (const f of result.unrecorded) io.out(`  unrecorded ${f} (media/provenance.json)`)
    io.out('')
    io.out(`Next: take "${result.family}" out of any font stack that names it (theme.typography), then`)
    io.out('  pwf validate')
    return 0
  }
  if (extra !== undefined) {
    // A space-separated list after a list flag (`--subset latin latin-ext`): say how a list is given.
    const list = /^\d/.test(extra) ? 'weight' : /^(?:normal|italic)$/.test(extra) ? 'style' : 'subset'
    const given = args.flags[list]
    if (typeof given === 'string') {
      throw new UsageError(`unexpected argument "${extra}": give a list with commas (--${list} ${given},${extra}) or the flag again (--${list} ${given} --${list} ${extra})`)
    }
    throw new UsageError(`unexpected argument "${extra}" (quote a family name with spaces)`)
  }
  const from = stringFlag(args, 'from')
  if (!from) throw new UsageError('missing --from <path|https-url|npm:<package>>')
  const fallback = stringFlag(args, 'fallback')
  const result = await fontAdd({
    root: resolveFrom(io.cwd, stringFlag(args, 'dir')),
    family,
    from,
    weights: stringFlags(args, 'weight').flatMap((w) => w.split(',')),
    styles: stringFlags(args, 'style').flatMap((s) => s.split(',')).map(styleOf),
    subsets: stringFlags(args, 'subset').flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean),
    ...(fallback ? { fallback } : {}),
    ...(theme ? { theme } : {}),
  })
  for (const f of result.written) io.out(`  wrote ${f}`)
  for (const f of result.kept) io.out(`  kept ${f} (unchanged)`)
  io.out(result.declared ? `Declared ${result.family} in ${result.declaredIn} theme.fonts` : `${result.family} was already declared; nothing changed there`)
  io.out('')
  // A family name with a word that starts with a digit (`Baloo 2`) is quoted in CSS.
  const named = /^[A-Za-z_][\w-]*(?:\s+[A-Za-z_][\w-]*)*$/.test(result.family) ? result.family : `'${result.family}'`
  io.out(`Next: name it first in a font stack (theme.typography.fontFamily "${named}, ${result.fallback ?? 'sans-serif'}"), then`)
  io.out('  pwf validate')
  return 0
}

export const fontCommand: Command = {
  name: 'font',
  summary: "Add a font family's woff2 files to the app and declare them in its theme",
  usage: `pwf font add <family> --from <path|https-url|npm:<package>[@<version>]> [--weight <w>[,<w>]]… [--style <s>[,<s>]]… [--subset <name>[,<name>]|all]… [--fallback <generic>] [--theme <id>] [--dir <project>]
pwf font remove <family> [--theme <id>] [--dir <project>]

  <family>          the family name the typography tokens use ("Inter")
  --from <path>     a .woff2 file, or a folder of them (a licence text beside them, or in the folder above, is copied too)
  --from <https>    one .woff2 file to download
  --from npm:<pkg>  a font package from the npm registry (a Fontsource package):
                    its files of the subsets, weights and styles asked for
  --weight <w>      400 (default), 700, … (1 to 1000) or a variable range "100 900";
                    several: comma-separated (400,700) or the flag repeated
  --style <s>       normal (default) or italic; several: normal,italic or the flag repeated
  --subset <name>   for npm:, the subsets taken (latin, latin-ext, greek, cyrillic,
                    vietnamese, …, or all); default latin and latin-ext; several:
                    comma-separated (latin,greek) or the flag repeated.
                    Each file keeps its unicode-range: a page fetches only what it draws
  --fallback <g>    the generic family drawn until the file arrives (sans-serif, serif, monospace, …);
                    without it, the package's category when it names one
  --theme <id>      the app's own theme (atoms/appearance/<id>) to declare it in, when the
                    app has more than one (a page wears another with appearance.use);
                    default: the theme app/definitions/appearance.json uses

Copies the files into media/fonts/, records them in media/provenance.json and
declares them in the theme's fonts (appearance §3.3): in the app's own theme
atom (atoms/appearance/<theme>/manifest.json) when app/definitions/
appearance.json uses it, else in appearance.json theme.fonts.
Nothing is fetched when the app builds: fonts are the app's own files. Running
the command again changes nothing that is already there.

pwf font remove takes the family out of the theme's fonts (the same theme as
add chooses), deletes its files under media/fonts/ that no other theme of the
app still declares, with their media/provenance.json entries and the family's
licence text, and drops provenance entries of its files that are already gone
(a font removed by hand: MEDIA_PROVENANCE_PATH_MISSING).`,
  run: (args, io) => guard('font', io, () => runFont(args, io)),
}
