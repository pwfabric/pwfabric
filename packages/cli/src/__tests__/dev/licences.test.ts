/**
 * The licence notice a built pwapp carries: a comment at the head of the two
 * engine files that a minifier keeps, and the licence texts in `LICENSES/`.
 * A notice only: the build asks for no key and makes no licence check.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { LICENSOR, licenceBanner, licenceFiles, loadEngineLicences, withLicenceBanner, type EngineLicences } from '../../dev/licences.js'
import type { SourcePack } from '../../dev/sources.js'
import { makeApp, text } from './helpers.js'

vi.setConfig({ testTimeout: 90_000 })

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
})

/** The version of an engine package as it is on disk: the packages of one release need not share the CLI's version. */
const versionOf = async (pkg: string): Promise<string> =>
  (JSON.parse(await readFile(fileURLToPath(new URL(`../../../../${pkg}/package.json`, import.meta.url)), 'utf8')) as { version: string }).version

describe('the licence banner', () => {
  it('names the package, its version, the licence, the licensor and where to read more', () => {
    const banner = licenceBanner('@pwfabric/runner', '3.15.0', 'BUSL-1.1')
    expect(banner).toBe(
      `/*! @pwfabric/runner 3.15.0 | Business Source License 1.1 | (c) 2026 ${LICENSOR}\n    Production use is limited: see LICENSES/ in this app or https://pwfabric.com/licence */\n`
    )
    // One comment, closed once: nothing in it can end it early.
    expect(banner.match(/\*\//g)).toHaveLength(1)
    expect(LICENSOR).toContain('PhiMajor Solutions')
  })

  it('survives minification, as a legal comment', async () => {
    const source = withLicenceBanner('export function runApp() {\n  const unused = 1\n  return 42\n}\n', '@pwfabric/runner', '3.15.0')
    const min = await transform(source, { minify: true, format: 'esm' })
    expect(min.code).toContain(licenceBanner('@pwfabric/runner', '3.15.0', 'BUSL-1.1').trimEnd())
    expect(min.code).not.toContain('unused')
  })
})

describe('a built app', () => {
  it('heads the runner and the renderer with their licence, under the names the shell loads', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const r = await assemblePwapp(a.root, { cacheDir: null })
    expect(r.ok, r.diagnostics.map((d) => `${d.code} ${d.message}`).join('\n')).toBe(true)
    const names = [...r.files.keys()]
    const runner = names.find((n) => /^assets\/runner\.[0-9a-f]{8}\.js$/.test(n)) as string
    const embed = names.find((n) => /^assets\/embed\.[0-9a-f]{8}\.js$/.test(n)) as string
    expect(text(r.files.get(runner)).startsWith(licenceBanner('@pwfabric/runner', await versionOf('runner'), 'BUSL-1.1'))).toBe(true)
    expect(text(r.files.get(embed)).startsWith(licenceBanner('@pwfabric/runner', await versionOf('runner'), 'BUSL-1.1'))).toBe(true)
    // The names are content hashes of the files as served, and the shell asks for exactly those.
    const shell = text(r.files.get('index.html'))
    expect(shell).toContain(embed)
    expect(text(r.files.get(names.find((n) => /^assets\/boot\.[0-9a-f]{8}\.js$/.test(n)) as string))).toContain(runner.slice('assets/'.length))
  })

  it('carries the licence text of every engine package in it, and the third-party notices', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const r = await assemblePwapp(a.root, { cacheDir: null })
    for (const name of ['runner', 'runtime', 'core']) {
      const licence = text(r.files.get(`LICENSES/pwfabric-${name}-BUSL-1.1.txt`))
      expect(licence.startsWith('Business Source License 1.1'), name).toBe(true)
      expect(licence, name).toMatch(new RegExp(`^Licensed Work:\\s+@pwfabric/${name} ${(await versionOf(name)).replace(/\./g, '\\.')}$`, 'm'))
      expect(licence, name).toContain('Additional Use Grant:')
    }
    expect(text(r.files.get('LICENSES/pwfabric-contracts-Apache-2.0.txt'))).toContain('Apache License')
    // Nothing of the frozen authoring package or of the embed shim is installed with pwf any more.
    expect([...r.files.keys()].filter((n) => /pwfabric-(authoring|embed)-/.test(n))).toEqual([])
    const thirdParty = text(r.files.get('LICENSES/THIRD-PARTY-NOTICES.txt'))
    expect(thirdParty).toContain('react, react-dom, scheduler')
    expect(thirdParty).toContain('Copyright (c) Meta Platforms, Inc. and affiliates.')
    const readme = text(r.files.get('LICENSES/README.txt'))
    expect(readme).toContain(`@pwfabric/runner ${await versionOf('runner')}: Business Source License 1.1 (pwfabric-runner-BUSL-1.1.txt)`)
    expect(readme).toContain('belong to the author')
    // The Apache block code the renderer bundle carries is named next to the runner.
    expect(readme).not.toContain('former @pwfabric/authoring block code (Apache License 2.0')
    expect(readme).toContain('https://pwfabric.com/licence')
    // The fixture pack carries no LICENSE of its own, and the README says so.
    expect(readme).toContain('@pwpack/k/kit 1.0.0: the pack carries no LICENSE file')
  })

  it('refuses a public file that would replace a licence text', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    await mkdir(join(a.root, 'public', 'LICENSES'), { recursive: true })
    await writeFile(join(a.root, 'public', 'LICENSES', 'README.txt'), 'mine')
    const r = await assemblePwapp(a.root, { cacheDir: null })
    expect(r.diagnostics.filter((d) => d.code === 'APP_PUBLIC_RESERVED').map((d) => d.path)).toEqual(['public/LICENSES/README.txt'])
  })
})

describe('LICENSES/ for the packs an app pins', () => {
  const enc = new TextEncoder()
  const pack = (id: string, version: string, files: Record<string, string>): SourcePack =>
    ({ origin: 'pack', id, version, dir: '', label: '', folder: { files: new Map(Object.entries(files).map(([k, v]) => [k, enc.encode(v)])) } }) as unknown as SourcePack

  it('copies each pack LICENSE and NOTICE into a folder of its own and lists them', async () => {
    const engine: EngineLicences = await loadEngineLicences()
    const files = licenceFiles(engine, [
      pack('@pwpack/foundation', '3.8.0', { LICENSE: 'Proprietary. All rights reserved.\n…', NOTICE: 'Lucide (ISC)', 'pwpack.json': '{}', 'atoms/x.ts': 'x' }),
      pack('@pwpack/acme/cards', '1.0.0', { LICENSE: 'MIT' }),
      pack('@pwpack/bare', '0.1.0', {}),
    ])
    expect(text(files.get('LICENSES/packs/pwpack-foundation/LICENSE'))).toBe('Proprietary. All rights reserved.\n…')
    expect(text(files.get('LICENSES/packs/pwpack-foundation/NOTICE'))).toBe('Lucide (ISC)')
    expect(text(files.get('LICENSES/packs/pwpack-acme-cards/LICENSE'))).toBe('MIT')
    // Nothing else of a pack travels, and a pack without a LICENSE gets no folder.
    expect([...files.keys()].filter((k) => k.startsWith('LICENSES/packs/')).sort()).toEqual([
      'LICENSES/packs/pwpack-acme-cards/LICENSE',
      'LICENSES/packs/pwpack-foundation/LICENSE',
      'LICENSES/packs/pwpack-foundation/NOTICE',
    ])
    const readme = text(files.get('LICENSES/README.txt'))
    expect(readme).toContain('@pwpack/foundation 3.8.0: packs/pwpack-foundation/LICENSE, packs/pwpack-foundation/NOTICE')
    expect(readme).toContain('@pwpack/bare 0.1.0: the pack carries no LICENSE file')
  })
})
