/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createShellSelectionStore } from './shell-selection.js'

describe('shell selection store: popstate', () => {
  afterEach(() => vi.restoreAllMocks())

  it('many stores share one window listener, held only while someone subscribes', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const stores = Array.from({ length: 20 }, () => createShellSelectionStore(true))
    expect(add.mock.calls.filter((c) => c[0] === 'popstate')).toHaveLength(0)
    const seen = vi.fn()
    const offs = stores.map((s) => s.subscribe(seen))
    expect(add.mock.calls.filter((c) => c[0] === 'popstate')).toHaveLength(1)
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(seen).toHaveBeenCalledTimes(20)
    offs.forEach((off) => off())
    expect(remove.mock.calls.filter((c) => c[0] === 'popstate')).toHaveLength(1)
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(seen).toHaveBeenCalledTimes(20)
  })

  it('a store that does not sync adds none', () => {
    const add = vi.spyOn(window, 'addEventListener')
    createShellSelectionStore(false).subscribe(() => undefined)
    expect(add.mock.calls.filter((c) => c[0] === 'popstate')).toHaveLength(0)
  })
})
