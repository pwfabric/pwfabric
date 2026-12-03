/**
 * High contrast (`mode.contrast: "high"`) promises 7:1 for text. On a
 * mid-tone fill no ink reaches it: white on #2563eb is 5.17:1, black 4.06:1
 * (measured on the stock themes with foundation 3.5.0: base 5, ember 5,
 * paper 2, zinc 4 findings, all inks on brand and status fills). In high mode
 * the cascade moves the FILL, keeping its hue, until its ink reads; normal
 * mode is untouched, byte for byte.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APPEARANCE_THEME,
  THEME_STATUS_TOKENS,
  hexToRgb,
  mergeSurfaceThemes,
  relativeLuminance,
  resolveDarkTheme,
  surfaceThemeToCSS,
  themeContrastFindings,
  type SurfaceTheme,
} from '../../fabric/index.js'

function ratio(a: string, b: string): number {
  const ra = hexToRgb(a)!
  const rb = hexToRgb(b)!
  const la = relativeLuminance(ra.r, ra.g, ra.b)
  const lb = relativeLuminance(rb.r, rb.g, rb.b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}
const full = (t: SurfaceTheme = {}): SurfaceTheme => mergeSurfaceThemes(DEFAULT_APPEARANCE_THEME, t)

/** The stock themes' brand and status fills (foundation 3.5.0), and a few edge palettes. */
const PALETTES: Record<string, Record<string, string>> = {
  base: { primary: '#2563eb', textOnPrimary: '#ffffff', error: '#dc2626', success: '#15803d', warning: '#b45309', info: '#2563eb' },
  ember: { primary: '#c2410c', textOnPrimary: '#ffffff', error: '#c81e1e', success: '#2f7a3d', warning: '#9a5b00', info: '#1f5fa8' },
  paper: { primary: '#1f2937', textOnPrimary: '#ffffff', success: '#2f6b3a', warning: '#8a5a00' },
  zinc: { primary: '#18181b', textOnPrimary: '#fafafa', error: '#d92d20', success: '#15803d', warning: '#b45309', info: '#1d4ed8' },
  forest: { primary: '#22c55e', textOnPrimary: '#ffffff', accent: '#f59e0b' },
  pale: { primary: '#eef2ff', textOnPrimary: '#ffffff', warning: '#fde047' },
  midnight: { background: '#0f172a', card: '#1e293b', text: '#f1f5f9', textMuted: '#94a3b8', primary: '#6366f1', textOnPrimary: '#ffffff' },
}

/** Everything normal mode emits and reports for the palettes, light and dark. */
function normalFingerprint(): string {
  const out: unknown[] = []
  for (const [name, colors] of Object.entries(PALETTES)) {
    const light = full({ colors })
    for (const theme of [light, resolveDarkTheme(light)]) {
      for (const options of [undefined, {}, { contrast: 'normal' as const }]) {
        out.push([name, surfaceThemeToCSS(theme, undefined, undefined, options)])
        out.push([name, surfaceThemeToCSS({ colors }, DEFAULT_APPEARANCE_THEME, undefined, options)])
      }
      out.push([name, themeContrastFindings(theme, { extended: true })])
    }
  }
  return createHash('sha256').update(JSON.stringify(out)).digest('hex')
}

describe('high contrast moves a mid-tone fill until its ink reads at 7:1', () => {
  it('normal mode is byte-identical to the cascade before this change', () => {
    // Recorded on d16d907, the cascade before high-contrast fills.
    expect(normalFingerprint()).toBe('1cdb3bb4f6c3bfdcda3dbe03bf9117051de8da2ad242949f698c22c2b35ffb24')
  })

  it('positive control: the stock fills fail 7:1 as written', () => {
    expect(ratio('#ffffff', '#2563eb')).toBeLessThan(7)
    expect(ratio('#000000', '#2563eb')).toBeLessThan(7)
    expect(ratio('#ffffff', '#dc2626')).toBeLessThan(7)
  })

  it('every ink on a brand or status fill reads at 7:1 in high mode, the fill keeping its hue', () => {
    for (const [name, colors] of Object.entries(PALETTES)) {
      const light = full({ colors })
      for (const theme of [light, resolveDarkTheme(light)]) {
        const vars = surfaceThemeToCSS(theme, undefined, undefined, { contrast: 'high' })
        const primary = vars['--pw-color-primary']!
        expect(ratio(vars['--pw-color-text-on-primary']!, primary), `${name} primary ${primary}`).toBeGreaterThanOrEqual(7)
        for (const s of THEME_STATUS_TOKENS) {
          const fill = vars[`--pw-color-${s}`]
          if (!fill) continue
          expect(ratio(vars[`--pw-color-on-${s}`]!, fill), `${name} ${s} ${fill}`).toBeGreaterThanOrEqual(7)
        }
        if (vars['--pw-color-on-accent']) expect(ratio(vars['--pw-color-on-accent'], vars['--pw-color-accent']!), `${name} accent`).toBeGreaterThanOrEqual(7)
      }
    }
    // The blue stays blue: darker, same hue family.
    const vars = surfaceThemeToCSS(full({ colors: PALETTES['base'] }), undefined, undefined, { contrast: 'high' })
    const moved = hexToRgb(vars['--pw-color-primary']!)!
    expect(moved.b).toBeGreaterThan(moved.r)
    expect(vars['--pw-color-text-on-primary']).toBe('#ffffff')
  })

  it('a fill whose ink already reads at 7:1 is left as written', () => {
    const vars = surfaceThemeToCSS(full({ colors: PALETTES['zinc'] }), undefined, undefined, { contrast: 'high' })
    expect(vars['--pw-color-primary']).toBe('#18181b')
    expect(vars['--pw-color-text-on-primary']).toBe('#fafafa')
  })

  it('the stock themes have no ink-on-fill finding in high mode, light or dark', () => {
    for (const [name, colors] of Object.entries(PALETTES)) {
      const light = full({ colors })
      for (const theme of [light, resolveDarkTheme(light)]) {
        const found = themeContrastFindings(theme, { extended: true, contrast: 'high' })
        expect(found.filter((f) => f.pair[0] === 'textOnPrimary' || /^on[A-Z]/.test(f.pair[0])), name).toEqual([])
      }
    }
  })
})
