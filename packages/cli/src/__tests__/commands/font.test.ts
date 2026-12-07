/**
 * `pwf font add` (appearance §3.3): a family's woff2 files into media/fonts/,
 * their licence beside them, provenance, and the theme's fonts — from a local
 * path, an https address or an npm package (a stubbed registry here), never at
 * build time, and idempotent.
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { writeTar } from '@pwfabric/pack'
import { fontAdd, fontFileIn, fontRemove } from '../../commands/font.js'
import { main } from '../../index.js'
import { capture, tempDir } from './helpers.js'

const FONT = fileURLToPath(new URL('../../__fixtures__/fonts/katex-caligraphic-regular.woff2', import.meta.url))
const LICENCE = fileURLToPath(new URL('../../__fixtures__/fonts/LICENSE.txt', import.meta.url))

async function appFolder(): Promise<string> {
  const root = await tempDir()
  await mkdir(join(root, 'app', 'definitions'), { recursive: true })
  await writeFile(join(root, 'app', 'definitions', 'appearance.json'), JSON.stringify({ theme: { colors: { primary: '#111111' } } }))
  return root
}
const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
const fontsOf = async (root: string) =>
  ((await json(join(root, 'app', 'definitions', 'appearance.json')))['theme'] as { fonts: { family: string; fallback?: string; files: Record<string, unknown>[] }[] }).fonts

describe('pwf font add --from <path>', () => {
  it('copies the files and the licence beside them, records provenance, declares the family — and changes nothing the second time', async () => {
    const root = await appFolder()
    const src = join(root, 'downloads')
    await mkdir(src, { recursive: true })
    await writeFile(join(src, 'cal-400.woff2'), await readFile(FONT))
    await writeFile(join(src, 'cal-700-italic.woff2'), await readFile(FONT))
    await writeFile(join(src, 'LICENSE.txt'), await readFile(LICENCE))
    const first = await fontAdd({ root, family: 'Caligraphic', from: 'downloads', fallback: 'serif', now: () => new Date('2026-11-22T00:00:00Z') })
    expect(first.written.sort()).toEqual(['media/fonts/caligraphic-LICENSE.txt', 'media/fonts/caligraphic-cal-400.woff2', 'media/fonts/caligraphic-cal-700-italic.woff2'])
    expect(first.declared).toBe(true)
    expect(await fontsOf(root)).toEqual([
      {
        family: 'Caligraphic',
        fallback: 'serif',
        files: [
          { src: 'media/fonts/caligraphic-cal-400.woff2', weight: 400 },
          { src: 'media/fonts/caligraphic-cal-700-italic.woff2', weight: 700, style: 'italic' },
        ],
      },
    ])
    const provenance = (await json(join(root, 'media', 'provenance.json')))['items'] as { path: string; hash: string }[]
    expect(provenance.map((i) => i.path).sort()).toEqual(['media/fonts/caligraphic-cal-400.woff2', 'media/fonts/caligraphic-cal-700-italic.woff2'])
    expect(provenance[0]?.hash).toMatch(/^sha256:[0-9a-f]{64}$/)

    const again = await fontAdd({ root, family: 'Caligraphic', from: 'downloads', fallback: 'serif' })
    expect(again.written).toEqual([])
    expect(again.declared).toBe(false)
    expect(await fontsOf(root)).toHaveLength(1)
  })

  it('records no origin for a local path: a folder on this machine is no address (provenance origin is a URL)', async () => {
    const root = await appFolder()
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    await fontAdd({ root, family: 'Caligraphic', from: 'cal.woff2' })
    const outside = await tempDir()
    await writeFile(join(outside, 'cal-700.woff2'), await readFile(FONT))
    await fontAdd({ root, family: 'Caligraphic', from: join(outside, 'cal-700.woff2'), weights: ['700'] })
    const items = (await json(join(root, 'media', 'provenance.json')))['items'] as Record<string, unknown>[]
    expect(items).toHaveLength(2)
    for (const item of items) {
      expect(item).not.toHaveProperty('origin')
      expect(JSON.stringify(item)).not.toContain(basename(outside))
    }
  })

  it('copies the licence from the folder above the files, where a font package keeps it (files/ beside LICENSE)', async () => {
    const root = await appFolder()
    const pkg = await tempDir()
    await mkdir(join(pkg, 'files'), { recursive: true })
    await writeFile(join(pkg, 'files', 'caligraphic-latin-400-normal.woff2'), await readFile(FONT))
    await writeFile(join(pkg, 'OFL.txt'), await readFile(LICENCE))
    const r = await fontAdd({ root, family: 'Caligraphic', from: join(pkg, 'files') })
    expect(r.written.sort()).toEqual(['media/fonts/caligraphic-OFL.txt', 'media/fonts/caligraphic-latin-400-normal.woff2'])
    expect(await readFile(join(root, 'media', 'fonts', 'caligraphic-OFL.txt'))).toEqual(await readFile(LICENCE))
    // A single file names its folder the same way.
    const one = await appFolder()
    const single = await fontAdd({ root: one, family: 'Caligraphic', from: join(pkg, 'files', 'caligraphic-latin-400-normal.woff2') })
    expect(single.written).toContain('media/fonts/caligraphic-OFL.txt')
    // A licence beside the files wins over one above them.
    await writeFile(join(pkg, 'files', 'LICENSE'), 'beside')
    const both = await appFolder()
    await fontAdd({ root: both, family: 'Caligraphic', from: join(pkg, 'files') })
    expect(await readFile(join(both, 'media', 'fonts', 'caligraphic-LICENSE.txt'), 'utf8')).toBe('beside')
    expect(existsSync(join(both, 'media', 'fonts', 'caligraphic-OFL.txt'))).toBe(false)
  })

  it('copies no licence when there is none beside the files or above them', async () => {
    const root = await appFolder()
    const pkg = await tempDir()
    await mkdir(join(pkg, 'files'), { recursive: true })
    await writeFile(join(pkg, 'files', 'cal.woff2'), await readFile(FONT))
    const r = await fontAdd({ root, family: 'Caligraphic', from: join(pkg, 'files') })
    expect(r.written).toEqual(['media/fonts/caligraphic-cal.woff2'])
  })

  it('refuses a file that is not woff2', async () => {
    const root = await appFolder()
    await writeFile(join(root, 'x.woff2'), 'not a font, just text here')
    await expect(fontAdd({ root, family: 'X', from: 'x.woff2' })).rejects.toMatchObject({ code: 'FONT_FILE_INVALID' })
  })

  it('runs as a command: pwf font add', async () => {
    const root = await appFolder()
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    const c = capture(root)
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2', '--weight', '100 900'], c.io)).toBe(0)
    expect(c.out.join('\n')).toContain('Declared Caligraphic')
    expect((await fontsOf(root))[0]?.files).toEqual([{ src: 'media/fonts/caligraphic-cal.woff2', weight: '100 900' }])
    expect(await main(['font', 'add', 'Caligraphic'], capture(root).io)).toBe(2)
  })
})

describe('pwf font add --from <https> and npm:<package>', () => {
  it('downloads one file from an https address', async () => {
    const root = await appFolder()
    const bytes = new Uint8Array(await readFile(FONT))
    const fetchStub = (async (url: string) => {
      expect(url).toBe('https://cdn.example.com/fonts/cal.woff2')
      return new Response(bytes)
    }) as unknown as typeof fetch
    const r = await fontAdd({ root, family: 'Caligraphic', from: 'https://cdn.example.com/fonts/cal.woff2', fetch: fetchStub })
    expect(r.written).toEqual(['media/fonts/caligraphic-cal.woff2'])
    const items = (await json(join(root, 'media', 'provenance.json')))['items'] as Record<string, unknown>[]
    expect(items[0]?.['origin']).toBe('https://cdn.example.com/fonts/cal.woff2')
  })

  it('takes the asked weights and styles of a Fontsource package, latin and latin-ext only, with their unicode-range and the licence', async () => {
    const root = await appFolder()
    const font = new Uint8Array(await readFile(FONT))
    const enc = new TextEncoder()
    const css = `@font-face{font-family:'Inter';src:url(./files/inter-latin-400-normal.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131;}
@font-face{font-family:'Inter';src:url(./files/inter-latin-ext-400-normal.woff2) format('woff2');unicode-range:U+0100-02BA;}`
    const tgz = gzipSync(
      writeTar(
        new Map<string, Uint8Array>([
          ['package/package.json', enc.encode('{"name":"@fontsource/inter"}')],
          ['package/LICENSE', enc.encode('SIL Open Font License 1.1')],
          ['package/index.css', enc.encode(css)],
          ['package/files/inter-latin-400-normal.woff2', font],
          ['package/files/inter-latin-ext-400-normal.woff2', font],
          ['package/files/inter-cyrillic-400-normal.woff2', font],
          ['package/files/inter-latin-700-normal.woff2', font],
          ['package/files/inter-latin-400-italic.woff2', font],
        ])
      )
    )
    const asked: string[] = []
    const fetchStub = (async (url: string) => {
      asked.push(url)
      if (url === 'https://registry.npmjs.org/@fontsource%2finter/5.1.0') {
        return Response.json({ version: '5.1.0', license: 'OFL-1.1', dist: { tarball: 'https://registry.npmjs.org/@fontsource/inter/-/inter-5.1.0.tgz' } })
      }
      if (url.endsWith('inter-5.1.0.tgz')) return new Response(tgz)
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    const r = await fontAdd({ root, family: 'Inter', from: 'npm:@fontsource/inter@5.1.0', weights: ['400'], fetch: fetchStub })
    expect(r.written.sort()).toEqual(['media/fonts/inter-LICENSE.txt', 'media/fonts/inter-latin-400-normal.woff2', 'media/fonts/inter-latin-ext-400-normal.woff2'])
    expect((await fontsOf(root))[0]?.files).toEqual([
      { src: 'media/fonts/inter-latin-400-normal.woff2', weight: 400, unicodeRange: 'U+0000-00FF, U+0131' },
      { src: 'media/fonts/inter-latin-ext-400-normal.woff2', weight: 400, unicodeRange: 'U+0100-02BA' },
    ])
    const provenance = (await json(join(root, 'media', 'provenance.json')))['items'] as { license?: string; origin?: string }[]
    expect(provenance[0]).toMatchObject({ license: 'OFL-1.1', origin: 'https://www.npmjs.com/package/@fontsource/inter/v/5.1.0' })
    expect(asked).toHaveLength(2)
  })
})

describe('pwf font add: weights, the family’s category and where the theme is', () => {
  it('takes a weight or a range from 1 to 1000', async () => {
    const root = await appFolder()
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2', '--weight', '100 1000'], capture(root).io)).toBe(0)
    expect((await fontsOf(root))[0]?.files).toEqual([{ src: 'media/fonts/caligraphic-cal.woff2', weight: '100 1000' }])
    for (const bad of ['0', '1001', '900 100', '100 1001', 'bold']) {
      expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2', '--weight', bad], capture(root).io), bad).toBe(2)
    }
    await expect(fontAdd({ root, family: 'Odd', from: 'cal.woff2', weights: ['950'] })).resolves.toMatchObject({ declared: true })
  })

  it('declares a Fontsource family’s category as its fallback, its variable range from the package, and hints the stack with it', async () => {
    const root = await appFolder()
    const font = new Uint8Array(await readFile(FONT))
    const enc = new TextEncoder()
    const tgz = gzipSync(
      writeTar(
        new Map<string, Uint8Array>([
          ['package/package.json', enc.encode('{"name":"@fontsource-variable/newsreader"}')],
          ['package/metadata.json', enc.encode(JSON.stringify({ family: 'Newsreader', category: 'serif', variable: { wght: { default: '400', min: '200', max: '800', step: '1' } } }))],
          ['package/files/newsreader-latin-wght-normal.woff2', font],
        ])
      )
    )
    const fetchStub = (async (url: string) => {
      if (url.startsWith('https://registry.npmjs.org/@fontsource-variable%2fnewsreader/')) {
        return Response.json({ version: '5.3.0', license: 'OFL-1.1', dist: { tarball: 'https://registry.npmjs.org/@fontsource-variable/newsreader/-/newsreader-5.3.0.tgz' } })
      }
      if (url.endsWith('newsreader-5.3.0.tgz')) return new Response(tgz)
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    const r = await fontAdd({ root, family: 'Newsreader', from: 'npm:@fontsource-variable/newsreader', weights: ['200 800'], fetch: fetchStub })
    expect(r.fallback).toBe('serif')
    expect(await fontsOf(root)).toEqual([{ family: 'Newsreader', fallback: 'serif', files: [{ src: 'media/fonts/newsreader-latin-wght-normal.woff2', weight: '200 800' }] }])

    await writeFile(join(root, 'mono.woff2'), font)
    const c = capture(root)
    expect(await main(['font', 'add', 'Mono Face', '--from', 'mono.woff2', '--fallback', 'monospace'], c.io)).toBe(0)
    expect(c.out.join('\n')).toContain('"Mono Face, monospace"')
  })

  it('writes the fonts into the app’s own theme atom when appearance.json uses it', async () => {
    const root = await appFolder()
    const atom = join(root, 'atoms', 'appearance', 'brand', 'manifest.json')
    await mkdir(join(atom, '..'), { recursive: true })
    await writeFile(atom, JSON.stringify({ id: 'theme-brand', kind: 'ui-appearance', theme: { colors: { primary: '#123456' } } }))
    const appearance = JSON.stringify({ use: 'brand', theme: { colors: { accent: '#654321' } } })
    await writeFile(join(root, 'app', 'definitions', 'appearance.json'), appearance)
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    const c = capture(root)
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2'], c.io), c.text()).toBe(0)
    expect(c.out.join('\n')).toContain('Declared Caligraphic in atoms/appearance/brand/manifest.json theme.fonts')
    expect(await readFile(join(root, 'app', 'definitions', 'appearance.json'), 'utf8')).toBe(appearance)
    const manifest = await json(atom)
    expect(manifest['theme']).toEqual({ colors: { primary: '#123456' }, fonts: [{ family: 'Caligraphic', files: [{ src: 'media/fonts/caligraphic-cal.woff2', weight: 400 }] }] })
  })
})

describe('pwf font add --subset', () => {
  async function fontsource(root: string) {
    const font = new Uint8Array(await readFile(FONT))
    const enc = new TextEncoder()
    const css = ['latin', 'latin-ext', 'greek', 'cyrillic-ext']
      .map((s, i) => `@font-face{font-family:'Inter';src:url(./files/inter-${s}-400-normal.woff2) format('woff2');unicode-range:U+0${i}00-0${i}FF;}`)
      .join('\n')
    const tgz = gzipSync(
      writeTar(
        new Map<string, Uint8Array>([
          ['package/metadata.json', enc.encode(JSON.stringify({ id: 'inter', category: 'sans-serif', subsets: ['cyrillic-ext', 'greek', 'latin', 'latin-ext'] }))],
          ['package/400.css', enc.encode(css)],
          ...['latin', 'latin-ext', 'greek', 'cyrillic-ext'].map((s) => [`package/files/inter-${s}-400-normal.woff2`, font] as [string, Uint8Array]),
        ])
      )
    )
    const fetchStub = (async (url: string) => {
      if (url.startsWith('https://registry.npmjs.org/@fontsource%2finter/')) return Response.json({ version: '5.3.0', dist: { tarball: 'https://registry.npmjs.org/@fontsource/inter/-/inter-5.3.0.tgz' } })
      if (url.endsWith('inter-5.3.0.tgz')) return new Response(tgz)
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    void root
    return fetchStub
  }
  const srcs = async (root: string) => ((await fontsOf(root))[0]?.files ?? []).map((f) => `${String(f['src'])} ${String(f['unicodeRange'])}`)

  it('takes latin and latin-ext by default, the subsets named, or all — each with its unicode-range', async () => {
    const plain = await appFolder()
    await fontAdd({ root: plain, family: 'Inter', from: 'npm:@fontsource/inter', fetch: await fontsource(plain) })
    expect(await srcs(plain)).toEqual(['media/fonts/inter-latin-400-normal.woff2 U+0000-00FF', 'media/fonts/inter-latin-ext-400-normal.woff2 U+0100-01FF'])

    const greek = await appFolder()
    await fontAdd({ root: greek, family: 'Inter', from: 'npm:@fontsource/inter', subsets: ['latin', 'greek'], fetch: await fontsource(greek) })
    expect(await srcs(greek)).toEqual(['media/fonts/inter-greek-400-normal.woff2 U+0200-02FF', 'media/fonts/inter-latin-400-normal.woff2 U+0000-00FF'])

    const all = await appFolder()
    await fontAdd({ root: all, family: 'Inter', from: 'npm:@fontsource/inter', subsets: ['all'], fetch: await fontsource(all) })
    expect(await srcs(all)).toHaveLength(4)

    const none = await appFolder()
    await expect(fontAdd({ root: none, family: 'Inter', from: 'npm:@fontsource/inter', subsets: ['klingon'], fetch: await fontsource(none) })).rejects.toThrow(/klingon.*cyrillic-ext, greek, latin, latin-ext/)
  })
})

describe('pwf font add list flags', () => {
  it('takes a comma list or the flag repeated, and says so when given a space-separated list', async () => {
    const root = await appFolder()
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    expect(await main(['font', 'add', 'A', '--from', 'cal.woff2', '--weight', '400,700', '--style', 'normal,italic'], capture(root).io)).toBe(0)
    expect(await main(['font', 'add', 'B', '--from', 'cal.woff2', '--weight', '400', '--weight', '700', '--style', 'normal', '--style', 'italic'], capture(root).io)).toBe(0)
    const c = capture(root)
    expect(await main(['font', 'add', 'C', '--from', 'cal.woff2', '--subset', 'latin', 'latin-ext', 'greek'], c.io)).toBe(2)
    expect(c.err.join('\n')).toContain('unexpected argument "latin-ext": give a list with commas (--subset latin,latin-ext) or the flag again (--subset latin --subset latin-ext)')
    const help = capture(root)
    await main(['font', '--help'], help.io)
    expect(help.text()).toContain('[--weight <w>[,<w>]]… [--style <s>[,<s>]]… [--subset <name>[,<name>]|all]…')
  })
})

describe('pwf font add --theme and pwf font remove', () => {
  // Before: `font add` wrote only into the theme appearance.json
  // uses, so a second theme (a page's appearance.use) needed a switch; fonts
  // removed by hand left their provenance (MEDIA_PROVENANCE_PATH_MISSING).
  async function twoThemes(): Promise<{ root: string; atom: (id: string) => string }> {
    const root = await appFolder()
    const atom = (id: string) => join(root, 'atoms', 'appearance', id, 'manifest.json')
    for (const id of ['beton', 'beton-cafe']) {
      await mkdir(join(atom(id), '..'), { recursive: true })
      await writeFile(atom(id), JSON.stringify({ id: `theme-${id}`, kind: 'ui-appearance', theme: { colors: { primary: '#123456' } } }))
    }
    await writeFile(join(root, 'app', 'definitions', 'appearance.json'), JSON.stringify({ use: 'theme-beton' }))
    await writeFile(join(root, 'cal.woff2'), await readFile(FONT))
    await writeFile(join(root, 'LICENSE.txt'), await readFile(LICENCE))
    return { root, atom }
  }
  const familiesIn = async (path: string) => (((await json(path))['theme'] as { fonts?: { family: string }[] }).fonts ?? []).map((f) => f.family)

  it('--theme declares the family in another of the app’s own themes; an unknown one is refused with the app’s themes', async () => {
    const { root, atom } = await twoThemes()
    const c = capture(root)
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2', '--theme', 'beton-cafe'], c.io), c.text()).toBe(0)
    expect(c.out.join('\n')).toContain('Declared Caligraphic in atoms/appearance/beton-cafe/manifest.json theme.fonts')
    expect(await familiesIn(atom('beton-cafe'))).toEqual(['Caligraphic'])
    expect(await familiesIn(atom('beton'))).toEqual([])
    const bad = capture(root)
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2', '--theme', 'zinc'], bad.io)).not.toBe(0)
    expect(bad.text()).toContain('its own: beton, beton-cafe')
  })

  it('remove takes the family out of the theme, deletes its files, licence and records, and keeps what another theme still declares', async () => {
    const { root, atom } = await twoThemes()
    await mkdir(join(root, 'dl'), { recursive: true })
    await writeFile(join(root, 'dl', 'cal.woff2'), await readFile(FONT))
    await writeFile(join(root, 'dl', 'LICENSE.txt'), await readFile(LICENCE))
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'dl'], capture(root).io)).toBe(0)
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'dl', '--theme', 'beton-cafe'], capture(root).io)).toBe(0)
    // Out of the default theme: the other still declares the file, so it stays.
    const first = capture(root)
    expect(await main(['font', 'remove', 'Caligraphic'], first.io), first.text()).toBe(0)
    expect(await familiesIn(atom('beton'))).toEqual([])
    expect(first.out.join('\n')).toContain('kept media/fonts/caligraphic-cal.woff2 (another theme declares it)')
    expect(existsSync(join(root, 'media', 'fonts', 'caligraphic-cal.woff2'))).toBe(true)
    // Out of the last theme: files, licence and records go; validate is clean of them.
    const last = capture(root)
    expect(await main(['font', 'remove', 'Caligraphic', '--theme', 'beton-cafe'], last.io), last.text()).toBe(0)
    expect(existsSync(join(root, 'media', 'fonts', 'caligraphic-cal.woff2'))).toBe(false)
    expect(existsSync(join(root, 'media', 'fonts', 'caligraphic-LICENSE.txt'))).toBe(false)
    expect((await json(join(root, 'media', 'provenance.json')))['items']).toEqual([])
  })

  it('remove cleans the records of a font whose files and declaration were taken out by hand', async () => {
    const { root, atom } = await twoThemes()
    expect(await main(['font', 'add', 'Caligraphic', '--from', 'cal.woff2'], capture(root).io)).toBe(0)
    await writeFile(atom('beton'), JSON.stringify({ id: 'theme-beton', kind: 'ui-appearance', theme: { colors: { primary: '#123456' } } }))
    await rm(join(root, 'media', 'fonts', 'caligraphic-cal.woff2'))
    const c = capture(root)
    expect(await main(['font', 'remove', 'Caligraphic'], c.io), c.text()).toBe(0)
    expect(c.out.join('\n')).toContain('unrecorded media/fonts/caligraphic-cal.woff2')
    expect((await json(join(root, 'media', 'provenance.json')))['items']).toEqual([])
    const none = capture(root)
    expect(await main(['font', 'remove', 'Caligraphic'], none.io)).not.toBe(0)
    expect(none.text()).toContain('Caligraphic is not declared in atoms/appearance/beton/manifest.json')
  })
})

describe('pwf font remove deletes only plain files under media/fonts/', () => {
  // An app folder may come from someone else (an imported .pwpack, a shared
  // repo): a theme or provenance src must never reach a file outside it.
  it('refuses traversal, absolute paths, backslashes, sub-folders and drive prefixes', () => {
    const root = join('/', 'app')
    const BS = String.fromCharCode(92)
    for (const src of [
      'media/fonts/../../../x',
      'media/fonts/..',
      'media/fonts/a/../../b',
      'media/fonts/sub/x.woff2',
      `media/fonts/..${BS}..${BS}x`,
      `media/fonts/${BS}etc${BS}passwd`,
      'media/fonts//etc/passwd',
      'media/fonts/C:x',
      'media/fonts/',
      '/etc/passwd',
      'media/other.woff2',
    ]) {
      expect(fontFileIn(root, src), src).toBeUndefined()
    }
    expect(fontFileIn(root, 'media/fonts/inter-latin-400.woff2')).toBe(resolve(root, 'media', 'fonts', 'inter-latin-400.woff2'))
  })

  it('a theme naming a file outside the app leaves it alone; a symbolic link is not deleted', async () => {
    const outer = await tempDir()
    const root = join(outer, 'app')
    await mkdir(join(root, 'app', 'definitions'), { recursive: true })
    await mkdir(join(root, 'media', 'fonts'), { recursive: true })
    const victim = join(outer, 'victim.txt')
    await writeFile(victim, 'keep me')
    await writeFile(join(root, 'media', 'fonts', 'evil-real.woff2'), 'x')
    await mkdir(join(root, 'media', 'fonts', 'evil-dir.woff2'))
    let linked = true
    try {
      await symlink(victim, join(root, 'media', 'fonts', 'evil-link.woff2'), 'file')
    } catch {
      linked = false // no symlink right on this machine (Windows without developer mode)
    }
    const files = [
      { src: 'media/fonts/../../victim.txt', weight: 400 },
      { src: 'media/fonts/../victim.txt', weight: 400 },
      { src: `media/fonts/..${String.fromCharCode(92)}..${String.fromCharCode(92)}victim.txt`, weight: 400 },
      { src: 'media/fonts/evil-link.woff2', weight: 400 },
      { src: 'media/fonts/evil-dir.woff2', weight: 400 },
      { src: 'media/fonts/evil-real.woff2', weight: 400 },
    ]
    await writeFile(join(root, 'app', 'definitions', 'appearance.json'), JSON.stringify({ theme: { fonts: [{ family: 'Evil', files }] } }))
    await writeFile(join(root, 'media', 'provenance.json'), JSON.stringify({ items: [{ path: 'media/fonts/../../victim.txt', hash: 'sha256:0', source: 'provided', createdAt: '2026-01-01T00:00:00Z' }] }))
    const result = await fontRemove({ root, family: 'Evil' })
    expect(await readFile(victim, 'utf8')).toBe('keep me')
    expect(result.deleted).toEqual(['media/fonts/evil-real.woff2'])
    if (linked) expect(existsSync(join(root, 'media', 'fonts', 'evil-link.woff2'))).toBe(true)
    expect(existsSync(join(root, 'media', 'fonts', 'evil-dir.woff2'))).toBe(true)
    // A record naming a path outside media/fonts/ is not the font's: it stays for validate to report.
    expect(result.unrecorded).toEqual([])
  })
})

describe('pwf font remove through a linked media/fonts folder', () => {
  it('deletes nothing when media/fonts (or media) is a symbolic link or junction to a folder outside the app', async () => {
    const outer = await tempDir()
    const root = join(outer, 'app')
    const elsewhere = join(outer, 'elsewhere')
    await mkdir(elsewhere, { recursive: true })
    await writeFile(join(elsewhere, 'evil.woff2'), 'keep me')
    await mkdir(join(root, 'app', 'definitions'), { recursive: true })
    await mkdir(join(root, 'media'), { recursive: true })
    try {
      // A junction needs no special right on Windows; elsewhere this is a directory symlink.
      await symlink(elsewhere, join(root, 'media', 'fonts'), 'junction')
    } catch {
      return // links cannot be made on this machine: nothing to test
    }
    await writeFile(join(root, 'app', 'definitions', 'appearance.json'), JSON.stringify({ theme: { fonts: [{ family: 'Evil', files: [{ src: 'media/fonts/evil.woff2', weight: 400 }] }] } }))
    const result = await fontRemove({ root, family: 'Evil' })
    expect(result.deleted).toEqual([])
    expect(await readFile(join(elsewhere, 'evil.woff2'), 'utf8')).toBe('keep me')
  })
})
