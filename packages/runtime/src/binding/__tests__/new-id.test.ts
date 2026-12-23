/** newId(): a new random, URL-safe id on every call (5.3). */
import { describe, it, expect } from 'vitest'
import { resolveValueIn } from '../../render/resolve-expressions.js'

describe('newId()', () => {
  it('is 22 URL-safe characters, new on every call', () => {
    const a = resolveValueIn('{{newId()}}', {}) as string
    const b = resolveValueIn('{{newId()}}', {}) as string
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(b).not.toBe(a)
  })
})
