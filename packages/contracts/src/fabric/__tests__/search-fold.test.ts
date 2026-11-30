import { describe, expect, it } from 'vitest'
import { foldForSearch } from '../search-fold.js'

describe('foldForSearch', () => {
  const finds = (haystack: string, needle: string): boolean => foldForSearch(haystack).includes(foldForSearch(needle))

  it('ı, I, i and İ match each other', () => {
    expect(finds('Izgara Levrek', 'ızgara')).toBe(true)
    expect(finds('İstanbul', 'istanbul')).toBe(true)
    expect(finds('istanbul', 'İSTANBUL')).toBe(true)
    expect(finds('Işık', 'isik')).toBe(true)
    expect(finds('ışık', 'IŞIK')).toBe(true)
  })

  it('ignores case and accents in any language, and still tells letters apart', () => {
    expect(finds('Crème Brûlée', 'creme brulee')).toBe(true)
    expect(finds('TITLE', 'title')).toBe(true)
    expect(finds('Levrek', 'lufer')).toBe(false)
  })
})
