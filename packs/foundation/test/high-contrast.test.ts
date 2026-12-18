/**
 * `mode.contrast: "high"` (7:1 text, 4.5:1 UI) on the stock themes.
 *
 * What the theme data decides, it now meets: the muted text (measured as
 * written; the cascade never moves it) clears 7:1 in light and dark, and the
 * dark palettes clear every pair. What is left is the cascade's: on a mid-tone
 * fill (the brand, the status colours) no ink reaches 7:1 without moving the
 * fill, and the raw error colour is measured as text although no block paints
 * it as text any more (they paint --pw-color-error-ink, which the cascade
 * pushes to the line). Those pairs are listed here so a change shows.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_APPEARANCE_THEME, mergeSurfaceThemes, resolveDarkTheme, themeContrastFindings } from '@pwfabric/contracts'
// @ts-expect-error a plain .mjs tool with no types
import { resolvedThemes } from '../../test-support/theme-bases.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const APPEARANCE = join(HERE, '..', 'atoms', 'appearance')
type Theme = { id?: string; name?: string; theme: Record<string, unknown>; darkTheme?: Record<string, unknown> }
const themes = (resolvedThemes(APPEARANCE) as Theme[]).map((t, i) => ({ name: t.id ?? t.name ?? String(i), t }))

/** The pairs only the cascade can fix (see the header). */
const CASCADE_OWNED = /^(textOnPrimary|on(Error|Success|Warning|Info)|error)$/

describe('high contrast: what the theme data decides meets 7:1', () => {
  it('there is the one stock theme, base', () => expect(themes.map((t) => t.name)).toEqual(['theme-base']))
  for (const { name, t } of themes) {
    const light = mergeSurfaceThemes(DEFAULT_APPEARANCE_THEME, t.theme as never)
    const dark = resolveDarkTheme(light, t.darkTheme as never)
    it(`${name}: light — only cascade-owned pairs remain`, () => {
      const left = themeContrastFindings(light, { extended: true, contrast: 'high' }).filter((f) => !CASCADE_OWNED.test(f.pair[0]))
      expect(left.map((f) => `${f.pair.join(' on ')} ${f.ratio}`)).toEqual([])
    })
    it(`${name}: dark — every pair`, () => {
      const left = themeContrastFindings(dark, { extended: true, contrast: 'high' })
      expect(left.map((f) => `${f.pair.join(' on ')} ${f.ratio}`)).toEqual([])
    })
    it(`${name}: normal contrast stays clean`, () => {
      expect(themeContrastFindings(light, { extended: true })).toEqual([])
      expect(themeContrastFindings(dark, { extended: true })).toEqual([])
    })
  }
})

describe('no block paints the raw error colour as text', () => {
  // This pack's own blocks; widgets checks its own (widgets/test/error-ink.test.ts).
  const roots = [join(HERE, '..', 'atoms')]
  const files: string[] = []
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(n)) files.push(p)
    }
  }
  roots.forEach(walk)
  it('text colours read --pw-color-error-ink (pushed to the contrast line)', () => {
    const raw = files.flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .filter((l) => /(^|[^-\w])color: ?'?var\(--pw-color-error[,)]/.test(l))
        .map((l) => `${f}: ${l.trim()}`),
    )
    expect(raw).toEqual([])
  })
})
