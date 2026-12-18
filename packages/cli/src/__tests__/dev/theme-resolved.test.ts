/**
 * `pwpack/theme.resolved.json` (pwapp-format §2.7): the app's theme resolved
 * to eight colours per mode and its font, for a host to brand the pages it
 * draws itself. Read from the same custom properties `assets/theme.css` writes.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_APPEARANCE_THEME, deriveDarkTheme, surfaceThemeToCSS } from '@pwfabric/contracts'
import { assemblePwapp } from '../../dev/assemble.js'
import { appearanceConfigOf, resolveAppearance, resolvedThemeJson, resolvedThemeOf, themeAtomOf, type ThemeAtom } from '../../dev/theme.js'
import { makeApp, parse, text } from './helpers.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

const sea = themeAtomOf(
  'theme-sea',
  { id: 'theme-sea', theme: { colors: { primary: '#0e7490', background: '#f0fdfa', card: '#ffffff', text: '#134e4a', textMuted: '#3f6b68', border: '#99f6e4', error: '#b91c1c', textOnPrimary: '#ffffff' } } },
  'pack'
) as ThemeAtom

/** The configuration the build resolves from an appearance document. */
const configOf = (doc: unknown): Record<string, unknown> | undefined => appearanceConfigOf(resolveAppearance(doc, [sea], []))

const KEYS = ['background', 'border', 'error', 'muted', 'onPrimary', 'primary', 'surface', 'text']

describe('resolvedThemeOf', () => {
  it('a preset alone: its colours, light only, no font of its own', () => {
    const t = resolvedThemeOf(configOf({ use: 'sea' }))
    expect(t).toEqual({
      version: 1,
      mode: 'light',
      light: { primary: '#0e7490', onPrimary: '#ffffff', background: '#f0fdfa', surface: '#ffffff', text: '#134e4a', muted: '#3f6b68', border: '#99f6e4', error: '#b91c1c' },
      dark: null,
      font: null,
    })
  })

  it('a preset with the app’s colours over it: the app’s win, the rest stay the preset’s', () => {
    const t = resolvedThemeOf(configOf({ use: 'sea', theme: { colors: { primary: '#7c3aed', error: 'rgb(200, 30, 30)' } } }))
    expect(t.light.primary).toBe('#7c3aed')
    expect(t.light.error).toBe('rgb(200, 30, 30)')
    expect(t.light.background).toBe('#f0fdfa')
    expect(t.light.text).toBe('#134e4a')
  })

  it('colours alone, no preset: the platform default under them; onPrimary is the ink the cascade pushes', () => {
    const t = resolvedThemeOf({ theme: { colors: { primary: '#facc15', background: 'hsl(0, 0%, 98%)' } } })
    const css = surfaceThemeToCSS({ colors: { primary: '#facc15', background: 'hsl(0, 0%, 98%)' } }, DEFAULT_APPEARANCE_THEME)
    expect(t.light.primary).toBe('#facc15')
    expect(t.light.background).toBe('hsl(0, 0%, 98%)')
    // White on yellow does not read: the cascade moves the ink, and so does the file.
    expect(t.light.onPrimary).toBe(css['--pw-color-text-on-primary'])
    expect(t.light.onPrimary).not.toBe('#ffffff')
    expect(t.light.surface).toBe(DEFAULT_APPEARANCE_THEME.colors?.card)
    expect(Object.keys(t.light).sort()).toEqual(KEYS)
  })

  it('no appearance at all: the platform default', () => {
    const t = resolvedThemeOf(undefined)
    expect(t.light.primary).toBe('#2563eb')
    expect(t.light.background).toBe('#ffffff')
    expect(t.mode).toBe('light')
    expect(t.font).toBeNull()
  })

  it('a colour a host cannot use as it is gives way to the tokens’, then the default', () => {
    const t = resolvedThemeOf({ theme: { colors: { primary: 'oklch(0.6 0.2 250)', text: '#222222' } }, styleVariables: { 'pw-color-text': 'var(--x)', '--pw-color-border': '#abcdef' } })
    expect(t.light.primary).toBe('#2563eb')
    expect(t.light.text).toBe('#222222')
    expect(t.light.border).toBe('#abcdef')
  })

  it('dark policy variants: system and dark carry the dark palette, light carries none', () => {
    const colors = { primary: '#0e7490', background: '#ffffff', text: '#111111' }
    const derived = surfaceThemeToCSS(deriveDarkTheme({ ...DEFAULT_APPEARANCE_THEME, colors: { ...DEFAULT_APPEARANCE_THEME.colors, ...colors } }))
    for (const policy of ['system', 'dark'] as const) {
      const t = resolvedThemeOf({ theme: { colors }, mode: { policy } })
      expect(t.mode).toBe(policy)
      expect(t.dark?.background).toBe(derived['--pw-color-background'])
      expect(t.dark?.text).toBe(derived['--pw-color-text'])
      expect(Object.keys(t.dark ?? {}).sort()).toEqual(KEYS)
      expect(t.light.background).toBe('#ffffff')
    }
    expect(resolvedThemeOf({ theme: { colors }, mode: { policy: 'light' } }).dark).toBeNull()
    // A dark palette with no policy is `system` (appearance §4), its colours over the derived ones.
    const own = resolvedThemeOf({ theme: { colors }, darkTheme: { colors: { background: '#000000', primary: '#22d3ee' } } })
    expect(own.mode).toBe('system')
    expect(own.dark?.background).toBe('#000000')
    expect(own.dark?.primary).toBe('#22d3ee')
  })

  it('a font family: named without its stand-in, files as the build serves them', () => {
    const config = {
      theme: {
        typography: { fontFamily: 'Inter, "Inter Fallback", system-ui, sans-serif' },
        fonts: [{ family: 'Inter', files: [{ src: 'media/fonts/inter-700.woff2', weight: 700 }, { src: 'media/fonts/inter-400.woff2', weight: 400 }, { src: 'media/fonts/gone.woff2', weight: 300 }] }],
      },
    }
    const served = new Map([
      ['media/fonts/inter-400.woff2', 'assets/fonts/inter-400.aaaaaaaa.woff2'],
      ['media/fonts/inter-700.woff2', 'assets/fonts/inter-700.bbbbbbbb.woff2'],
    ])
    expect(resolvedThemeOf(config, served).font).toEqual({
      family: 'Inter, system-ui, sans-serif',
      files: ['assets/fonts/inter-400.aaaaaaaa.woff2', 'assets/fonts/inter-700.bbbbbbbb.woff2'],
    })
    // A family with no files of the app's: named, no files.
    expect(resolvedThemeOf({ theme: { typography: { fontFamily: 'Georgia, serif' } } }).font).toEqual({ family: 'Georgia, serif', files: [] })
  })

  it('a font stack a host could not write into its page as it is: the platform’s stack', () => {
    const standard = resolvedThemeOf(undefined)
    const defaultStack = surfaceThemeToCSS(undefined, DEFAULT_APPEARANCE_THEME)['--pw-font-family']
    expect(standard.font).toBeNull()
    for (const fontFamily of [
      'x;}body{background:red',
      'Inter, "</style><script>alert(1)</script>"',
      'Inter, url(https://evil.example/x)',
      'Inter,\nsans-serif;color:red',
      '"Inter\\"", sans-serif',
      "'Inter', /* c */ serif",
      'Inter, expression(alert(1))',
      '"Inter{}", serif',
    ]) {
      const t = resolvedThemeOf({ theme: { typography: { fontFamily } } })
      expect(t.font, fontFamily).toBeNull()
      // With font files of its own, the family is still the platform's.
      const withFiles = resolvedThemeOf(
        { theme: { typography: { fontFamily }, fonts: [{ family: 'Inter', files: [{ src: 'media/fonts/inter.woff2', weight: 400 }] }] } },
        new Map([['media/fonts/inter.woff2', 'assets/fonts/inter.12345678.woff2']])
      )
      expect(withFiles.font, fontFamily).toEqual({ family: defaultStack, files: ['assets/fonts/inter.12345678.woff2'] })
    }
    // Quoted names and bare names that are plain pass as written.
    expect(resolvedThemeOf({ theme: { typography: { fontFamily: "'Noto Sans', \"Segoe UI\", system-ui, sans-serif" } } }).font?.family).toBe(
      "'Noto Sans', \"Segoe UI\", system-ui, sans-serif"
    )
  })

  it('lists only font files the build serves under assets/fonts/', () => {
    const config = { theme: { typography: { fontFamily: 'Inter, sans-serif' }, fonts: [{ family: 'Inter', files: ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ({ src: `media/fonts/${n}.woff2`, weight: 400 })) }] } }
    const served = new Map([
      ['media/fonts/a.woff2', 'assets/fonts/a.12345678.woff2'],
      ['media/fonts/b.woff2', '../assets/fonts/b.woff2'],
      ['media/fonts/c.woff2', '/assets/fonts/c.woff2'],
      ['media/fonts/d.woff2', 'https://evil.example/assets/fonts/d.woff2'],
      ['media/fonts/e.woff2', 'assets/fonts/../../e.woff2'],
      ['media/fonts/f.woff2', 'assets/fonts/f"onload=x.woff2'],
    ])
    expect(resolvedThemeOf(config, served).font).toEqual({ family: 'Inter, sans-serif', files: ['assets/fonts/a.12345678.woff2'] })
  })

  it('the same input gives the same bytes, keys sorted', () => {
    const a = resolvedThemeJson(resolvedThemeOf(configOf({ use: 'sea', theme: { colors: { primary: '#7c3aed' } }, mode: { policy: 'system' } })))
    const b = resolvedThemeJson(resolvedThemeOf(configOf({ mode: { policy: 'system' }, theme: { colors: { primary: '#7c3aed' } }, use: 'sea' })))
    expect(a).toBe(b)
    expect(a.endsWith('\n')).toBe(true)
    const keys = Object.keys(JSON.parse(a) as object)
    expect(keys).toEqual([...keys].sort())
    expect(Object.keys((JSON.parse(a) as { light: object }).light)).toEqual(KEYS)
  })
})

/** Each test builds the app (twice, in two of them): longer than the default under a loaded run. */
const BUILD_TIMEOUT = 60_000

const FONT = fileURLToPath(new URL('../../__fixtures__/fonts/katex-caligraphic-regular.woff2', import.meta.url))

describe('pwpack/theme.resolved.json in a build', () => {
  it('is written under hash and path routing, with the pack theme and the app’s colour over it', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    for (const router of ['hash', 'path'] as const) {
      const r = await assemblePwapp(a.root, { cacheDir: null, router })
      expect(r.ok, r.diagnostics.map((d) => `${d.code} ${d.message}`).join(' | ')).toBe(true)
      const t = parse(r.files.get('pwpack/theme.resolved.json')) as ReturnType<typeof resolvedThemeOf>
      // k-app wears theme-sand (k-pack) with its own accent: the sand's primary, ground and text.
      expect(t.version).toBe(1)
      expect(t.light.primary).toBe('#7c2d12')
      expect(t.light.background).toBe('#fffbeb')
      expect(t.light.text).toBe('#1c1917')
      expect(t.mode).toBe('light')
      expect(t.dark).toBeNull()
      // The values are the ones the theme stylesheet writes.
      const css = text(r.files.get([...r.files.keys()].find((f) => /^assets\/theme\.[0-9a-f]{8}\.css$/.test(f)) as string))
      expect(css).toContain(`--pw-color-primary: ${t.light.primary};`)
      expect(css).toContain(`--pw-color-text-on-primary: ${t.light.onPrimary};`)
    }
  }, BUILD_TIMEOUT)

  it('two builds of the same app write the same bytes', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const one = await assemblePwapp(a.root, { cacheDir: null, publishedAt: '2026-01-01T00:00:00.000Z' })
    const two = await assemblePwapp(a.root, { cacheDir: null, publishedAt: '2026-01-01T00:00:00.000Z' })
    expect(text(one.files.get('pwpack/theme.resolved.json'))).toBe(text(two.files.get('pwpack/theme.resolved.json')))
  }, BUILD_TIMEOUT)

  it('names the served font files of the app’s own family', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    await mkdir(join(a.root, 'media', 'fonts'), { recursive: true })
    await writeFile(join(a.root, 'media', 'fonts', 'caligraphic.woff2'), await readFile(FONT))
    await writeFile(join(a.root, 'media', 'fonts', 'LICENSE.txt'), 'MIT')
    const path = join(a.root, 'app', 'definitions', 'appearance.json')
    const appearance = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    await writeFile(
      path,
      JSON.stringify({
        ...appearance,
        theme: {
          ...(appearance['theme'] as object),
          typography: { fontFamily: 'Caligraphic, sans-serif' },
          fonts: [{ family: 'Caligraphic', fallback: 'sans-serif', files: [{ src: 'media/fonts/caligraphic.woff2', weight: 400 }] }],
        },
      })
    )
    const r = await assemblePwapp(a.root, { cacheDir: null, router: 'path' })
    expect(r.ok, r.diagnostics.map((d) => `${d.code} ${d.message}`).join(' | ')).toBe(true)
    const served = [...r.files.keys()].find((f) => /^assets\/fonts\/caligraphic\.[0-9a-f]{8}\.woff2$/.test(f))
    const t = parse(r.files.get('pwpack/theme.resolved.json')) as ReturnType<typeof resolvedThemeOf>
    expect(t.font).toEqual({ family: 'Caligraphic, sans-serif', files: [served] })
  }, BUILD_TIMEOUT)
})

describe('an appearance written as a reference with members beside config', () => {
  it('is an error naming what is ignored; a clean shape is quiet', () => {
    const diagnostics: { code: string; message: string }[] = []
    resolveAppearance({ use: 'theme-sea', config: {} }, [sea], diagnostics as never)
    expect(diagnostics.map((d) => d.code)).toEqual(['APPEARANCE_SHAPE_MIXED'])
    expect(diagnostics[0]?.message).toContain('"use" beside it')
    const clean: unknown[] = []
    resolveAppearance({ config: { use: 'theme-sea' } }, [sea], clean as never)
    resolveAppearance({ use: 'theme-sea' }, [sea], clean as never)
    expect(clean).toEqual([])
  })
})
