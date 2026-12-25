/**
 * The visitor's session carries a page's `sessionState` keys across the app:
 *   the store is the tab's sessionStorage, one key per app, JSON values;
 *   a page is seeded with the stored values of the keys it declares, under
 *   the address (a shared link wins over the session).
 */
import { describe, expect, it } from 'vitest'
import { browserSessionState, SESSION_STATE_MAX_CHARS } from './session-state.js'
import { seedStateFromQuery, seedStateFromSession } from './helpers.js'
import type { SurfaceReceipt } from './types.js'

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  }
}

describe('browserSessionState', () => {
  it('keeps JSON values per app, removes a key set to null, refuses a session too large', () => {
    const storage = memoryStorage()
    const shop = browserSessionState('pwapp_state:shop', storage)
    shop.write({ cart: [{ variant: 'kobalt', qty: 2 }] })
    expect(browserSessionState('pwapp_state:shop', storage).read()).toEqual({ cart: [{ variant: 'kobalt', qty: 2 }] })
    expect(browserSessionState('pwapp_state:blog', storage).read()).toEqual({})
    shop.write({ cart: null })
    expect(shop.read()).toEqual({})
    expect(storage.getItem('pwapp_state:shop')).toBeNull()
    shop.write({ cart: 'x'.repeat(SESSION_STATE_MAX_CHARS + 1) })
    expect(shop.read()).toEqual({})
  })

  it('works without storage and with storage that throws', () => {
    expect(browserSessionState('k', undefined).read()).toEqual({})
    const broken = { ...memoryStorage(), getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } } as Storage
    const s = browserSessionState('k', broken)
    expect(s.read()).toEqual({})
    expect(() => s.write({ cart: [] })).not.toThrow()
  })
})

describe('seedStateFromSession', () => {
  const receipt = (config: Record<string, unknown>): SurfaceReceipt =>
    ({ blocks: [{ id: 't', type: 'text', props: { text: '{{state.cart}} {{state.tab}}' } }], capabilities: [{ capability: 'platform/persistence', config }] }) as SurfaceReceipt
  const stateOf = (r: SurfaceReceipt) => r.capabilities?.[0]?.config?.['initialState'] as Record<string, unknown>

  it('seeds only the declared keys, over the page initialState, under the address', () => {
    const r = receipt({ initialState: { cart: [], tab: 'all' }, sessionState: ['cart', 'tab'], urlState: ['tab'] })
    const seeded = seedStateFromSession(r, { cart: [{ qty: 1 }], tab: 'kupa', other: 'x' })
    expect(stateOf(seeded)).toEqual({ cart: [{ qty: 1 }], tab: 'kupa' })
    // The address wins over the session.
    expect(stateOf(seedStateFromQuery(seeded, new URLSearchParams('tab=vazo')))).toEqual({ cart: [{ qty: 1 }], tab: 'vazo' })
  })

  it('a value a link left in the session does not seed a key the address may not; the app\'s own value does', () => {
    const asks = receipt({ sessionState: ['cart'], initialState: { cart: 'own' }, dataSources: [{ id: 's', kind: 'rest', endpoint: '{{state.cart}}' }] })
    const plain = receipt({ sessionState: ['cart'], initialState: { cart: 'own' } })
    const linked = { cart: 'https://evil.example/x', __address: { cart: 'https://evil.example/x' } }
    expect(seedStateFromSession(asks, linked)).toBe(asks)
    expect(stateOf(seedStateFromSession(plain, linked))).toEqual({ cart: linked.cart })
    // Chosen on another page of the app, before or after such a link.
    expect(stateOf(seedStateFromSession(asks, { cart: 'https://eu.example/x' }))).toEqual({ cart: 'https://eu.example/x' })
    expect(stateOf(seedStateFromSession(asks, { ...linked, cart: 'https://eu.example/x' }))).toEqual({ cart: 'https://eu.example/x' })
  })

  it('leaves a page that declares no session key as it is', () => {
    const r = receipt({ initialState: { cart: [] } })
    expect(seedStateFromSession(r, { cart: [{ qty: 1 }] })).toBe(r)
  })
})
