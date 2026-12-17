/**
 * The rail and composite shells (moved here from the workspace pack: every frame is free). One describe per rule:
 *   the shell root escapes the measure box (the runtime lifts only top-level
 *     viewport blocks), so the navbar and the rail meet the screen edge; the
 *     work area is a measured, guttered container; the slot is unchanged
 *   shell-rail-flow: the section navigation carries the current page ({{ACTIVE}} →
 *     sidebar activeHref), so a handbook marks where the reader is
 *   every rail shell names the brand as text (app-rail has no brand)
 *   rail and composite shells have a place for the copyright line
 *   a grid shell's tile grid collapses by minChildWidth, not fixed columns
 *   the composite rail holds the current page, marked active
 *   slot descriptions are in English and do not invent destinations
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const PATTERNS = join(__dirname, '..', 'atoms', 'patterns')
type Node = { id: string; type: string; props?: Record<string, unknown>; layout?: Record<string, unknown>; style?: Record<string, unknown>; children?: Node[] }
type Shell = { snippet: Node; chrome: string; body: string; placeholders: Record<string, string> }
const files = readdirSync(PATTERNS).filter((f) => /^shell-(rail|composite)-.*.json$/.test(f))
const load = (f: string) => JSON.parse(readFileSync(join(PATTERNS, f), 'utf8')) as Shell
const shells = files.map((f) => ({ f, atom: load(f) }))

const all = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(all)]
const RAILS = ['app-rail']

describe('rail and composite shells meet the screen edge; the work area is measured', () => {
  it('there are 8 rail and composite shells', () => {
    expect(shells).toHaveLength(8)
  })
  it.each(shells)('$f: the shell root is viewport-scoped at every width', ({ atom }) => {
    expect((atom.snippet.layout?.widthScope as Record<string, string>)?.xs).toBe('viewport')
  })
  it.each(shells)('$f: navbar on the root, the rail in the body row, the slot in a guttered work area', ({ atom }) => {
    const root = atom.snippet
    for (const nav of all(root).filter((n) => n.type === 'navbar')) expect(root.children).toContain(nav)
    const body = root.children!.find((n) => n.id === '{{ID}}-body')!
    expect(body).toBeDefined()
    expect(body.children!.some((n) => RAILS.includes(n.type))).toBe(true)
    const work = body.children!.find((n) => !RAILS.includes(n.type))!
    expect(work.style?.paddingInline).toBe('max(16px, var(--pw-layout-surface-padding, 24px))')
    expect(work.style?.maxWidth).toBe('var(--pw-layout-container-max-width, 1280px)')
    // The app rail and the navbar are chrome and never sit in the work area.
    // shell-rail-flow's guide TREE does: it is the section nav of the body,
    // beside the reading column, while the app rail is the one chrome (a
    // bottom bar on a phone).
    expect(all(work).some((n) => n.type === 'app-rail' || n.type === 'navbar')).toBe(false)
    // The page slot is {{ID}}-main; every other empty region is either in the
    // work area (a head / tiles region of the page) or the top row's tools
    // region (the search, the same on every page) — never loose elsewhere.
    const slot = all(root).find((n) => n.id === '{{ID}}-main')!
    expect(slot).toBeDefined()
    expect(all(work)).toContain(slot)
    const brand = root.children!.find((n) => n.id === '{{ID}}-brand')
    for (const region of all(root).filter((n) => Array.isArray(n.children) && n.children.length === 0)) {
      if (region.id === '{{ID}}-tools') expect(brand && all(brand)).toContain(region)
      else expect(all(work)).toContain(region)
    }
  })
  it.each(shells)('$f: the brand row, when there is one, keeps the phone gutter', ({ atom }) => {
    const brand = atom.snippet.children!.find((n) => n.id === '{{ID}}-brand')
    if (brand) expect(brand.style?.paddingInline).toBe('max(16px, var(--pw-layout-surface-padding, 24px))')
  })
})

describe('shell-rail-flow: the section navigation marks the current page', () => {
  const flow = shells.find((s) => s.f === 'shell-rail-flow.json')!.atom
  it('the sidebar carries activeHref {{ACTIVE}} and the slot is declared', () => {
    const tree = all(flow.snippet).find((n) => n.type === 'sidebar')!
    expect(tree.props?.activeHref).toBe('{{ACTIVE}}')
    expect(flow.placeholders['{{ACTIVE}}']).toMatch(/current page/)
  })
})

describe('every rail shell names the brand as text', () => {
  for (const f of files.filter((s) => s.startsWith('shell-rail-'))) {
    it(f, () => {
      const p = load(f)
      expect(p.placeholders['{{BRAND}}']).toBeTruthy()
      const brandText = all(p.snippet).find((n) => n.type === 'text' && n.props?.content === '{{BRAND}}')
      expect(brandText, 'a text block carrying {{BRAND}}').toBeTruthy()
    })
  }
})

describe('every rail and composite shell has a copyright slot', () => {
  for (const f of files) {
    it(f, () => {
      const p = load(f)
      expect(p.placeholders['{{LEGAL}}']).toBeTruthy()
      const legal = all(p.snippet).find((n) => n.type === 'text' && n.props?.content === '{{LEGAL}}')
      expect(legal).toBeTruthy()
    })
  }
})

describe('a grid shell TILE grid collapses by its own width', () => {
  for (const f of files.filter((s) => s.endsWith('-grid.json'))) {
    it(f, () => {
      const tiles = all(load(f).snippet).find((n) => String(n.id).endsWith('-tiles'))
      expect(tiles?.type).toBe('grid')
      expect(typeof tiles?.props?.minChildWidth).toBe('number')
    })
  }
})

describe('a grid shell does not force the whole body into three columns', () => {
  for (const f of files.filter((s) => s.endsWith('-grid.json'))) {
    it(f, () => {
      const p = load(f)
      const main = all(p.snippet).find((n) => String(n.id).endsWith('-main'))
      // The body leads with a stacking region (a heading, a filter, a notice
      // sit full width); the tiles grid is its sibling, filled as a region.
      expect(main?.type).toBe('container')
      expect(main?.props?.direction).toBe('column')
      expect(main?.children).toEqual([])
      const parent = all(p.snippet).find((n) => (n.children ?? []).includes(main!))
      expect((parent?.children ?? []).some((c) => String(c.id).endsWith('-tiles') && c.type === 'grid')).toBe(true)
      expect(p.placeholders['{{MAIN}}']).toMatch(/tiles/)
    })
  }
})

describe('the rail holds the current page, marked active', () => {
  for (const f of ['shell-composite-dense.json', 'shell-composite-grid.json']) {
    it(f, () => {
      const raw = readFileSync(join(PATTERNS, f), 'utf8')
      const p = JSON.parse(raw) as { knowledge: { purpose: string; antiPatterns: string[] }; placeholders: Record<string, string> }
      // The old rule forbade the same link in both bars, so the page being
      // viewed was never in its own rail and nothing was ever active.
      expect(raw).not.toContain('Putting the same destination in both the top bar and the rail')
      expect(p.placeholders['{{ACTIVE}}']).toMatch(/must be one of the {{RAIL_ITEMS}}/)
      expect(p.placeholders['{{RAIL_ITEMS}}']).toMatch(/current page/)
      expect(p.knowledge.antiPatterns.join(' ')).toMatch(/Leaving the current page out of the rail/)
    })
  }
})

describe('slot descriptions are English and do not invent destinations', () => {
  for (const f of files) {
    it(f, () => {
      const text = Object.values(load(f).placeholders).join(' ')
      // Only ASCII-range English: no letters of another alphabet's diacritics.
      expect(text).not.toMatch(/[çğıöşüÇĞİÖŞÜ]/)
      const rail = load(f).placeholders['{{RAIL_ITEMS}}']
      if (rail) expect(rail).toMatch(/at most five/)
    })
  }
})
