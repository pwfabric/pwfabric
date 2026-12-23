/**
 * A family name that is not a row of CSS identifiers is quoted when a theme's
 * font stack is written out: unquoted, `Baloo 2, sans-serif` is no
 * font-family, the browser drops it, and the text falls back to another font.
 */
import { describe, it, expect } from 'vitest'
import { cssFontFamilyList, surfaceThemeToCSS } from '../appearance-cascade.js'

describe('a font stack as CSS reads it', () => {
  it('quotes Baloo 2, Source Sans 3, Exo 2; keeps identifiers, quoted names and generics', () => {
    expect(cssFontFamilyList('Baloo 2, sans-serif')).toBe('"Baloo 2", sans-serif')
    expect(cssFontFamilyList("Source Sans 3, 'Exo 2', Georgia, serif")).toBe("\"Source Sans 3\", 'Exo 2', Georgia, serif")
    expect(cssFontFamilyList('Open Sans, system-ui')).toBe('Open Sans, system-ui')
    expect(cssFontFamilyList('var(--x), serif')).toBe('var(--x), serif')
  })
  it('the theme writes the quoted stack', () => {
    const css = JSON.stringify(surfaceThemeToCSS({ typography: { fontFamily: 'Baloo 2, sans-serif' } } as never))
    expect(css).toContain('\\"Baloo 2\\", sans-serif')
  })
})
