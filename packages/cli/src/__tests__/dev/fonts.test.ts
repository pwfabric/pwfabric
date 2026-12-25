/**
 * The app's own fonts (appearance §3.3, pwapp-format §2.3): served hashed
 * under assets/fonts/, an @font-face per file, the body family's regular file
 * preloaded, a "<Family> Fallback" stand-in computed from the file and named
 * in the stacks, font-src 'self' and no font service.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fontAssetsOf } from '../../dev/fonts.js'
import { assemblePwapp } from '../../dev/assemble.js'
import { main } from '../../index.js'
import { capture } from '../commands/helpers.js'
import { fallbackFaceOf, isWoff2, woff2Metrics } from '../../dev/font-file.js'
import { assembleRepinned, makeApp, PACK_REL, parse, text } from './helpers.js'

vi.setConfig({ testTimeout: 90_000 })

const FONT = fileURLToPath(new URL('../../__fixtures__/fonts/katex-caligraphic-regular.woff2', import.meta.url))

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
})

describe('a font description from a theme', () => {
  it('cannot end its @font-face rule', () => {
    const file = { src: 'media/fonts/x.woff2', weight: '400;}body{display:none', style: 'italic', unicodeRange: 'U+0000-00FF, U+0131' }
    const { css } = fontAssetsOf([{ family: 'X\n}body{display:none}', files: [file] }], new Map([[file.src, new Uint8Array(4)]]), {})
    expect(css).toContain('font-family: "X\\a }body{display:none}";')
    expect(css).not.toContain('font-weight')
    expect(css).toContain('  font-style: italic;\n  unicode-range: U+0000-00FF, U+0131;')
  })
})

describe('a WOFF2 file’s metrics', () => {
  it('reads units per em, the vertical metrics and the average advance out of the Brotli stream', async () => {
    const bytes = new Uint8Array(await readFile(FONT))
    expect(isWoff2(bytes)).toBe(true)
    const m = woff2Metrics(bytes)
    expect(typeof m).toBe('object')
    if (typeof m === 'string') return
    expect(m.unitsPerEm).toBe(1000)
    expect(m.ascent).toBeGreaterThan(0)
    expect(m.descent).toBeGreaterThan(0)
    expect(m.avgWidth).toBeGreaterThan(0)
    const face = fallbackFaceOf(m, 'sans-serif')
    expect(face.local).toBe('Arial')
    // The stand-in is the local font resized to the family's average advance.
    expect(face.sizeAdjust).toBeCloseTo((m.avgWidth / m.unitsPerEm / (913 / 2048)) * 100, 1)
    expect(face.ascent).toBeCloseTo((m.ascent / (m.unitsPerEm * face.sizeAdjust / 100)) * 100, 1)
  })

  // The stand-in a text-weighted average advance gives, as capsize and
  // fontaine compute it against the same local fonts: within ±0.5%.
  const reference = [
    { file: 'inter-latin-400-normal.woff2', kind: 'sans-serif', sizeAdjust: 107.12, ascent: 90.44, descent: 22.52, lineGap: 0 },
    { file: 'inter-latin-wght-normal.woff2', kind: 'sans-serif', sizeAdjust: 107.12, ascent: 90.44, descent: 22.52, lineGap: 0 },
    { file: 'newsreader-latin-400-normal.woff2', kind: 'serif', sizeAdjust: 105.48, ascent: 69.68, descent: 25.12, lineGap: 0 },
  ] as const
  for (const r of reference) {
    it(`matches the reference stand-in for ${r.file}`, async () => {
      const bytes = new Uint8Array(await readFile(fileURLToPath(new URL(`../../__fixtures__/fonts/${r.file}`, import.meta.url))))
      const m = woff2Metrics(bytes)
      if (typeof m === 'string') throw new Error(m)
      const face = fallbackFaceOf(m, r.kind)
      expect(face.local).toBe(r.kind === 'serif' ? 'Times New Roman' : 'Arial')
      for (const key of ['sizeAdjust', 'ascent', 'descent'] as const) {
        expect(Math.abs(face[key] / r[key] - 1), `${key} ${face[key]} vs ${r[key]}`).toBeLessThan(0.005)
      }
      expect(face.lineGap).toBe(r.lineGap)
    })
  }

  it('says why a file is not one', () => {
    expect(woff2Metrics(new TextEncoder().encode('not a font at all, just some bytes here, more than fifty of them'))).toBe('it is not a WOFF2 file')
  })
})

async function withFont(typography: Record<string, string> = { fontFamily: 'Caligraphic, sans-serif' }): Promise<string> {
  const a = await makeApp()
  cleanups.push(a.cleanup)
  await mkdir(join(a.root, 'media', 'fonts'), { recursive: true })
  await writeFile(join(a.root, 'media', 'fonts', 'caligraphic.woff2'), await readFile(FONT))
  await writeFile(join(a.root, 'media', 'fonts', 'LICENSE.txt'), 'MIT')
  const path = join(a.root, 'app', 'definitions', 'appearance.json')
  const appearance = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  const theme = (appearance['theme'] ?? {}) as Record<string, unknown>
  await writeFile(
    path,
    JSON.stringify({
      ...appearance,
      theme: {
        ...theme,
        typography: { ...((theme['typography'] as object) ?? {}), ...typography },
        fonts: [{ family: 'Caligraphic', fallback: 'sans-serif', files: [{ src: 'media/fonts/caligraphic.woff2', weight: 400 }] }],
      },
    })
  )
  return a.root
}

describe('an app’s own fonts in a build', () => {
  it('serves the file hashed, declares it and its stand-in, preloads it, and names the stand-in in the stack', async () => {
    const r = await assemblePwapp(await withFont(), { cacheDir: null })
    expect(r.ok, r.diagnostics.map((d) => `${d.code} ${d.message}`).join(' | ')).toBe(true)
    const served = [...r.files.keys()].find((f) => /^assets\/fonts\/caligraphic\.[0-9a-f]{8}\.woff2$/.test(f))
    expect(served).toBeDefined()
    const theme = text(r.files.get([...r.files.keys()].find((f) => /^assets\/theme\.[0-9a-f]{8}\.css$/.test(f)) as string))
    expect(theme).toContain(`src: url("./${(served as string).slice('assets/'.length)}") format("woff2");`)
    expect(theme).toContain('font-display: swap;')
    expect(theme).toMatch(/font-family: "Caligraphic Fallback";\n {2}src: local\("Arial"\);\n {2}size-adjust: [\d.]+%;\n {2}ascent-override: [\d.]+%;/)
    const html = text(r.files.get('index.html'))
    expect(html).toContain(`<link rel="preload" as="font" type="font/woff2" href="./${served as string}" crossorigin />`)
    const appearance = parse(r.files.get('pwpack/appearance.json')) as { theme: { typography: { fontFamily: string } } }
    expect(appearance.theme.typography.fontFamily).toBe('Caligraphic, "Caligraphic Fallback", sans-serif')
    // The licence text is served as it is; the font is served once, hashed.
    expect(r.files.has('pwpack/media/fonts/LICENSE.txt')).toBe(true)
    expect(r.files.has('pwpack/media/fonts/caligraphic.woff2')).toBe(false)
  })

  it("names no font service and no font origin: font-src is 'self'", async () => {
    const r = await assemblePwapp(await withFont(), { cacheDir: null })
    const html = text(r.files.get('index.html'))
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic/)
    const policy = (parse(r.files.get('publish.json')) as { csp: { policy: string } }).csp.policy
    expect(policy).toContain("font-src 'self';")
    expect(policy).not.toContain('googleapis')
  })

  it("warns when a file's metrics cannot be read (FONT_METRICS_UNREADABLE), and keeps a plain stand-in", async () => {
    const root = await withFont()
    // WOFF2 by its signature, but no tables to read.
    await writeFile(join(root, 'media', 'fonts', 'caligraphic.woff2'), new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...new Array(60).fill(0)]))
    const r = await assembleRepinned(root, { cacheDir: null })
    const warning = r.diagnostics.find((d) => d.code === 'FONT_METRICS_UNREADABLE')
    expect(warning?.severity).toBe('warning')
    expect(warning?.message).toContain('the text may move')
    const theme = text(r.files.get([...r.files.keys()].find((f) => /^assets\/theme\.[0-9a-f]{8}\.css$/.test(f)) as string))
    expect(theme).toMatch(/font-family: "Caligraphic Fallback";\n {2}src: local\("Arial"\);\n\}/)
    // A file that can be read gets no such warning.
    const fine = await assemblePwapp(await withFont(), { cacheDir: null })
    expect(fine.diagnostics.some((d) => d.code === 'FONT_METRICS_UNREADABLE')).toBe(false)
  })

  it('warns about a family named with no files, and draws its fallback', async () => {
    const r = await assemblePwapp(await withFont({ fontFamily: 'Caligraphic, sans-serif', headingFontFamily: 'Nunito, serif' }), { cacheDir: null })
    expect(r.diagnostics.filter((d) => d.code === 'FONT_FILES_MISSING').map((d) => d.message).join()).toContain('Nunito')
  })
})

describe('FONT_FILES_MISSING of the theme the app wears', () => {
  async function sand(typography: Record<string, string>): Promise<string> {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const manifest = join(a.root, ...PACK_REL, 'atoms', 'appearance', 'theme-sand', 'manifest.json')
    const doc = JSON.parse(await readFile(manifest, 'utf8')) as { theme: Record<string, unknown> }
    doc.theme = { ...doc.theme, typography: { ...(doc.theme['typography'] as Record<string, unknown>), ...typography } }
    await writeFile(manifest, JSON.stringify(doc))
    return a.root
  }
  const missing = (r: { diagnostics: readonly { code: string; message: string; path?: string }[] }) => r.diagnostics.filter((d) => d.code === 'FONT_FILES_MISSING')

  it('names each family a pack’s theme names without files, once', async () => {
    const r = await assembleRepinned(await sand({ headingFontFamily: 'Fraunces, serif' }), { cacheDir: null })
    const found = missing(r).map((f) => /"([^"]+)" \((\w+)\)/.exec(f.message)?.slice(1).join(' '))
    // The kit's theme names Inter for the body too, and ships no file for either.
    expect(found.sort()).toEqual(['Fraunces headingFontFamily', 'Inter fontFamily'])
    expect(missing(r).every((f) => f.message.includes('theme-sand') && f.path === 'app/definitions/appearance.json')).toBe(true)
  })

  it('pwf validate names them too: the builder gates on validate, not on build', async () => {
    const root = await sand({ headingFontFamily: 'Fraunces, serif' })
    const c = capture(root)
    await main(['validate'], c.io)
    const lines = c.text().split('\n').filter((l) => l.includes('FONT_FILES_MISSING'))
    expect(lines.map((l) => /"([^"]+)"/.exec(l)?.[1]).sort()).toEqual(['Fraunces', 'Inter'])
  })

  it('names nothing when the app’s own appearance overrides that family with one it ships', async () => {
    const root = await sand({ headingFontFamily: 'Fraunces, serif' })
    const path = join(root, 'app', 'definitions', 'appearance.json')
    const doc = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    await mkdir(join(root, 'media', 'fonts'), { recursive: true })
    await writeFile(join(root, 'media', 'fonts', 'caligraphic.woff2'), await readFile(FONT))
    doc['theme'] = { ...(doc['theme'] as Record<string, unknown>), typography: { headingFontFamily: 'Caligraphic, serif' }, fonts: [{ family: 'Caligraphic', files: [{ src: 'media/fonts/caligraphic.woff2', weight: 400 }] }] }
    await writeFile(path, JSON.stringify(doc))
    expect(missing(await assembleRepinned(root, { cacheDir: null })).map((f) => f.message.match(/"([^"]+)"/)?.[1])).toEqual(['Inter'])
  })
})
