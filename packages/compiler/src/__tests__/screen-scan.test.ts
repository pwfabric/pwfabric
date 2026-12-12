import { describe, expect, it } from 'vitest'
import { maskSource, scanSource, screenFromScan, screenSource } from '../screen.js'

const SOURCES = [
  '',
  "import type { A } from 'b'\nimport { c } from './c.js'\nexport * from 'd'\nimport e from 'react'",
  'fetch(1)\nnew WebSocket(u)\n// eval(x)\n/* document.cookie */',
  "const s = '/*'; const t = `a ${b `c ${d}`} e` + \"//\"",
  'a\r\nb /* c\r\n */ d',
  'x = /re[/]/g.test(y) // c\nz = a / b / c',
]

describe('scanSource + screenFromScan', () => {
  it.each(SOURCES)('judges like screenSource: %j', (source) => {
    for (const opts of [undefined, { allowRelativeImport: () => true }, { allowRelativeImport: (s: string) => s.endsWith('.js') }]) {
      expect(screenFromScan(scanSource(source), opts)).toEqual(screenSource(source, opts))
    }
  })
  it('a scan is plain data: it survives JSON (the cache stores it that way) and judges the same', () => {
    for (const source of SOURCES) {
      const scan = scanSource(source)
      expect(screenFromScan(JSON.parse(JSON.stringify(scan)) as typeof scan)).toEqual(screenFromScan(scan))
    }
  })
  it('the options are applied when judging, not when scanning: one scan serves every option set', () => {
    const scan = scanSource("import { c } from './c.js'")
    expect(screenFromScan(scan).ok).toBe(false)
    expect(screenFromScan(scan, { allowRelativeImport: () => true }).ok).toBe(true)
  })
})

describe('maskSource keeps the text\'s shape', () => {
  it.each(SOURCES)('same length and same line breaks: %j', (source) => {
    for (const blankLiterals of [true, false]) {
      const masked = maskSource(source, blankLiterals)
      const breaks = (s: string): number[] => [...s].flatMap((c, i) => (c === '\n' ? [i] : []))
      expect(masked.length).toBe(source.length)
      expect(breaks(masked)).toEqual(breaks(source))
    }
  })
  it('blanks comments and keeps code', () => {
    for (const blankLiterals of [true, false]) expect(maskSource('a = 1 // x\nb = 2 /* z */', blankLiterals)).toBe('a = 1     \nb = 2        ')
  })
})
