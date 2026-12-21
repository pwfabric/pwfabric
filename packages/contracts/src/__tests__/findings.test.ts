import { describe, expect, it } from 'vitest'
import { FINDING_LIST, FINDING_RANGES, FINDINGS, findingLabel, findingNumber, UNNUMBERED_FINDINGS, withFindingNumber } from '../findings.js'

const twice = (list: readonly unknown[]): unknown[] => list.filter((v, i) => list.indexOf(v) !== i)

describe('the finding numbers', () => {
  it('gives a number once and a code once, retired ones included', () => {
    expect(twice(FINDINGS.map((f) => f.number))).toEqual([])
    expect(twice(FINDINGS.map((f) => f.code))).toEqual([])
  })

  it('keeps every number in the range of what it is about', () => {
    const outside = FINDING_RANGES.flatMap(({ from, name }) => FINDING_LIST[name].filter(([n]) => !Number.isInteger(n) || n <= from || n >= from + 1000))
    expect(outside).toEqual([])
    expect(Object.keys(FINDING_LIST)).toEqual(FINDING_RANGES.map((r) => r.name))
  })

  it('gives no number to a code it lists as having none', () => {
    expect(Object.keys(UNNUMBERED_FINDINGS).filter((code) => findingNumber(code) !== undefined)).toEqual([])
  })

  it('prints the number before the name, and the name alone without one', () => {
    expect(findingLabel('PACK_NOT_CACHED')).toBe('PWF2232 PACK_NOT_CACHED')
    expect(findingLabel('UNKNOWN_PROP')).toBe('UNKNOWN_PROP')
  })

  it('puts the number beside the code in data, and changes nothing else', () => {
    expect(JSON.stringify(withFindingNumber({ severity: 'error', code: 'PACK_NOT_CACHED', message: 'm' }))).toBe('{"severity":"error","code":"PACK_NOT_CACHED","number":"PWF2232","message":"m"}')
    expect(withFindingNumber({ message: 'no code' })).toEqual({ message: 'no code' })
    expect(withFindingNumber({ code: 'NOT_LISTED' })).toEqual({ code: 'NOT_LISTED' })
  })
})
