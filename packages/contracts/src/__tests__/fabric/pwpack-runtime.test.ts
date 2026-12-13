/**
 * The runtime contract a pack binds to: the version helpers, the constant's
 * agreement with the runtime package, and `pwpack.json`'s `runtime` member.
 *
 * @module @pwfabric/contracts/__tests__/fabric/pwpack-runtime
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { PWPACK_RUNTIME_PATTERN, RUNTIME_CONTRACT, isRuntimeCompatible, parseRuntimeContract } from '../../fabric/pwpack-runtime.js'
import { parsePwpackIdentity, safeParsePwpackIdentity } from '../../fabric/pwpack-json.schema.js'
import * as contracts from '../../index.js'

describe('RUNTIME_CONTRACT', () => {
  it('is the MAJOR.MINOR of the @pwfabric/runtime package (the release check)', () => {
    const path = new URL('../../../../runtime/package.json', import.meta.url)
    const { version } = JSON.parse(readFileSync(path, 'utf8')) as { version: string }
    const [major, minor] = version.split('.')
    expect(RUNTIME_CONTRACT).toBe(`${major}.${minor}`)
  })

  it('is exported from the package root', () => {
    expect(contracts.RUNTIME_CONTRACT).toBe(RUNTIME_CONTRACT)
    expect(contracts.isRuntimeCompatible).toBe(isRuntimeCompatible)
  })
})

describe('parseRuntimeContract', () => {
  it('reads a major and a major.minor', () => {
    expect(parseRuntimeContract('4')).toEqual({ major: 4 })
    expect(parseRuntimeContract('4.2')).toEqual({ major: 4, minor: 2 })
    expect(parseRuntimeContract('0.10')).toEqual({ major: 0, minor: 10 })
  })
  it.each(['four', '4.x', '^4', '>=4', '4.2.1', '04', '4.02', '', ' 4', '4.', '.4', 'v4', '-1'])('refuses %j', (value) => {
    expect(parseRuntimeContract(value)).toBeNull()
    expect(PWPACK_RUNTIME_PATTERN.test(value)).toBe(false)
  })
  it('refuses a non-string', () => {
    expect(parseRuntimeContract(4)).toBeNull()
    expect(parseRuntimeContract(undefined)).toBeNull()
  })
})

describe('isRuntimeCompatible', () => {
  it('a major alone is met by any minor of that major', () => {
    expect(isRuntimeCompatible('4', '4.0')).toBe(true)
    expect(isRuntimeCompatible('4', '4.2')).toBe(true)
    expect(isRuntimeCompatible('4', '4')).toBe(true)
  })
  it('a minor is met by an engine at that minor or above', () => {
    expect(isRuntimeCompatible('4.2', '4.2')).toBe(true)
    expect(isRuntimeCompatible('4.2', '4.3')).toBe(true)
    expect(isRuntimeCompatible('4.2', '4.10')).toBe(true)
  })
  it('a minor above the engine is not met', () => {
    expect(isRuntimeCompatible('4.3', '4.2')).toBe(false)
    expect(isRuntimeCompatible('4.2', '4')).toBe(false)
    expect(isRuntimeCompatible('4.10', '4.9')).toBe(false)
  })
  it('a different major is never met, above or below', () => {
    expect(isRuntimeCompatible('3', '4.2')).toBe(false)
    expect(isRuntimeCompatible('5', '4.2')).toBe(false)
    expect(isRuntimeCompatible('3.9', '4.0')).toBe(false)
    expect(isRuntimeCompatible('5.0', '4.9')).toBe(false)
  })
  it('an unparsable value on either side is not compatible', () => {
    expect(isRuntimeCompatible('four', '4.2')).toBe(false)
    expect(isRuntimeCompatible('^4', '4.2')).toBe(false)
    expect(isRuntimeCompatible('4', 'x')).toBe(false)
  })
  it('judges against this engine when no engine contract is given', () => {
    expect(isRuntimeCompatible(RUNTIME_CONTRACT.split('.')[0]!)).toBe(true)
    expect(isRuntimeCompatible(RUNTIME_CONTRACT)).toBe(true)
    expect(isRuntimeCompatible('99')).toBe(false)
  })
})

describe('pwpack.json runtime', () => {
  const base = { id: '@pwpack/example/shop', version: '1.0.0' }
  it.each(['4', '4.2'])('accepts %j', (runtime) => {
    expect(parsePwpackIdentity({ ...base, runtime }).runtime).toBe(runtime)
  })
  it.each(['four', '4.x', '^4', '4.2.1', ''])('refuses %j', (runtime) => {
    const result = safeParsePwpackIdentity({ ...base, runtime })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues[0]).toMatch(/^runtime: runtime must be the runtime contract/)
  })
  it('refuses a number', () => {
    expect(safeParsePwpackIdentity({ ...base, runtime: 4 }).ok).toBe(false)
  })
  it('accepts runtime and engines together (the reader prefers runtime)', () => {
    const identity = parsePwpackIdentity({ ...base, runtime: '4', engines: { pwfabric: '>=4.0 <5' } })
    expect(identity.runtime).toBe('4')
    expect(identity.engines?.pwfabric).toBe('>=4.0 <5')
  })
})
