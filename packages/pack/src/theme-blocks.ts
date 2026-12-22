/**
 * A theme's `blocks` group checked against the blocks' manifests (appearance §3.4):
 * a block the app and its packs do not carry, a token its block does not
 * declare, a value that is not of the token's type, and a colour token set for
 * light only while the app can be drawn dark. All warnings: a theme that names
 * a knob wrongly draws the block's default, never a broken page.
 *
 * What is judged is the app's own: `app/definitions/appearance.json` (its
 * `theme`, `darkTheme`, or the `config` of a reference) and the app's own theme
 * atoms. A pack's theme is the pack's to validate.
 *
 * @module @pwfabric/pack/theme-blocks
 */
import { APPEARANCE_MODE_POLICIES, blockTokenDescriptors, blockTokenValueProblem, hasDarkPalette, type AppearanceModePolicy, type BlockTokenDescriptor } from '@pwfabric/contracts'
import { blockTypeNames, namedBlocksOf, nearestName, type BlockSource } from './block-props.js'
import type { PackFolder, PackIssue } from './types.js'

export const THEME_BLOCK_UNKNOWN = 'THEME_BLOCK_UNKNOWN'
export const THEME_BLOCK_TOKEN_UNKNOWN = 'THEME_BLOCK_TOKEN_UNKNOWN'
export const THEME_BLOCK_TOKEN_TYPE = 'THEME_BLOCK_TOKEN_TYPE'
export const THEME_BLOCK_TOKEN_NO_DARK = 'THEME_BLOCK_TOKEN_NO_DARK'
export const THEME_DARK_DERIVED = 'THEME_DARK_DERIVED'

const APPEARANCE = 'app/definitions/appearance.json'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function jsonAt(folder: PackFolder, path: string): unknown {
  const bytes = folder.files.get(path)
  if (!bytes) return undefined
  try {
    const text = new TextDecoder().decode(bytes)
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown
  } catch {
    return undefined
  }
}

/** Each block name a receipt (and so a theme) may use → the tokens its block declares. */
export function blockTokensCatalog(sources: readonly BlockSource[]): Map<string, BlockTokenDescriptor[]> {
  const out = new Map<string, BlockTokenDescriptor[]>()
  for (const block of namedBlocksOf(sources)) {
    const tokens = blockTokenDescriptors(block.manifest)
    for (const name of blockTypeNames(block.id, block.manifest)) if (!out.has(name)) out.set(name, tokens)
  }
  return out
}

/** The theme documents the app itself writes: its appearance and its own theme atoms. */
function ownThemeDocs(app: PackFolder): { path: string; doc: Record<string, unknown> }[] {
  const out: { path: string; doc: Record<string, unknown> }[] = []
  const appearance = jsonAt(app, APPEARANCE)
  if (isRecord(appearance)) out.push({ path: APPEARANCE, doc: isRecord(appearance['config']) ? appearance['config'] : appearance })
  for (const path of [...app.files.keys()].filter((p) => /^atoms\/appearance\/[^/]+\/manifest\.json$/.test(p)).sort()) {
    const doc = jsonAt(app, path)
    if (isRecord(doc)) out.push({ path, doc })
  }
  return out
}

/** The policy a config states in `mode.policy`, or undefined when it states none (or one that is not known). */
function statedAppearancePolicy(config: Record<string, unknown> | undefined): AppearanceModePolicy | undefined {
  const mode = config?.['mode']
  const policy = isRecord(mode) ? mode['policy'] : undefined
  return APPEARANCE_MODE_POLICIES.includes(policy as AppearanceModePolicy) ? (policy as AppearanceModePolicy) : undefined
}

/** The app's appearance configuration (`config` of a reference, else the document). */
function appConfig(app: PackFolder): Record<string, unknown> | undefined {
  const appearance = jsonAt(app, APPEARANCE)
  const config = isRecord(appearance) && isRecord(appearance['config']) ? appearance['config'] : appearance
  return isRecord(config) ? config : undefined
}

/**
 * The theme a name points at among the sources' `ui-appearance` atoms, matched
 * as the build matches `use`: as given, as `theme-<name>`, then bare; the app's
 * own atoms first.
 */
function themeManifest(name: string, sources: readonly BlockSource[]): Record<string, unknown> | undefined {
  const bare = name.trim().replace(/^(appearance|theme)-/, '')
  const themes: { id: string; doc: Record<string, unknown> }[] = []
  for (const source of sources) {
    for (const ref of source.atoms) {
      if (ref.kind !== 'ui-appearance') continue
      const doc = jsonAt(source.folder, ref.relPath)
      if (isRecord(doc)) themes.push({ id: ref.id, doc })
    }
  }
  for (const wanted of [name.trim(), `theme-${bare}`, bare]) {
    const hit = themes.find((t) => t.id === wanted || t.doc['id'] === wanted)
    if (hit) return hit.doc
  }
  return undefined
}

/**
 * Whether the app's appearance, resolved, carries a dark palette: its own
 * non-empty `darkTheme`, or one of the theme it wears (`use`) and that theme's
 * bases (`extends`). A name nothing carries carries none (THEME_NOT_FOUND is
 * its own finding).
 */
function carriesDarkPalette(app: PackFolder, sources: readonly BlockSource[]): boolean {
  const config = appConfig(app)
  if (!config) return false
  if (hasDarkPalette(config['darkTheme'])) return true
  const seen = new Set<Record<string, unknown>>()
  let name: unknown = config['use']
  while (typeof name === 'string' && name.trim() && name !== 'default') {
    const theme = themeManifest(name, sources)
    if (!theme || seen.has(theme)) return false
    seen.add(theme)
    if (hasDarkPalette(theme['darkTheme'])) return true
    name = theme['extends']
  }
  return false
}

/**
 * Whether the app may be drawn dark (appearance §4): the policy it states is not
 * `light`; with none stated, it carries a dark palette.
 */
function mayBeDark(app: PackFolder, sources: readonly BlockSource[]): boolean {
  const stated = statedAppearancePolicy(appConfig(app))
  return stated ? stated !== 'light' : carriesDarkPalette(app, sources)
}

/**
 * THEME_DARK_DERIVED (appearance §4): the app states `system` or `dark` and
 * carries no dark palette, so every dark colour is derived from the light
 * tokens — a dark page nobody chose the colours of. A warning: the derived
 * palette keeps the contrast lines.
 */
export function checkDarkPalette(app: PackFolder, sources: readonly BlockSource[]): PackIssue[] {
  const stated = statedAppearancePolicy(appConfig(app))
  if (stated !== 'system' && stated !== 'dark') return []
  if (carriesDarkPalette(app, sources)) return []
  return [
    {
      severity: 'warning',
      code: THEME_DARK_DERIVED,
      path: APPEARANCE,
      message: `mode.policy is "${stated}" but the app carries no dark palette (no "darkTheme" in its appearance or in the theme it wears), so every dark colour is derived from the light theme. Write a "darkTheme", wear a theme that has one, or set mode.policy to "light"`,
    },
  ]
}

/**
 * The findings for the app's theme `blocks` groups. `sources` are the app and its
 * pinned packs in resolution order (as `pwf validate` loads them).
 *
 * `judgeNames: false` when the folder requires packs that are not among
 * `sources` (a pack folder validated on its own, a theme pack that styles
 * another pack's blocks): a block name may belong to one of those, so an
 * unknown name is not reported. The tokens of a block it does know are still
 * checked.
 */
export function checkThemeBlocks(app: PackFolder, sources: readonly BlockSource[], options: { readonly judgeNames?: boolean } = {}): PackIssue[] {
  const judgeNames = options.judgeNames ?? true
  const catalog = blockTokensCatalog(sources)
  const issues: PackIssue[] = []
  const dark = mayBeDark(app, sources)
  // A colour set in some theme's light blocks and in none of the dark ones.
  const lightColours = new Map<string, string>()
  const darkSet = new Set<string>()
  for (const { path, doc } of ownThemeDocs(app)) {
    for (const scheme of ['theme', 'darkTheme'] as const) {
      const set = doc[scheme]
      const blocks = isRecord(set) ? set['blocks'] : undefined
      if (blocks === undefined) continue
      const at = `${scheme}.blocks`
      if (!isRecord(blocks)) {
        issues.push({ severity: 'warning', code: THEME_BLOCK_UNKNOWN, path, message: `${at} is not an object of block names` })
        continue
      }
      for (const [block, tokens] of Object.entries(blocks)) {
        const declared = catalog.get(block)
        if (!declared) {
          if (!judgeNames) continue
          const near = nearestName(block, [...catalog.keys()])
          issues.push({ severity: 'warning', code: THEME_BLOCK_UNKNOWN, path, message: `${at}.${block}: no block the app or its packs carry is named "${block}"${near ? `; did you mean "${near}"?` : ''}` })
          continue
        }
        if (!isRecord(tokens)) {
          issues.push({ severity: 'warning', code: THEME_BLOCK_TOKEN_TYPE, path, message: `${at}.${block} is not an object of token values` })
          continue
        }
        for (const [token, value] of Object.entries(tokens)) {
          const d = declared.find((t) => t.name === token)
          if (!d) {
            const names = declared.map((t) => t.name)
            const near = nearestName(token, names)
            issues.push({
              severity: 'warning',
              code: THEME_BLOCK_TOKEN_UNKNOWN,
              path,
              message: `${at}.${block}.${token}: the ${block} block declares no token "${token}"${near ? `; did you mean "${near}"?` : names.length ? ` (it declares ${names.join(', ')})` : ' (it declares none)'}`,
            })
            continue
          }
          const problem = blockTokenValueProblem(d.type, value)
          if (problem) {
            issues.push({ severity: 'warning', code: THEME_BLOCK_TOKEN_TYPE, path, message: `${at}.${block}.${token}: ${JSON.stringify(value)} ${problem}; it is a ${d.type} (the block draws ${d.default} instead)` })
            continue
          }
          // A var() reference follows the scheme by itself, and a #hex colour
          // is moved onto the dark ground by the build (5.3); only another
          // literal colour (rgb(), a name …) is drawn dark as written.
          if (d.type === 'color' && !/^var\(/.test(String(value).trim()) && !/^#[0-9a-f]{3,8}$/i.test(String(value).trim())) {
            const key = `${block}.${token}`
            if (scheme === 'theme') lightColours.set(key, path)
            else darkSet.add(key)
          }
        }
      }
    }
  }
  if (dark) {
    for (const [key, path] of lightColours) {
      if (darkSet.has(key)) continue
      issues.push({
        severity: 'warning',
        code: THEME_BLOCK_TOKEN_NO_DARK,
        path,
        message: `theme.blocks.${key} is a colour set for light only that the dark scheme cannot derive (only a #hex colour is moved onto the dark ground), so dark draws the same value. Write it as a #hex, set darkTheme.blocks.${key} too, or set the app's mode policy to "light"`,
      })
    }
  }
  return issues
}
