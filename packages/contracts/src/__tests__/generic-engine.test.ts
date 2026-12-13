import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The engine is generic: what is specific to one API, one identity provider, one host product or one customer is
 * data (a connector's declaration, an app's app.json, a pack), never code, a default, a comment or an example
 * here. EVERY source and test file of EVERY package is scanned; an allowance has to be listed below, by name.
 */
const PACKAGES = fileURLToPath(new URL('../../../', import.meta.url))

const BANNED = new RegExp(
  [
    'microsoft', 'sharepoint', '\\bentra\\b', '\\bazure\\b', 'office ?365', '\\bm365\\b', 'spfx', 'mexeda', 'intranet', 'msal', 'aadsts',
    'onedrive', 'drive ?item', 'siteHostname', 'sitePath', '\\bgraph\\b', 'phiwebs',
    // Sign-in providers are declared (`providers`), never named: the two vendor-named methods were removed. A quoted
    // method-like word (`'google'`, `"github"`) is the old method; words inside a URL, a file name or a comment about
    // analytics, site verification or a repository are not sign-in and are not matched.
    '([\'"`])(google|github)\\1',
  ].join('|'),
  'i'
)

const BANNED_WITHOUT_PHIWEBS = new RegExp(BANNED.source.replace('|phiwebs', ''), 'i')

/** The ONLY allowances. A line matching one of these may name a banned word. */
const ALLOWED: ReadonlyArray<{ readonly why: string; readonly line: RegExp }> = [
  { why: 'OData is an open standard (a filter dialect), not a vendor', line: /odata/i },
  { why: 'a module graph / dependency graph is a data structure', line: /(module|dependency|dep|import|whole|capability|surface) graph/i },
  { why: 'Open Graph is the link-preview standard', line: /open ?graph|og:/i },
  { why: 'the CSS colour keyword list', line: /aliceblue antiquewhite/ },
]

/**
 * ONE path allowance, for the word `phiwebs` only: the `pwf` command line's own client of the PhiWebs platform
 * (`pwf login`, `pwf logout` and `pwf whoami`, the market downloads of `pwf add`, `pwf create`, `pwf upgrade`,
 * `pwf outdated` and `pwf update`, `pwf licence verify`, `pwf doctor`'s session line, and the texts of `pwf mcp`).
 * It is a product integration of the CLI, not engine machinery: nothing in contracts, runner, runtime, compiler,
 * core, pack, embed or authoring may name it, and no sign-in method of an app does. A founder decision may extract
 * it from the engine; until then these files, and only these, may carry the word.
 *
 * `commands/packs.ts` (`pwf outdated`, `pwf update`) and `commands/licence.ts` (`pwf licence verify`, of the
 * `phiwebs-licence/1` file format) are listed because they talk to the PhiWebs market or read its licence file
 * and say so to the user. `pwf publish` and `pwf publish --status` are gone, and with them their files.
 */
const PHIWEBS_CLIENT: readonly RegExp[] = [
  /^cli\/src\/phiwebs\//,
  /^cli\/src\/mcp\//,
  /^cli\/src\/commands\/(add|create|doctor|font|licence|login|mcp|media|packs|upgrade)\.ts$/,
  /^cli\/src\/commands\/lib\/foundation-source\.ts$/,
  /^cli\/src\/index\.ts$/,
  /^cli\/src\/__tests__\/phiwebs\//,
  /^cli\/src\/__tests__\/(commands\/(create|doctor)\.test|mcp\/mcp\.test)\.ts$/,
]

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) yield* files(path)
    else if (/\.(tsx?|mjs|json)$/.test(entry)) yield path
  }
}

describe('the engine names no vendor, product, host environment or customer', () => {
  const sources = readdirSync(PACKAGES).flatMap((pkg) => {
    try {
      return [...files(join(PACKAGES, pkg, 'src'))]
    } catch {
      return []
    }
  })

  it('scans every package', () => {
    expect(sources.length).toBeGreaterThan(500)
  })

  it('has no banned word outside the listed allowances', () => {
    const hits: string[] = []
    for (const file of sources) {
      if (file.endsWith('generic-engine.test.ts')) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const client = /phiwebs/i.test(line) && !BANNED_WITHOUT_PHIWEBS.test(line) && PHIWEBS_CLIENT.some((re) => re.test(relative(PACKAGES, file).replace(/\\/g, '/')))
          if (BANNED.test(line) && !client && !ALLOWED.some((a) => a.line.test(line))) hits.push(`${relative(PACKAGES, file)}:${i + 1}: ${line.trim().slice(0, 110)}`)
        })
    }
    expect(hits).toEqual([])
  })
})
