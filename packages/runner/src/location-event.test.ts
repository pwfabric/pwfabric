// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { announceLocation, writeHistory } from './location-event.js'

describe('pw-locationchange on a server', () => {
  it('announceLocation does nothing and does not throw without a window', () => {
    expect(typeof window).toBe('undefined')
    expect(() => announceLocation()).not.toThrow()
  })

  it('importing the router module touches nothing global', async () => {
    await expect(import('./router.js')).resolves.toBeDefined()
    expect(typeof writeHistory).toBe('function')
  })
})
