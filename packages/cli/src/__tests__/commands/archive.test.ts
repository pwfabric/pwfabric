/**
 * `pwf archive`: the one-file .pwapp of a built app, opened by the readers
 * that open a .pwapp, and refused when there is no whole build to pack.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { readFolder, readPwpack, writeTar } from '@pwfabric/pack'
import { main } from '../../index.js'
import { buildProblems } from '../../commands/archive.js'
import { readBuiltOutput } from '../../commands/lib/built-output.js'
import { runRun } from '../../commands/run.js'
import { makeValidApp } from '../dev/helpers.js'
import { capture, tempDir } from './helpers.js'

vi.setConfig({ testTimeout: 90_000 })

async function built(...flags: string[]): Promise<{ root: string; name: string }> {
  const { root } = await makeValidApp()
  const c = capture(root)
  expect(await main(['build', ...flags], c.io), c.text()).toBe(0)
  const id = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { id: string; version: string }
  return { root, name: `${id.id.split('/').pop()}-${id.version}.pwapp` }
}

describe('pwf archive', () => {
  it('writes every file of the build, byte for byte, as <name>-<version>.pwapp, and pwf run serves it', async () => {
    const { root, name } = await built()
    const c = capture(root)
    expect(await main(['archive'], c.io), c.text()).toBe(0)
    expect(c.text()).toContain(name)

    const packed = await readPwpack(new Uint8Array(await readFile(join(root, name))))
    const folder = await readFolder(join(root, '.pwf', 'out'), { ignore: new Set() })
    expect([...packed.files.keys()].sort()).toEqual([...folder.files.keys()].sort())
    for (const [path, bytes] of folder.files) expect(Buffer.from(packed.files.get(path) as Uint8Array).equals(Buffer.from(bytes)), path).toBe(true)
    expect((await readBuiltOutput(join(root, name))).routes.length).toBeGreaterThan(0)

    let index = ''
    const code = await runRun({ positionals: [name], flags: { port: '0' } }, capture(root).io, {
      until: async (server) => void (index = await (await fetch(server.url)).text()),
    })
    expect(code).toBe(0)
    expect(index).toBe(new TextDecoder().decode(folder.files.get('index.html')))
  })

  it('gives the same bytes for the same build, wherever the build stands and whatever the system dropped in it', async () => {
    const { root } = await built('--out', 'site')
    const a = join(root, 'a.pwapp')
    expect(await main(['archive', 'site', '--out', a], capture(root).io)).toBe(0)
    const elsewhere = join(await tempDir(), 'copy')
    await rename(join(root, 'site'), elsewhere)
    await writeFile(join(elsewhere, 'Thumbs.db'), 'x')
    await writeFile(join(elsewhere, 'assets', '.DS_Store'), 'x')
    const cwd = await tempDir()
    await mkdir(join(cwd, 'deliver'))
    expect(await main(['archive', elsewhere, '--out', 'deliver'], capture(cwd).io)).toBe(0)
    const [file] = await readdir(join(cwd, 'deliver'))
    const b = await readFile(join(cwd, 'deliver', file as string))
    expect(b.equals(await readFile(a))).toBe(true)
    // No clock and no operating system in the gzip header.
    expect([...b.subarray(4, 10)]).toEqual([0, 0, 0, 0, 2, 3])
  })

  it('refuses an app that was not built, a folder that is no build and a path that is not there', async () => {
    const { root } = await makeValidApp()
    const cases: [string[], RegExp][] = [
      [[], /there is no build at .*run pwf build first/],
      [['app'], /is not a built app \(no index\.html\); run pwf build first/],
      [['nope'], /no such folder/],
      [['pwpack.json'], /is a file; give an app folder or a built folder/],
    ]
    for (const [args, said] of cases) {
      const c = capture(root)
      expect(await main(['archive', ...args], c.io)).toBe(1)
      expect(c.err.join('\n')).toMatch(said)
    }
    expect((await readdir(root)).filter((f) => f.endsWith('.pwapp'))).toEqual([])
  })

  it('refuses a build that is not whole, naming what is missing or changed, and writes nothing', async () => {
    const { root } = await built()
    const out = join(root, '.pwf', 'out')
    const blocks = (await readdir(join(out, 'blocks'))).filter((f) => f.endsWith('.mjs'))
    const boot = (await readdir(join(out, 'assets'))).find((f) => f.startsWith('boot.')) as string
    await rm(join(out, 'assets', boot))
    await writeFile(join(out, 'blocks', blocks[0] as string), 'changed')
    const c = capture(root)
    expect(await main(['archive'], c.io)).toBe(1)
    const said = c.err.join('\n')
    expect(said).toContain(`assets/${boot} is missing`)
    expect(said).toContain(`blocks/${blocks[0]} is not the file the build wrote`)
    expect(said).toContain('Run pwf build again; nothing written')
    expect((await readdir(root)).filter((f) => f.endsWith('.pwapp'))).toEqual([])
  })

  it('names every part a build cut short can lack', () => {
    const enc = new TextEncoder()
    expect(buildProblems(new Map([['publish.json', enc.encode('{}')]]))).toEqual([
      'index.html is missing',
      'blocks/manifest.json is missing',
      'pwpack/project.json is missing',
      'assets/embed.*.js is missing',
      'assets/runner.*.js is missing',
    ])
    const problems = buildProblems(
      new Map(
        Object.entries({
          'index.html': '<script type="importmap">{"imports":{"react":"./shims/react.mjs"}}</script><a href="./menu/">',
          'publish.json': '{not json',
          'blocks/manifest.json': '[{"moduleUrl":"blocks/a.mjs"},{"moduleUrl":"https://cdn.example.com/b.mjs"},7]',
          'pwpack/project.json': '{"surfaceReceiptFiles":{"home":"surfaces/home.receipt.json"}}',
          'assets/embed.1.js': '',
          'assets/runner.1.js': '',
        }).map(([k, v]) => [k, enc.encode(v)])
      )
    )
    expect(problems).toEqual(['publish.json is not readable JSON', 'shims/react.mjs is missing', 'pwpack/surfaces/home.receipt.json is missing', 'blocks/a.mjs is missing'])
  })

  it('refuses to write into the build it packs, and an app a reader would not open', async () => {
    const { root } = await built()
    const inside = capture(root)
    expect(await main(['archive', '--out', '.pwf/out/x.pwapp'], inside.io)).toBe(2)
    expect(inside.err.join('\n')).toMatch(/inside the build it packs/)
    expect(await main(['archive', '--out', '.pwf/out'], capture(root).io)).toBe(2)

    await writeFile(join(root, '.pwf', 'out', 'film.mp4'), new Uint8Array(20 * 1024 * 1024 + 1))
    const large = capture(root)
    expect(await main(['archive', '--out', 'x.pwapp'], large.io)).toBe(1)
    expect(large.err.join('\n')).toMatch(/ENTRY_TOO_LARGE: film\.mp4/)
    expect((await readdir(root)).filter((f) => f.endsWith('.pwapp'))).toEqual([])
  })

  it('says when pwpack.json has moved on since the build, and the archive is not reported on by validate', async () => {
    const { root, name } = await built()
    const file = join(root, 'pwpack.json')
    const identity = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    await writeFile(file, JSON.stringify({ ...identity, version: '9.9.9' }))
    const c = capture(root)
    expect(await main(['archive'], c.io)).toBe(0)
    expect(c.err.join('\n')).toMatch(/pwpack\.json now says 9\.9\.9/)
    expect(await readdir(root)).toContain(name)
    const v = capture(root)
    await main(['validate'], v.io)
    expect(v.text()).not.toContain('.pwapp')
  })

  it('a .pwapp packed with tar still opens', async () => {
    const { root } = await built()
    const { files } = await readFolder(join(root, '.pwf', 'out'), { ignore: new Set() })
    await writeFile(join(root, 'tar.pwapp'), gzipSync(writeTar(new Map([...files].map(([p, b]) => [`./${p}`, b])))))
    expect((await readBuiltOutput(join(root, 'tar.pwapp'))).files.size).toBe(files.size)
  })
})
