/**
 * Every frame (the app layouts and the page shells) fills the screen and lines
 * its bar up with the page. Measured on a two-line page before these rules
 * held: the footer ended 217-462px down a 900px window, and a top bar's brand
 * sat at x=24 while the page started at x=96 (24 vs 16 on a phone).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const PATTERNS = join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'patterns')
type Node = { id?: string; type: string; props?: Record<string, unknown>; style?: Record<string, unknown>; children?: Node[] }
const FRAMES = readdirSync(PATTERNS).filter((f) => /^(layout|shell)-.*\.json$/.test(f)).map((f) => f.replace(/\.json$/, ''))
const snippet = (name: string): Node => (JSON.parse(readFileSync(join(PATTERNS, `${name}.json`), 'utf8')) as { snippet: Node }).snippet
const path = (n: Node, test: (x: Node) => boolean, trail: Node[] = []): Node[] | undefined => {
  if (test(n)) return [...trail, n]
  for (const c of n.children ?? []) {
    const p = path(c, test, [...trail, n])
    if (p) return p
  }
  return undefined
}

describe.each(FRAMES)('%s', (name) => {
  const root = snippet(name)

  it('is at least a screen tall, so a short page keeps its footer at the bottom', () => {
    expect(root.style?.['minHeight']).toBe('100dvh')
  })

  it('lets the page take the room left: main, or the row that holds it, grows', () => {
    const trail = path(root, (n) => n.props?.['landmark'] === 'main')!
    expect(trail).toBeDefined()
    // The child of the root on the way to main is what the root's column hands the spare height.
    expect(trail[1]?.style?.['flex']).toBe('1 0 auto')
  })

  it('lines every navbar up with the page: same width cap, same inset', () => {
    const navs: Node[] = []
    const walk = (n: Node): void => {
      if (n.type === 'navbar') navs.push(n)
      n.children?.forEach(walk)
    }
    walk(root)
    for (const nav of navs) {
      expect(nav.props?.['contentMaxWidth']).toBe('var(--pw-layout-container-max-width, 1280px)')
      expect(nav.style?.['--pw-navbar-padding-inline']).toBe('max(16px, var(--pw-layout-surface-padding, 24px))')
    }
  })
})
