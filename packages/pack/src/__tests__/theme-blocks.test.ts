import { describe, expect, it } from 'vitest'
import type { AtomRef } from '@pwfabric/contracts'
import {
  checkDarkPalette,
  checkThemeBlocks,
  blockTokensCatalog,
  packFromRecord,
  THEME_BLOCK_TOKEN_NO_DARK,
  THEME_DARK_DERIVED,
  THEME_BLOCK_TOKEN_TYPE,
  THEME_BLOCK_TOKEN_UNKNOWN,
  THEME_BLOCK_UNKNOWN,
} from '../index.js'

const ref = (id: string, relPath: string): AtomRef => ({ kind: 'block', id, relPath })
const sidebar = {
  id: 'layout.sidebar',
  kind: 'block',
  name: 'sidebar',
  definition: {
    props: [],
    tokens: [
      { name: 'rowGap', type: 'length', default: '2px', description: 'Space between rows.' },
      { name: 'currentInk', type: 'color', default: 'var(--pw-color-text)', description: 'Ink of the page in view.' },
      { name: 'groupWeight', type: 'fontWeight', default: '600', description: 'Weight of a group label.' },
    ],
  },
}
const pack = packFromRecord({ 'atoms/blocks/layout/sidebar/component.tsx': 'x', 'atoms/blocks/layout/sidebar/manifest.json': JSON.stringify(sidebar) })
const sources = (app: ReturnType<typeof packFromRecord>) => [
  { folder: app, atoms: [] as AtomRef[] },
  { folder: pack, atoms: [ref('layout.sidebar', 'atoms/blocks/layout/sidebar/component.tsx')] },
]
const appWith = (appearance: unknown, extra: Record<string, string> = {}) =>
  packFromRecord({ 'app/definitions/appearance.json': JSON.stringify(appearance), ...extra })
const codes = (issues: { code: string }[]) => issues.map((i) => i.code).sort()

describe('theme blocks against the manifests', () => {
  it('a catalogue by every name a block answers to', () => {
    const catalog = blockTokensCatalog(sources(appWith({})))
    expect(catalog.get('sidebar')?.map((t) => t.name)).toEqual(['rowGap', 'currentInk', 'groupWeight'])
    expect(catalog.get('layout.sidebar')?.length).toBe(3)
  })

  it('declared tokens of the right type, with a dark value for the colour: nothing to say', () => {
    const app = appWith({ theme: { blocks: { sidebar: { rowGap: '4px', currentInk: '#218379', groupWeight: '400' } } }, darkTheme: { blocks: { sidebar: { currentInk: '#51c8b8' } } } })
    expect(checkThemeBlocks(app, sources(app))).toEqual([])
  })

  it('an unknown block, an unknown token, a wrong type', () => {
    const app = appWith({ theme: { blocks: { sidbar: { rowGap: '4px' }, sidebar: { rowGapp: '4px', groupWeight: 'heavy' } } } })
    const issues = checkThemeBlocks(app, sources(app))
    expect(codes(issues)).toEqual([THEME_BLOCK_TOKEN_TYPE, THEME_BLOCK_TOKEN_UNKNOWN, THEME_BLOCK_UNKNOWN].sort())
    expect(issues.find((i) => i.code === THEME_BLOCK_UNKNOWN)?.message).toMatch(/did you mean "sidebar"/)
    expect(issues.find((i) => i.code === THEME_BLOCK_TOKEN_UNKNOWN)?.message).toMatch(/did you mean "rowGap"/)
    expect(issues.find((i) => i.code === THEME_BLOCK_TOKEN_TYPE)?.message).toMatch(/font weight/)
    expect(issues.every((i) => i.severity === 'warning')).toBe(true)
  })

  it('a block name it cannot judge (a required pack is not read) is not reported; known blocks are still checked', () => {
    const app = appWith({ theme: { blocks: { navbar: { rowGap: '4px' }, sidebar: { rowGapp: '4px' } } } })
    const issues = checkThemeBlocks(app, sources(app), { judgeNames: false })
    expect(codes(issues)).toEqual([THEME_BLOCK_TOKEN_UNKNOWN])
    // Judged, the same name is reported.
    expect(codes(checkThemeBlocks(app, sources(app)))).toContain(THEME_BLOCK_UNKNOWN)
  })

  it('a hex colour set for light only is derived for dark (#218379 → #98e5dd): no warning', () => {
    const app = appWith({ theme: { blocks: { sidebar: { currentInk: '#218379' } } }, mode: { policy: 'system' } })
    expect(checkThemeBlocks(app, sources(app))).toEqual([])
  })

  it('a colour the build cannot derive (not a hex), set for light only, warns, unless the app is light-only', () => {
    const light = { theme: { blocks: { sidebar: { currentInk: 'rgb(33 131 121)' } } }, mode: { policy: 'system' } }
    const app = appWith(light)
    const issues = checkThemeBlocks(app, sources(app))
    expect(codes(issues)).toEqual([THEME_BLOCK_TOKEN_NO_DARK])
    expect(issues[0]!.message).toMatch(/only a #hex colour is moved onto the dark ground/)
    const followsScheme = appWith({ theme: { blocks: { sidebar: { currentInk: 'var(--pw-color-text-muted)' } } } })
    expect(checkThemeBlocks(followsScheme, sources(followsScheme))).toEqual([])
    const onlyLight = appWith({ ...light, mode: { policy: 'light' } })
    expect(checkThemeBlocks(onlyLight, sources(onlyLight))).toEqual([])
  })

  it('an app with no stated policy and no dark palette is light only: no NO_DARK', () => {
    const app = appWith({ theme: { blocks: { sidebar: { currentInk: '#218379' } } } })
    expect(checkThemeBlocks(app, sources(app))).toEqual([])
  })

  it('an app that wears a theme with a dark palette may be drawn dark (positive control)', () => {
    const app = appWith(
      { use: 'theme-x', theme: { blocks: { sidebar: { currentInk: 'teal' } } } },
      { 'atoms/appearance/theme-x/manifest.json': JSON.stringify({ id: 'theme-x', theme: {}, darkTheme: { colors: { background: '#0b0b0b' } } }) }
    )
    const own = [{ folder: app, atoms: [{ kind: 'ui-appearance', id: 'theme-x', relPath: 'atoms/appearance/theme-x/manifest.json' } as AtomRef] }, ...sources(app).slice(1)]
    expect(codes(checkThemeBlocks(app, own))).toEqual([THEME_BLOCK_TOKEN_NO_DARK])
  })

  it("judges the app's own theme atoms too", () => {
    const app = appWith({ use: 'theme-x' }, { 'atoms/appearance/theme-x/manifest.json': JSON.stringify({ id: 'theme-x', theme: { blocks: { sidebar: { nope: '1px' } } } }) })
    const issues = checkThemeBlocks(app, sources(app))
    expect(issues.map((i) => [i.code, i.path])).toEqual([[THEME_BLOCK_TOKEN_UNKNOWN, 'atoms/appearance/theme-x/manifest.json']])
  })
})

describe('THEME_DARK_DERIVED: a stated dark-capable policy with no dark palette', () => {
  const themeX = (dark: boolean) => ({
    'atoms/appearance/theme-x/manifest.json': JSON.stringify({ id: 'theme-x', theme: {}, ...(dark ? { darkTheme: { colors: { background: '#0b0b0b' } } } : {}) }),
  })
  const withTheme = (app: ReturnType<typeof appWith>) => [
    { folder: app, atoms: [{ kind: 'ui-appearance', id: 'theme-x', relPath: 'atoms/appearance/theme-x/manifest.json' } as AtomRef] },
  ]
  it('warns for system and dark with nothing to draw dark from', () => {
    for (const policy of ['system', 'dark']) {
      const app = appWith({ theme: { colors: { primary: '#0f766e' } }, mode: { policy } })
      const issues = checkDarkPalette(app, sources(app))
      expect(issues.map((i) => [i.code, i.severity, i.path])).toEqual([[THEME_DARK_DERIVED, 'warning', 'app/definitions/appearance.json']])
      expect(issues[0]!.message).toContain(`"${policy}"`)
    }
  })
  it('is quiet for light, for no stated policy, and for an app with a dark palette', () => {
    for (const doc of [{ mode: { policy: 'light' } }, { theme: {} }, { mode: { policy: 'system' }, darkTheme: { colors: { background: '#000' } } }]) {
      const app = appWith(doc)
      expect(checkDarkPalette(app, sources(app))).toEqual([])
    }
  })
  it("counts the dark palette of the theme the app wears, and of that theme's base", () => {
    const wears = appWith({ use: 'theme-x', mode: { policy: 'system' } }, themeX(true))
    expect(checkDarkPalette(wears, withTheme(wears))).toEqual([])
    const plain = appWith({ use: 'theme-x', mode: { policy: 'system' } }, themeX(false))
    expect(checkDarkPalette(plain, withTheme(plain)).map((i) => i.code)).toEqual([THEME_DARK_DERIVED])
    const child = appWith(
      { use: 'theme-child', mode: { policy: 'system' } },
      { ...themeX(true), 'atoms/appearance/theme-child/manifest.json': JSON.stringify({ id: 'theme-child', extends: 'x' }) }
    )
    const both = [{ folder: child, atoms: [{ kind: 'ui-appearance', id: 'theme-child', relPath: 'atoms/appearance/theme-child/manifest.json' } as AtomRef, ...withTheme(child)[0]!.atoms] }]
    expect(checkDarkPalette(child, both)).toEqual([])
  })
})
