/**
 * The tab's `sessionState` belongs to the person who wrote it. Cleared only
 * on sign-out, it outlived a session that expired, or a tab closed without
 * signing out, and the next person who signed in on that computer found the
 * last one's basket. Each signed-in write records its owner; a different
 * person (or nobody) claiming the tab clears it; what nobody wrote carries
 * into the first sign-in.
 */
import { describe, expect, it } from 'vitest'
import { appSessionOwner, browserSessionState, sessionStateKey } from './session-state.js'
import { readAppSession, writeAppSession } from './app-session.js'

function memory(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  }
}

describe('sessionState and its owner', () => {
  it('a different person claiming the tab finds nothing of the last one', () => {
    const storage = memory()
    let who = 'app:ada'
    const s = browserSessionState(sessionStateKey('shop'), storage, () => who)
    s.write({ basket: ['tea'] })
    who = 'app:bora'
    s.claim(who)
    expect(s.read()).toEqual({})
  })
  it('the same person keeps it', () => {
    const storage = memory()
    const s = browserSessionState(sessionStateKey('shop'), storage, () => 'app:ada')
    s.write({ basket: ['tea'] })
    s.claim('app:ada')
    expect(s.read()).toEqual({ basket: ['tea'] })
  })
  it('nobody signed in does not get a signed-in person’s session', () => {
    const storage = memory()
    const s = browserSessionState(sessionStateKey('shop'), storage, () => 'app:ada')
    s.write({ basket: ['tea'] })
    s.claim('')
    expect(s.read()).toEqual({})
  })
  it('what was written signed out carries into the first sign-in, and is then that person’s', () => {
    const storage = memory()
    let who = ''
    const s = browserSessionState(sessionStateKey('shop'), storage, () => who)
    s.write({ basket: ['tea'] })
    who = 'app:ada'
    s.claim(who)
    expect(s.read()).toEqual({ basket: ['tea'] })
    s.write({ step: 2 })
    s.claim('app:bora')
    expect(s.read()).toEqual({})
  })
  it('an expired app session read back from the tab takes the session state with it', () => {
    const storage = memory()
    const s = browserSessionState(sessionStateKey('shop'), storage, () => 'app:ada')
    s.write({ basket: ['tea'] })
    writeAppSession(storage, 'shop', { token: 't', expiresAt: new Date(Date.now() - 1000).toISOString(), principal: { id: 'ada' } } as never)
    expect(readAppSession(storage, 'shop')).toBeNull()
    expect(s.read()).toEqual({})
    expect(storage.getItem(`${sessionStateKey('shop')}:owner`)).toBeNull()
  })
  it('a session that has not expired leaves it (guard)', () => {
    const storage = memory()
    const s = browserSessionState(sessionStateKey('shop'), storage, () => 'app:ada')
    s.write({ basket: ['tea'] })
    writeAppSession(storage, 'shop', { token: 't', expiresAt: new Date(Date.now() + 60_000).toISOString(), principal: { id: 'ada' } } as never)
    expect(readAppSession(storage, 'shop')).not.toBeNull()
    expect(s.read()).toEqual({ basket: ['tea'] })
  })
})

describe('the owner, from the raw parts', () => {
  it('ids with ":" never collide', () => {
    expect(appSessionOwner({ token: 't1', principal: { id: 'org:1:ada' } })).not.toBe(appSessionOwner({ token: 't2', principal: { id: 'org:1:bora' } }))
    expect(appSessionOwner({ token: 't1', principal: { id: 'a:b' } })).not.toBe(appSessionOwner({ token: 't1', principal: { id: 'a' } }))
  })
  it('before the profile is known, two people never share an owner; the same token does', () => {
    const a = appSessionOwner({ token: 'token-of-ada' })
    const b = appSessionOwner({ token: 'token-of-bora' })
    expect(a).not.toBe(b)
    expect(appSessionOwner({ token: 'token-of-ada' })).toBe(a)
    expect(a).not.toContain('token-of-ada')
  })
  it('claimed before hydration, the state moves to the person once known — for the same token only', () => {
    const storage = memory()
    const early = appSessionOwner({ token: 'tok-a' })
    let who = early
    const s = browserSessionState(sessionStateKey('shop'), storage, () => who)
    s.write({ basket: ['tea'] })
    const known = appSessionOwner({ token: 'tok-a', principal: { id: 'ada' } })
    s.rebind(appSessionOwner({ token: 'tok-b' }), known) // another token: nothing moves
    who = known
    s.claim(known)
    expect(s.read()).toEqual({})
    // again, with the same token
    who = early
    s.write({ basket: ['tea'] })
    s.rebind(early, known)
    who = known
    s.claim(known)
    expect(s.read()).toEqual({ basket: ['tea'] })
  })
  it('anonymous, then A, then B: A takes it, B finds nothing; A again keeps it', () => {
    const storage = memory()
    const s = browserSessionState(sessionStateKey('shop'), storage, () => '')
    s.write({ basket: ['tea'] })
    const A = appSessionOwner({ token: 'x', principal: { id: 'ada' } })
    const B = appSessionOwner({ token: 'y', principal: { id: 'bora' } })
    s.claim(A)
    expect(s.read()).toEqual({ basket: ['tea'] })
    expect(storage.getItem(`${sessionStateKey('shop')}:owner`)).toBe(A)
    s.claim(A)
    expect(s.read()).toEqual({ basket: ['tea'] })
    s.claim(B)
    expect(s.read()).toEqual({})
  })
})
