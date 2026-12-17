import { afterEach, describe, expect, it, vi } from 'vitest'
import { isNamespacedEvent, warnLegacyEvent } from '../event-names.js'

afterEach(() => vi.restoreAllMocks())

describe('block event names (5.0)', () => {
  it('takes <namespace>:<name> only', () => {
    expect(isNamespacedEvent('block:click')).toBe(true)
    expect(isNamespacedEvent('form:submit')).toBe(true)
    expect(isNamespacedEvent('click')).toBe(false)
    expect(isNamespacedEvent('block.click')).toBe(false)
    expect(isNamespacedEvent('block: click')).toBe(false)
    expect(isNamespacedEvent(undefined)).toBe(false)
  })

  it('says a dropped name once, with the block that sent it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warnLegacyEvent('tap', 'b1')
    warnLegacyEvent('tap', 'b2')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"tap" from block "b1"')
  })
})
