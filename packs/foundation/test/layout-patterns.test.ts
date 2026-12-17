/**
 * The app layout patterns (receipt §4): each snippet is the one top-level
 * block of `app/layout.receipt.json`, holds exactly one bare page slot
 * `{ "type": "pw:page" }`, and leaves `activeHref` to the engine, which fills
 * it for every layout block whose manifest declares it.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ATOMS = join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms')
type Node = { id?: string; type: string; props?: Record<string, unknown>; style?: Record<string, unknown>; children?: Node[]; [k: string]: unknown }
const pattern = (name: string): { role: string; snippet: Node; usesBlocks: string[] } =>
  JSON.parse(readFileSync(join(ATOMS, 'patterns', `${name}.json`), 'utf8'))
const declares = (path: string, prop: string): boolean =>
  (JSON.parse(readFileSync(join(ATOMS, 'blocks', path, 'manifest.json'), 'utf8')).definition.props as { name: string }[]).some((p) => p.name === prop)

function nodes(n: Node, out: Node[] = []): Node[] {
  out.push(n)
  for (const c of n.children ?? []) nodes(c, out)
  return out
}

const MARKS: Record<string, string> = { navbar: 'layout/navbar', sidebar: 'layout/sidebar', 'bottom-bar': 'layout/bottom-bar', 'app-rail': 'layout/app-rail' }

describe.each(['layout-topbar', 'layout-docs', 'layout-bottombar', 'layout-rail'])('%s', (name) => {
  const p = pattern(name)
  const all = nodes(p.snippet)

  it('is a layout holding exactly one bare page slot', () => {
    expect(p.role).toBe('layout')
    const slots = all.filter((n) => n.type === 'pw:page')
    expect(slots).toHaveLength(1)
    expect(Object.keys(slots[0]!).filter((k) => k !== 'type' && k !== 'id')).toEqual([])
    expect(p.usesBlocks).not.toContain('pw:page')
  })

  it('the slot sits in the main landmark', () => {
    const main = all.find((n) => n.props?.['landmark'] === 'main')
    expect(main && nodes(main).some((n) => n.type === 'pw:page')).toBe(true)
  })

  it('leaves activeHref to the engine: the blocks that mark the page declare it and set none', () => {
    for (const n of all.filter((x) => x.type in MARKS)) {
      expect(declares(MARKS[n.type]!, 'activeHref')).toBe(true)
      expect(n.props?.['activeHref']).toBeUndefined()
    }
  })

  it('a navbar it has sticks through its block style', () => {
    for (const nav of all.filter((n) => n.type === 'navbar')) {
      expect(nav.style).toMatchObject({ position: 'sticky', top: '0' })
      expect(nav.props?.['sticky']).toBeUndefined()
    }
  })
})

describe.each(['layout-topbar', 'layout-docs'])('%s', (name) => {
  it('draws the bar first and the footer last', () => {
    const top = pattern(name).snippet.children ?? []
    expect(top[0]?.type).toBe('navbar')
    expect(top[top.length - 1]?.props?.['landmark']).toBe('footer')
  })
})

describe.each([
  ['layout-bottombar', 'bottom-bar', '{{BAR_ITEMS}}'],
  ['layout-rail', 'app-rail', '{{RAIL_ITEMS}}'],
])('%s', (name, bar, slot) => {
  // navigation.json fills only a navbar's links (spec definitions §navigation.json):
  // a bar left empty for it stays empty on screen.
  it('takes its destinations from a slot of its own, never left for navigation.json', () => {
    const all = nodes(pattern(name).snippet)
    const b = all.find((n) => n.type === bar)!
    expect(b.props?.['items']).toBe(slot)
    for (const nav of all.filter((n) => n.type === 'navbar')) expect(nav.props?.['links']).toBe(slot)
  })
})

describe('layout-docs', () => {
  it('puts the sidebar beside the page', () => {
    const all = nodes(pattern('layout-docs').snippet)
    const row = all.find((n) => n.children?.some((c) => c.type === 'sidebar'))!
    expect(row.props?.['direction']).toBe('row')
    expect(row.children?.map((c) => c.type)).toEqual(['sidebar', 'container'])
    expect(nodes(row.children![1]!).some((n) => n.type === 'pw:page')).toBe(true)
  })
})

/**
 * N2: a pattern's description says what it is made of ("icon + heading +
 * text"). A block named there and missing from its blocks is a promise the
 * snippet does not keep: `page-header` said "breadcrumb + title + subtitle"
 * and placed no breadcrumb.
 */
describe('a pattern’s description names only blocks it places', () => {
  const blockNames = new Set<string>()
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name)
      if (e.isDirectory()) walk(abs)
      else if (e.name === 'manifest.json') blockNames.add((JSON.parse(readFileSync(abs, 'utf8')) as { name: string }).name)
    }
  }
  walk(join(ATOMS, 'blocks'))
  const names = readdirSync(join(ATOMS, 'patterns')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))

  it.each(names)('%s', (name) => {
    const p = JSON.parse(readFileSync(join(ATOMS, 'patterns', `${name}.json`), 'utf8')) as { description: string; usesBlocks: string[] }
    // The "a + b + c" list in the first sentence, after its "Name:" lead.
    const head = (p.description.split('. ')[0] ?? '').replace(/^[^:]*:\s*/, '')
    if (!head.includes(' + ')) return
    const named = head.split('+').map((t) => t.trim().toLowerCase()).filter((t) => blockNames.has(t))
    for (const t of named) expect(p.usesBlocks, `${name} names ${t}`).toContain(t)
  })

  it('the check sees a block it names (positive control)', () => {
    expect(blockNames.has('breadcrumb')).toBe(true)
    expect(blockNames.has('heading')).toBe(true)
  })
})
