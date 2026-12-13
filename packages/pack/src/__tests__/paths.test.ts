import { describe, expect, it } from 'vitest'
import { isSafePackPath } from '../paths.js'

describe('pack paths on every file system', () => {
  it('accepts ordinary paths', () => {
    for (const ok of ['pwpack.json', 'atoms/hero/definition.json', 'assets/a.b.png', 'docs/console.md', 'x/auxiliary.txt', 'a-b/c_d.json']) expect(isSafePackPath(ok), ok).toBe(true)
  })
  it('refuses a stream, a device name, and a name Windows trims', () => {
    for (const bad of ['a/b.json:x', 'C:x', 'CON', 'con.txt', 'a/NUL', 'a/aux.json', 'COM1', 'lpt9.log', 'a/b.', 'a/b ', 'a. /c', 'a/..b/.']) expect(isSafePackPath(bad), bad).toBe(false)
  })
})
