/**
 * The licence notice a built pwapp carries.
 *
 * A pwapp holds copies of the engine: `assets/runner.<hash>.js` and
 * `assets/embed.<hash>.js`. Their licence asks that it is displayed on each
 * copy, and the third-party code inside them asks the same of its own. So the
 * build names the licence in a comment at the head of both files, and writes
 * the texts to `LICENSES/`:
 *
 *   LICENSES/README.txt                  which file of the app is under which licence
 *   LICENSES/pwfabric-<name>-<spdx>.txt  the LICENSE of each engine package in the app
 *   LICENSES/THIRD-PARTY-NOTICES.txt     the third-party code in the renderer
 *   LICENSES/packs/<pack>/LICENSE|NOTICE what each pinned pack carries
 *
 * This is a notice, nothing else: no key, no check, nothing is sent anywhere.
 */
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { SourcePack } from './sources.js'

const require = createRequire(import.meta.url)

/** The folder of the licence texts, at the root of the served folder. */
export const LICENCES_DIR = 'LICENSES'
/** Where the licence is explained. */
export const LICENCE_PAGE = 'https://pwfabric.com/licence'
/** The licensor of the engine packages, as their LICENSE files name it. */
export const LICENSOR = 'FİMAJOR YAZILIM VE BİLİŞİM TEKNOLOJİLERİ SANAYİ TİCARET LİMİTED ŞİRKETİ (PhiMajor Solutions)'

const LICENCE_NAMES: Readonly<Record<string, string>> = {
  'BUSL-1.1': 'Business Source License 1.1',
  'Apache-2.0': 'Apache License 2.0',
}

/** One engine package whose code a pwapp carries. */
export interface EngineLicence {
  /** `@pwfabric/runner` */
  readonly name: string
  readonly version: string
  /** Its SPDX id: `BUSL-1.1` or `Apache-2.0`. */
  readonly spdx: string
  /** Its LICENSE file. */
  readonly text: string
}

/** The licence texts of the engine a pwapp carries. */
export interface EngineLicences {
  readonly packages: readonly EngineLicence[]
  /** The renderer's third-party notices (`@pwfabric/runner`'s THIRD-PARTY-NOTICES.txt). */
  readonly thirdParty: string
}

/**
 * The comment at the head of an engine file. `/*!` marks a legal comment:
 * minifiers keep it. One line of who and what, one of where to read more.
 */
export function licenceBanner(name: string, version: string, spdx: string): string {
  const licence = LICENCE_NAMES[spdx] ?? spdx
  const more = spdx === 'BUSL-1.1' ? 'Production use is limited: see' : 'See'
  return `/*! ${name} ${version} | ${licence} | (c) 2026 ${LICENSOR}\n    ${more} ${LICENCES_DIR}/ in this app or ${LICENCE_PAGE} */\n`
}

/** `js` under its licence banner. */
export function withLicenceBanner(js: string, name: string, version: string, spdx = 'BUSL-1.1'): string {
  return licenceBanner(name, version, spdx) + js
}

/** The folder of the package `name`, found upwards from a file inside it. */
function packageRoot(name: string, file: string): string {
  let dir = dirname(file)
  for (;;) {
    const manifest = join(dir, 'package.json')
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name === name) return dir
    const parent = dirname(dir)
    if (parent === dir) throw new Error(`cannot find the package folder of ${name} above ${file}; reinstall pwf`)
    dir = parent
  }
}

async function engineLicence(name: string, root: string): Promise<EngineLicence> {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version?: unknown; license?: unknown }
  if (typeof manifest.version !== 'string' || typeof manifest.license !== 'string') throw new Error(`${root}/package.json names no version or licence`)
  return { name, version: manifest.version, spdx: manifest.license, text: await readFile(join(root, 'LICENSE'), 'utf8') }
}

let cached: Promise<EngineLicences> | null = null

/**
 * Reads the licences of the installed engine packages a pwapp carries (once
 * per process): the runner and its renderer; bundled into them, the runtime,
 * the core and the contracts.
 */
export function loadEngineLicences(): Promise<EngineLicences> {
  cached ??= (async () => {
    const embedFile = require.resolve('@pwfabric/runner/embed.js')
    const runnerRoot = packageRoot('@pwfabric/runner', embedFile)
    const fromRunner = createRequire(embedFile)
    const roots: [string, string][] = [
      ['@pwfabric/runner', runnerRoot],
      ['@pwfabric/runtime', packageRoot('@pwfabric/runtime', fromRunner.resolve('@pwfabric/runtime'))],
      ['@pwfabric/core', packageRoot('@pwfabric/core', require.resolve('@pwfabric/core'))],
      ['@pwfabric/contracts', packageRoot('@pwfabric/contracts', require.resolve('@pwfabric/contracts'))],
    ]
    const [packages, thirdParty] = await Promise.all([
      Promise.all(roots.map(([name, root]) => engineLicence(name, root))),
      readFile(join(runnerRoot, 'THIRD-PARTY-NOTICES.txt'), 'utf8'),
    ])
    return { packages, thirdParty }
  })()
  cached.catch(() => {
    cached = null
  })
  return cached
}

/** `@pwfabric/runner` + `BUSL-1.1` → `pwfabric-runner-BUSL-1.1.txt` */
function engineFileName(p: EngineLicence): string {
  return `${p.name.replace(/^@/, '').replace(/\//g, '-')}-${p.spdx}.txt`
}

/** `@pwpack/acme/cards` → `pwpack-acme-cards`: one folder name, safe on every host. */
function packFolderName(id: string): string {
  return id.replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-')
}

/** The pack documents that travel into a build, as their pack names them. */
const PACK_LICENCE_FILES = ['LICENSE', 'NOTICE'] as const

/**
 * The files of `LICENSES/`: the engine's texts, the renderer's third-party
 * notices, the LICENSE and NOTICE of each pinned pack that carries one, and a
 * README that says which part of the app each belongs to.
 */
export function licenceFiles(engine: EngineLicences, packs: readonly SourcePack[]): Map<string, Uint8Array> {
  const enc = new TextEncoder()
  const files = new Map<string, Uint8Array>()
  const of = (name: string): EngineLicence | undefined => engine.packages.find((p) => p.name === name)
  const line = (p: EngineLicence): string => `    ${p.name} ${p.version}: ${LICENCE_NAMES[p.spdx] ?? p.spdx} (${engineFileName(p)})`
  const lines = (names: readonly string[]): string[] => names.flatMap((n) => (of(n) ? [line(of(n) as EngineLicence)] : []))

  for (const p of engine.packages) files.set(`${LICENCES_DIR}/${engineFileName(p)}`, enc.encode(p.text))
  files.set(`${LICENCES_DIR}/THIRD-PARTY-NOTICES.txt`, enc.encode(engine.thirdParty))

  const packLines: string[] = []
  for (const pack of packs) {
    const carried = PACK_LICENCE_FILES.filter((f) => pack.folder.files.has(f))
    const dir = `packs/${packFolderName(pack.id)}`
    for (const f of carried) files.set(`${LICENCES_DIR}/${dir}/${f}`, pack.folder.files.get(f) as Uint8Array)
    packLines.push(`    ${pack.id} ${pack.version}: ${carried.length > 0 ? carried.map((f) => `${dir}/${f}`).join(', ') : 'the pack carries no LICENSE file; ask its publisher'}`)
  }

  const readme = [
    'Licences of the software in this app',
    '====================================',
    '',
    'This app was built with PWFabric (https://pwfabric.com).',
    '',
    'What the author of the app wrote (its pages, words, images, data and own',
    'blocks) and the HTML generated from it belong to the author. The files in',
    'this folder do not cover them. They cover the software of others that the',
    'app carries:',
    '',
    '  assets/runner.*.js, the runner',
    ...lines(['@pwfabric/runner', '@pwfabric/runtime', '@pwfabric/contracts']),
    '',
    '  assets/embed.*.js, the renderer (also in the runner package)',
    ...lines(['@pwfabric/runner', '@pwfabric/runtime', '@pwfabric/core', '@pwfabric/contracts']),
    '    it also carries the former @pwfabric/authoring block code (Apache License 2.0,',
    '    the same licensor), which now lives in the runner package: the Apache text of',
    '    @pwfabric/contracts in this folder covers it',
    '    third-party packages bundled into it: THIRD-PARTY-NOTICES.txt',
    '',
    ...(packLines.length > 0 ? ['  blocks/ and engines/, the compiled blocks of the packs the app uses', ...packLines, ''] : []),
    `The licensor of the @pwfabric packages is ${LICENSOR}.`,
    '',
    'The @pwfabric packages under the Business Source License 1.1 may be copied,',
    'changed, redistributed and used outside production by everyone. Their',
    'production use is limited: it is granted to an individual acting for',
    'themselves, for non-commercial purposes; any other production use needs a',
    'commercial licence. The exact terms are the Additional Use Grant in each',
    `licence text here; ${LICENCE_PAGE} explains them. A pack has the terms`,
    'of its own LICENSE. Keep this folder, and the comment at the head of the two',
    'engine files, when you publish or pass on the app.',
    '',
  ].join('\n')
  files.set(`${LICENCES_DIR}/README.txt`, enc.encode(readme))
  return files
}
