/**
 * The selected colour (E9): a brand colour too light to stand on the page
 * marks selection through its edge, and the contrast rule measures that.
 *
 * @module @pwfabric/contracts/__tests__/fabric/selected-token
 */
import { describe, it, expect } from 'vitest'
import { hexToRgb, relativeLuminance, surfaceThemeToCSS, themeContrastFindings } from '../../fabric/appearance-cascade.js'

function ratio(a: string, b: string): number {
  const ca = hexToRgb(a)!
  const cb = hexToRgb(b)!
  const la = relativeLuminance(ca.r, ca.g, ca.b)
  const lb = relativeLuminance(cb.r, cb.g, cb.b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const BASE = { background: '#ffffff', card: '#ffffff', text: '#111111', textMuted: '#555555', border: '#e2e8f0', primary: '#1d4ed8' }

describe('colors.selected', () => {
  it('emits the fill as written, an edge at 3:1 and an ink on the fill', () => {
    const vars = surfaceThemeToCSS({ colors: { ...BASE, selected: '#ffd200' } })
    expect(vars['--pw-color-selected']).toBe('#ffd200')
    const edge = vars['--pw-color-selected-edge']!
    expect(ratio(edge, '#ffffff')).toBeGreaterThanOrEqual(3)
    expect(ratio(vars['--pw-color-on-selected']!, '#ffd200')).toBeGreaterThanOrEqual(4.5)
  })

  it('emits nothing when absent: a theme without it keeps its map', () => {
    const vars = surfaceThemeToCSS({ colors: BASE })
    expect(vars['--pw-color-selected']).toBeUndefined()
    expect(vars['--pw-color-selected-edge']).toBeUndefined()
  })

  it('a yellow PRIMARY fails the selection line; a yellow SELECTED does not', () => {
    const yellowPrimary = themeContrastFindings({ colors: { ...BASE, primary: '#ffd200' } }, { extended: true })
    expect(yellowPrimary.some((f) => f.group === 'selection')).toBe(true)
    const yellowSelected = themeContrastFindings({ colors: { ...BASE, selected: '#ffd200' } }, { extended: true })
    expect(yellowSelected.filter((f) => f.group === 'selection')).toEqual([])
  })
})
