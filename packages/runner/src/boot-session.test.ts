/**
 * The order the runner learns who the visitor is, on every page load.
 *
 * `run-app.ts` is browser orchestration and is not unit-tested, so the order
 * lives here where it can be: the error a failed round trip left behind is
 * read (and wiped) first, a stored session is trusted before the network is
 * asked, and the gateway's cookie is consulted only when nothing is stored —
 * and only for an app whose door the gateway actually keeps.
 *
 * @module @pwfabric/runner/boot-session.test
 */

import { describe, expect, it, vi } from 'vitest'
import { bootSession } from './boot-session.js'
import { appSessionKey, signOut, writeAppSession } from './app-session.js'
import type { KeyValueStorage } from './pkce.js'
import type { PwappAuth, PwappProject } from './types.js'

function memory(): KeyValueStorage & { dump: () => Record<string, string> } {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  }
}

const APP = 'shop'
const future = new Date(Date.now() + 60_000).toISOString()
const PROJECT: PwappProject = {
  id: APP,
  entrySurfaceId: 'home',
  surfaceReceiptFiles: {home:'surfaces/home.receipt.json'}, surfaceOrder: ['home'],
  identity: { required: true, topology: 'app', methods: ['alpha'] },
}
const AUTH = { provider: 'password', providers: [{ method: 'alpha' }] } as unknown as PwappAuth

function gateway(status: number, body: unknown = {}): ReturnType<typeof vi.fn> {
  return vi.fn(async () => ({ ok: status === 200, status, json: async () => body }))
}

function address(search = ''): {
  location: { pathname: string; search: string; hash: string }
  history: { replaceState: ReturnType<typeof vi.fn> }
} {
  return {
    location: { pathname: '/program/', search, hash: '' },
    history: { replaceState: vi.fn() },
  }
}

describe('bootSession', () => {
  it('trusts a stored session and never asks the gateway', async () => {
    const storage = memory()
    writeAppSession(storage, APP, { token: 'stored', expiresAt: future })
    const fetchImpl = gateway(200, { token: 'cookie', expiresAt: future })
    const result = await bootSession({
      project: PROJECT,
      auth: AUTH,
      storage,
      appId: APP,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...address(),
    })
    expect(result).toEqual({ session: { token: 'stored', expiresAt: future }, authError: null })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reads the gateway cookie when nothing is stored, and stores what it got', async () => {
    const storage = memory()
    const fetchImpl = gateway(200, {
      token: 'cookie',
      expiresAt: future,
      principal: { id: 'p1', email: 'a@b.c' },
    })
    const result = await bootSession({
      project: PROJECT,
      auth: AUTH,
      storage,
      appId: APP,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...address(),
    })
    expect(result.session?.token).toBe('cookie')
    expect(JSON.parse(storage.dump()[appSessionKey(APP)] as string)).toEqual({
      token: 'cookie',
      expiresAt: future,
      principal: { id: 'p1', email: 'a@b.c' },
    })
  })

  it('reports no session and stores nothing when the gateway says 401', async () => {
    const storage = memory()
    const result = await bootSession({
      project: PROJECT,
      auth: AUTH,
      storage,
      appId: APP,
      fetchImpl: gateway(401) as unknown as typeof fetch,
      ...address(),
    })
    expect(result).toEqual({ session: null, authError: null })
    expect(storage.dump()).toEqual({})
  })

  it('reads and wipes the auth error first — even when a session is stored', async () => {
    const storage = memory()
    writeAppSession(storage, APP, { token: 'stored', expiresAt: future })
    const { location, history } = address('?auth_error=access_denied')
    const result = await bootSession({
      project: PROJECT,
      auth: AUTH,
      storage,
      appId: APP,
      fetchImpl: gateway(401) as unknown as typeof fetch,
      location,
      history,
    })
    expect(result.authError).toBe('access_denied')
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/program/')
  })

  it('does not ask the gateway for an external-issuer app', async () => {
    const fetchImpl = gateway(200, { token: 'cookie', expiresAt: future })
    const result = await bootSession({
      project: { ...PROJECT, identity: { required: true, topology: 'external' } },
      auth: { provider: 'oauth2-pkce', issuer: 'https://id', clientId: 'c', scopes: [] },
      storage: memory(),
      appId: APP,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...address(),
    })
    expect(result.session).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not ask the gateway for a PKCE door even if the project omitted its topology', async () => {
    const fetchImpl = gateway(200, { token: 'cookie', expiresAt: future })
    await bootSession({
      project: { ...PROJECT, identity: { required: true } },
      auth: { provider: 'oauth2-pkce', issuer: 'https://id', clientId: 'c', scopes: [] },
      storage: memory(),
      appId: APP,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...address(),
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not ask the gateway for an app with no auth declaration', async () => {
    const fetchImpl = gateway(200, { token: 'cookie', expiresAt: future })
    const result = await bootSession({
      project: { ...PROJECT, identity: undefined },
      auth: null,
      storage: memory(),
      appId: APP,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...address(),
    })
    expect(result.session).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reads the real address bar and fetch by default', async () => {
    vi.stubGlobal('location', { pathname: '/', search: '', hash: '' })
    vi.stubGlobal('history', { replaceState: vi.fn() })
    const spy = gateway(401)
    vi.stubGlobal('fetch', spy)
    try {
      const result = await bootSession({ project: PROJECT, auth: AUTH, storage: memory(), appId: APP })
      expect(result).toEqual({ session: null, authError: null })
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not take up again a session the person signed out of while the gateway did not hear it, and asks it once more', async () => {
    const notes = memory()
    vi.stubGlobal('localStorage', notes)
    const boot = (fetchImpl: unknown) => bootSession({ project: PROJECT, auth: AUTH, storage: memory(), appId: APP, fetchImpl: fetchImpl as typeof fetch, ...address() })
    try {
      vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
      await signOut(AUTH, 'left')
      // Still not heard: the answer to the retry is a refusal.
      // Somebody else came in by password meanwhile and left as well: the cookie is the first one's still.
      await signOut(AUTH, 'second')
      const deaf = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST' ? { ok: false, status: 503 } : { ok: true, status: 200, json: async () => ({ token: 'left', expiresAt: future }) }))
      expect((await boot(deaf)).session).toBeNull()
      expect((await boot(deaf)).session).toBeNull()
      expect(deaf.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2)
      // Another sign-in, in this tab or another, is somebody who came in.
      expect((await boot(gateway(200, { token: 'new', expiresAt: future }))).session?.token).toBe('new')
      // Heard: the note is gone, and holds no token while it is there.
      expect(Object.values(notes.dump()).join()).not.toContain('left')
      const hears = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST' ? { ok: true, status: 200 } : { ok: true, status: 200, json: async () => ({ token: 'left', expiresAt: future }) }))
      expect((await boot(hears)).session).toBeNull()
      expect(notes.dump()).toEqual({})
      // A few are kept, not every one there ever was.
      for (let i = 0; i < 20; i++) await signOut(AUTH, `left-${i}`)
      expect(Object.values(notes.dump()).join().split(' ')).toHaveLength(5)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
