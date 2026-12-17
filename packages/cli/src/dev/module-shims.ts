/**
 * The shared module files of `kind: 'module'` host imports (core
 * `host-imports.ts`): a library the app serves as ONE file under `shims/`,
 * fetched by the browser only when a block on the page imports it.
 *
 * Each file is bundled here, at build time, from the packages its entries
 * name, at the version this CLI pins (package.json). Two builds of it:
 *
 * - `browser`: what the app serves (`shims/<file>`);
 * - `node`: what the static first paint evaluates when a block imports it
 *   (the package's own server build: Lit's touches no `document`).
 *
 * The package's licence goes into the app's `LICENSES/`.
 *
 * @module @pwfabric/cli/dev/module-shims
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { blockModuleShims } from '@pwfabric/core/host-imports'

const require = createRequire(import.meta.url)
/** This package's root: where its pinned libraries resolve from (src/dev or dist/dev → ../..). */
const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url))

export interface ModuleShim {
  /** The file the app serves. */
  readonly browser: string
  /** The same exports for the static first paint (an ES module). */
  readonly node: string
  /** The library's package name and licence text, for `LICENSES/`. */
  readonly licence: { readonly name: string; readonly version: string; readonly spdx: string; readonly text: string }
}

/** The package a specifier belongs to: `lit-html/directives/ref.js` → `lit-html`. */
function packageOf(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string)
}

async function bundle(packages: readonly string[], platform: 'browser' | 'node'): Promise<string> {
  const result = await build({
    stdin: { contents: packages.map((p) => `export * from ${JSON.stringify(p)}`).join('\n'), resolveDir: PACKAGE_ROOT, loader: 'js', sourcefile: 'shared-module.js' },
    bundle: true,
    write: false,
    format: 'esm',
    platform,
    conditions: platform === 'node' ? ['node', 'production'] : ['browser', 'production'],
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  })
  const out = result.outputFiles[0]
  if (!out) throw new Error(`no output for ${packages.join(', ')}`)
  return out.text
}

/** The folder of an installed package: up from its entry to the package.json that names it (its `exports` may hide package.json). */
async function packageDir(name: string): Promise<{ dir: string; pkg: { name: string; version: string; license?: string } }> {
  let dir = dirname(require.resolve(name, { paths: [PACKAGE_ROOT] }))
  for (;;) {
    try {
      const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string }
      if (pkg.name === name) return { dir, pkg }
    } catch {
      // not this folder
    }
    const up = dirname(dir)
    if (up === dir) throw new Error(`cannot find the package folder of ${name}`)
    dir = up
  }
}

async function licenceOf(name: string): Promise<ModuleShim['licence']> {
  const { dir, pkg } = await packageDir(name)
  const text = await readFile(join(dir, 'LICENSE'), 'utf8')
  return { name, version: pkg.version, spdx: pkg.license ?? 'SEE LICENSE', text }
}

async function buildAll(): Promise<Map<string, ModuleShim>> {
  const out = new Map<string, ModuleShim>()
  for (const { shim, packages } of blockModuleShims()) {
    const [browser, node, licence] = await Promise.all([bundle(packages, 'browser'), bundle(packages, 'node'), licenceOf(packageOf(packages[0] as string))])
    out.set(shim, { browser, node, licence })
  }
  return out
}

let cached: Promise<Map<string, ModuleShim>> | null = null

/** Every shared module file, built once per process. */
export function moduleShims(): Promise<Map<string, ModuleShim>> {
  cached ??= buildAll()
  cached.catch(() => { cached = null })
  return cached
}
