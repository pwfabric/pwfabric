import { describe, expect, it, vi } from 'vitest'
import { declaredBaseOf, declaredBasesOf, isConnectionOnOwnApi, isOwnApiRef, ownApiBaseOf } from './api-base.js'
import type { PwappAuth } from './types.js'

const PAGE = 'https://app.example/shop/'

describe('ownApiBaseOf', () => {
  it('reads the base out of a password door, as before', () => {
    expect(ownApiBaseOf({ provider: 'password', loginUrl: 'https://api.example/apps/a/login' } as PwappAuth)).toBe(
      'https://api.example/apps/a'
    )
    expect(ownApiBaseOf({ loginUrl: '/_host/login' })).toBe('/_host')
  })

  it('reads the same base out of a provider-only door whose gateway listens under it', () => {
    const gateway = {
      provider: 'platform',
      providers: [{ method: 'alpha' }],
      startUrl: 'https://api.example/apps/a/_auth/start',
      gatewaySessionUrl: 'https://api.example/apps/a/_auth/session',
      gatewayLogoutUrl: 'https://api.example/apps/a/_auth/logout',
    } as PwappAuth
    expect(ownApiBaseOf(gateway)).toBe('https://api.example/apps/a')
    expect(ownApiBaseOf({ gatewaySessionUrl: '/_host/_auth/session' })).toBe('/_host')
  })

  it('prefers a stated apiBase over every door address', () => {
    expect(ownApiBaseOf({ apiBase: 'https://api.example/apps/b/', loginUrl: 'https://other/login' })).toBe(
      'https://api.example/apps/b'
    )
  })

  it('gives nothing when no address names a base', () => {
    expect(ownApiBaseOf(null)).toBeNull()
    expect(ownApiBaseOf({})).toBeNull()
    // A gateway on the app's own origin: the base is not in the address.
    expect(ownApiBaseOf({ startUrl: '/_auth/start', gatewaySessionUrl: '/_auth/session' })).toBeNull()
    expect(ownApiBaseOf({ loginUrl: 'https://api.example/signin' })).toBeNull()
    // The issuer's own sign-out address is not a door of the app's API.
    expect(ownApiBaseOf({ provider: 'oauth2-pkce', endSession: 'https://id.example.test/logout' } as PwappAuth)).toBeNull()
  })
})

describe('isOwnApiRef', () => {
  it('matches the base as written or resolved against the page', () => {
    expect(isOwnApiRef('/_host', '/_host', PAGE)).toBe(true)
    expect(isOwnApiRef('/_host/', '/_host', PAGE)).toBe(true)
    expect(isOwnApiRef('https://app.example/_host', '/_host', PAGE)).toBe(true)
  })

  it('never matches another address, an absent ref or an absent base', () => {
    expect(isOwnApiRef('https://third-party.example/api', '/_host', PAGE)).toBe(false)
    expect(isOwnApiRef('/_host/records', '/_host', PAGE)).toBe(false)
    expect(isOwnApiRef(undefined, '/_host', PAGE)).toBe(false)
    expect(isOwnApiRef('/_host', null, PAGE)).toBe(false)
  })
})

describe('declared bases: where the visitor\'s token may follow a request', () => {
  const PKCE = { provider: 'oauth2-pkce', apiBase: 'https://api.example/v1/' } as PwappAuth

  it('an issuer app\'s apiBase and each connection\'s resource address are the bases; nothing else is', () => {
    const bases = declaredBasesOf(PKCE, [{ resource: 'https://billing.example/v2' }, { resource: 'api://opaque-audience' }, {}])
    expect(bases).toEqual([
      { base: 'https://api.example/v1', resource: undefined },
      { base: 'https://billing.example/v2', resource: 'https://billing.example/v2' },
    ])
  })

  it('skips a base that is plain http (the token never follows it), but keeps a loopback one', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const bases = declaredBasesOf({ provider: 'oauth2-pkce', apiBase: 'http://api.example/v1' } as PwappAuth, [{ resource: 'http://billing.example/v2' }, { resource: 'http://localhost:4000/v2' }, { resource: 'http://[::1]:4000' }])
    expect(bases.map((b) => b.base)).toEqual(['http://localhost:4000/v2', 'http://[::1]:4000'])
    expect(quiet).toHaveBeenCalledWith(expect.stringContaining('would carry a token in the clear'))
    quiet.mockRestore()
  })

  it('an app door\'s apiBase is the host\'s own and is not a declared base', () => {
    expect(declaredBasesOf({ provider: 'password', apiBase: '/_host' } as PwappAuth, [])).toEqual([])
    expect(declaredBasesOf(null, undefined)).toEqual([])
  })

  it('an address is under a base at a path boundary; the longest base wins; a look-alike host is not under it', () => {
    const bases = declaredBasesOf(PKCE, [{ resource: 'https://api.example/v1/billing' }])
    expect(declaredBaseOf(bases, 'https://api.example/v1/me?x=1')?.base).toBe('https://api.example/v1')
    expect(declaredBaseOf(bases, 'https://api.example/v1/billing/invoices')?.resource).toBe('https://api.example/v1/billing')
    expect(declaredBaseOf(bases, 'https://api.example/v1')?.base).toBe('https://api.example/v1')
    expect(declaredBaseOf(bases, 'https://api.example/v10/me')).toBeUndefined()
    expect(declaredBaseOf(bases, 'https://api.example.evil.test/v1/me')).toBeUndefined()
    expect(declaredBaseOf(bases, '/relative')).toBeUndefined()
  })
})

describe('a declared connection on the app\'s own api (isConnectionOnOwnApi)', () => {
  const base = 'https://api.example.com/app'
  const page = 'https://shop.example.com/'
  it('is the api base or under it, filled from the connection\'s config, with or without a scheme', () => {
    expect(isConnectionOnOwnApi({ host: '{baseUrl}' }, { baseUrl: 'https://api.example.com/app' }, base, page)).toBe(true)
    expect(isConnectionOnOwnApi({ host: '{baseUrl}/files' }, { baseUrl: 'api.example.com/app' }, base, page)).toBe(true)
    expect(isConnectionOnOwnApi({ host: 'api.example.com/app/' }, {}, base, page)).toBe(true)
  })
  it('is not another host, a sibling path, a missing config value, or an app with no api base', () => {
    expect(isConnectionOnOwnApi({ host: '{baseUrl}' }, { baseUrl: 'https://files.example.org' }, base, page)).toBe(false)
    expect(isConnectionOnOwnApi({ host: 'api.example.com/application' }, {}, base, page)).toBe(false)
    expect(isConnectionOnOwnApi({ host: '{baseUrl}' }, {}, base, page)).toBe(false)
    expect(isConnectionOnOwnApi({ host: '{baseUrl}' }, { baseUrl: base }, null, page)).toBe(false)
    expect(isConnectionOnOwnApi(undefined, { baseUrl: base }, base, page)).toBe(false)
  })
})
