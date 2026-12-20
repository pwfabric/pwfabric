import { describe, expect, it, vi } from 'vitest'
import { sessionDataCache } from './data-cache.js'
import type { KeyValueStorage } from './pkce.js'

function memoryStorage(): KeyValueStorage & { readonly size: () => number } {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    size: () => map.size,
  }
}

describe('sessionDataCache — yesterday\'s rows while today\'s load', () => {
  it('round-trips a value through the storage as JSON', () => {
    const storage = memoryStorage()
    const cache = sessionDataCache(storage, 'app-1')
    cache.as('').set('k1', [{ id: 1 }])
    expect(cache.as('').get('k1')).toEqual([{ id: 1 }])
    expect(sessionDataCache(storage, 'app-1').as('').get('k1')).toEqual([{ id: 1 }])
  })

  it('is scoped to the app, so two apps on one origin never read each other', () => {
    const storage = memoryStorage()
    sessionDataCache(storage, 'app-1').as('').set('k1', 'one')
    expect(sessionDataCache(storage, 'app-2').as('').get('k1')).toBeUndefined()
  })

  it('answers nothing for a missing or corrupt entry', () => {
    const storage = memoryStorage()
    const cache = sessionDataCache(storage, 'app-1')
    expect(cache.as('').get('missing')).toBeUndefined()
    storage.setItem('pwapp_data:app-1:bad', '{not json')
    expect(cache.as('').get('bad')).toBeUndefined()
  })

  it('keeps only the most recent entries, so the storage never fills up', () => {
    const storage = memoryStorage()
    const cache = sessionDataCache(storage, 'app-1', { maxEntries: 3 })
    cache.as('').set('a', 1)
    cache.as('').set('b', 2)
    cache.as('').set('c', 3)
    cache.as('').set('d', 4)
    expect(cache.as('').get('a')).toBeUndefined()
    expect(cache.as('').get('d')).toBe(4)
    expect(storage.size()).toBeLessThanOrEqual(5) // three entries, the index and whose they are
  })

  it('swallows a storage that refuses to write, rather than breaking the page', () => {
    const storage = memoryStorage()
    storage.setItem = vi.fn(() => {
      throw new Error('QuotaExceededError')
    })
    const cache = sessionDataCache(storage, 'app-1')
    expect(() => cache.as('').set('k', 'v')).not.toThrow()
    expect(cache.as('').get('k')).toBeUndefined()
  })

  it("clear() drops every entry of this app — a signed-out visitor must not see the previous visitor's rows", () => {
    const storage = memoryStorage()
    const cache = sessionDataCache(storage, 'app-1')
    const other = sessionDataCache(storage, 'app-2')
    cache.as('').set('a', 1)
    cache.as('').set('b', 2)
    other.as('').set('a', 'keep')
    cache.clear()
    expect(cache.as('').get('a')).toBeUndefined()
    expect(cache.as('').get('b')).toBeUndefined()
    expect(other.as('').get('a')).toBe('keep')
    expect(storage.size()).toBe(4) // app-2's entry, its index, and whose the rows of each app are
  })

  it('clear() leaves nothing behind, not even the mark of whose rows they were', () => {
    const storage = memoryStorage()
    const cache = sessionDataCache(storage, 'app-1')
    cache.as('ada admin').set('k1', [{ id: 1 }])
    cache.clear()
    expect(storage.size()).toBe(0)
  })

  it('clear() on a refusing storage does not throw', () => {
    const storage = memoryStorage()
    storage.removeItem = vi.fn(() => {
      throw new Error('SecurityError')
    })
    const cache = sessionDataCache(storage, 'app-1')
    cache.as('').set('a', 1)
    expect(() => cache.clear()).not.toThrow()
  })
})

describe('sessionDataCache - blob addresses', () => {
  it('does not keep a blob: address (it dies with the page), not even inside a JSON text', () => {
    const cache = sessionDataCache(memoryStorage(), 'app')
    cache.as('').set('k', { rows: [{ Icon: 'blob:http://localhost:4960/2ad16e7b-ca5d', Files: '[{"url":"blob:http://localhost:4960/aa-bb","name":"a.png"}]', Title: 'x' }] })
    expect(cache.as('').get('k')).toEqual({ rows: [{ Icon: '', Files: '[{"url":"","name":"a.png"}]', Title: 'x' }] })
  })
})

describe('whose rows they are', () => {
  const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; all: Map<string, string> } => {
    const all = new Map<string, string>()
    return { all, getItem: (k) => all.get(k) ?? null, setItem: (k, v) => void all.set(k, v), removeItem: (k) => void all.delete(k) }
  }
  it('another person, or nobody, finds none of them, also on the next page', () => {
    const storage = memory()
    sessionDataCache(storage, 'app').as('ada').set('orders', [1])
    expect(sessionDataCache(storage, 'app').as('ada').get('orders')).toEqual([1])
    expect(sessionDataCache(storage, 'app').as('').get('orders')).toBeUndefined()
    expect(sessionDataCache(storage, 'app').as('ada').get('orders')).toBeUndefined()
    expect([...storage.all].join()).not.toContain('ada')
  })
  it('an answer still on its way when the person left writes nothing', () => {
    const storage = memory()
    const cache = sessionDataCache(storage, 'app')
    const ada = cache.as('ada')
    cache.clear()
    ada.set('orders', [1])
    const nobody = cache.as('')
    ada.set('orders', [2])
    expect([nobody.get('orders'), cache.as('').get('orders'), ada.get('orders')]).toEqual([undefined, undefined, undefined])
  })
})
