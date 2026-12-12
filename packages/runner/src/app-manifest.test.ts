import { describe, expect, it, vi } from 'vitest'
import { checkApp, parseAppManifest, scopedSession, type AppManifest, type HostCapabilities } from './app-manifest.js'
import type { AuthBridge } from './auth.js'

const manifest = (over: Partial<AppManifest> = {}): AppManifest => ({
  id: 'shop',
  title: { tr: 'Shop', en: 'Shop' },
  version: '0.1.0',
  engine: '3.15.0',
  entry: 'home',
  requires: { identity: 'oidc', scopes: ['Records.Read'], resources: ['https://api.example.com'] },
  blocks: ['button', 'content-list'],
  signature: null,
  license: null,
  ...over,
})
const host = (over: Partial<HostCapabilities> = {}): HostCapabilities => ({
  identity: 'oidc',
  scopes: ['Records.Read', 'Profile.Read'],
  consentable: [],
  server: false,
  engine: '3.15.0',
  blocks: ['button', 'content-list', 'container'],
  ...over,
})

describe('parseAppManifest', () => {
  it('accepts a complete manifest and keeps the reserved fields empty', () => {
    expect(parseAppManifest(manifest())).toMatchObject({ id: 'shop', signature: null, license: null })
  })
  it('lists every problem', () => {
    expect(() => parseAppManifest({ id: '', requires: { identity: 'magic' } })).toThrow(/id.*title.*requires\.identity/s)
  })
})

describe('host settings', () => {
  it('are optional booleans; anything else is a problem', () => {
    expect(parseAppManifest({ ...manifest(), host: { followTheme: true } }).host).toEqual({ followTheme: true })
    expect(() => parseAppManifest({ ...manifest(), host: { followTheme: 'yes' } })).toThrow(/host/)
  })
})

describe('audience', () => {
  const m = (audience?: string[]) => manifest({ ...(audience ? { audience } : {}) })
  it('no audience: everyone; an audience needs one of its group keys (case-insensitive), and fails closed when no groups are known', () => {
    expect(checkApp(m(), host()).status).toBe('opens')
    expect(checkApp(m([]), host()).status).toBe('opens')
    expect(checkApp(m(['ed-admin']), host()).status).toBe('no-access')
    expect(checkApp(m(['ed-admin']), host({ groups: ['g-members'] })).status).toBe('no-access')
    expect(checkApp(m(['ed-admin', 'ed-content']), host({ groups: ['ED-Content'] })).status).toBe('opens')
  })
  it('no-access wins over every other status; a bad audience is a problem', () => {
    expect(checkApp(manifest({ audience: ['ed-admin'], requires: { identity: 'oidc', server: true } }), host()).status).toBe('no-access')
    expect(() => parseAppManifest({ ...manifest(), audience: 'ed-admin' })).toThrow(/audience/)
  })
})

describe('checkApp', () => {
  it('opens when identity, scopes and blocks are all there', () => {
    expect(checkApp(manifest(), host())).toEqual({ status: 'opens' })
  })
  it('needs-newer-hub lists the missing block types', () => {
    expect(checkApp(manifest({ blocks: ['button', 'app-new'] }), host())).toEqual({ status: 'needs-newer-hub', missingBlocks: ['app-new'] })
  })
  it('needs-newer-hub for a newer engine', () => {
    expect(checkApp(manifest({ engine: '3.16.0' }), host()).status).toBe('needs-newer-hub')
  })
  it('unsupported-here when the app needs a server and the host has none', () => {
    expect(checkApp(manifest({ requires: { identity: 'oidc', server: true } }), host()).status).toBe('unsupported-here')
  })
  it('an app that needs no sign-in opens in any host', () => {
    expect(checkApp(manifest({ requires: { identity: 'none' } }), host()).status).toBe('opens')
  })
  it('separate-sign-in for another identity', () => {
    expect(checkApp(manifest({ requires: { identity: 'password' } }), host()).status).toBe('separate-sign-in')
  })
  it('needs-consent when a scope is not granted but can be asked for', () => {
    const r = checkApp(manifest({ requires: { identity: 'oidc', scopes: ['Events.Write'] } }), host({ consentable: ['Events.Write'] }))
    expect(r).toEqual({ status: 'needs-consent', missingScopes: ['Events.Write'] })
  })
  it('a scope that cannot be granted is unsupported-here', () => {
    expect(checkApp(manifest({ requires: { identity: 'oidc', scopes: ['Mail.Write'] } }), host()).status).toBe('unsupported-here')
  })
  it('precedence: unsupported-here over newer-hub over separate-sign-in', () => {
    const m = manifest({ blocks: ['zzz'], requires: { identity: 'oidc', server: true } })
    expect(checkApp(m, host()).status).toBe('unsupported-here')
    expect(checkApp({ ...m, requires: { identity: 'oidc' } }, host()).status).toBe('needs-newer-hub')
  })
  it('identity none opens everywhere', () => {
    expect(checkApp(manifest({ requires: { identity: 'none' } }), host({ identity: 'none', scopes: [] })).status).toBe('opens')
  })
})

describe('requires.resources', () => {
  it('is required when scopes are asked for: there is no default resource', () => {
    expect(() => parseAppManifest({ ...manifest(), requires: { identity: 'oidc', scopes: ['Records.Read'] } })).toThrow(/resources/)
    expect(() => parseAppManifest({ ...manifest(), requires: { identity: 'oidc' } })).not.toThrow()
  })
  it('a host signed in at another issuer asks for a separate sign-in', () => {
    const req = { identity: 'oidc', issuer: 'https://login.example/a' } as const
    expect(checkApp(manifest({ requires: req }), host({ issuer: 'https://login.example/b' })).status).toBe('separate-sign-in')
    expect(checkApp(manifest({ requires: { ...req, scopes: [] } }), host({ issuer: 'https://login.example/a', scopes: [] })).status).toBe('opens')
  })
  it('a title is text by any locale tag', () => {
    expect(parseAppManifest({ ...manifest(), title: { fr: 'Boutique' } }).title).toEqual({ fr: 'Boutique' })
    expect(() => parseAppManifest({ ...manifest(), title: {} })).toThrow(/title/)
  })
})

describe('scopedSession', () => {
  const parent = (): AuthBridge =>
    ({
      session: { user: { email: 'a@b' } },
      lastError: undefined,
      init: vi.fn(async () => undefined),
      loginWithPkce: vi.fn(),
      logout: vi.fn(),
      getAccessToken: vi.fn(async () => 'api-token'),
      getDoorToken: vi.fn(async () => 'door'),
      subscribe: vi.fn(() => () => undefined),
    }) as unknown as AuthBridge
  it('gives a token only for a declared resource and never asks the parent otherwise', async () => {
    const p = parent()
    const s = scopedSession(p, { identity: 'oidc', scopes: ['Records.Read'], resources: ['https://api.example.com'] })
    expect(await s.getAccessToken()).toBe('api-token')
    expect(await s.getAccessToken('https://api.example.com')).toBe('api-token')
    ;(p.getAccessToken as ReturnType<typeof vi.fn>).mockClear()
    expect(await s.getAccessToken('https://evil.example')).toBeUndefined()
    expect(p.getAccessToken).not.toHaveBeenCalled()
  })
  it('asks the parent for the first declared resource when none is named, and for the named one when it is declared', async () => {
    const p = parent()
    const s = scopedSession(p, { identity: 'oidc', resources: ['https://a.example', 'https://b.example'] })
    await s.getAccessToken()
    expect(p.getAccessToken).toHaveBeenLastCalledWith('https://a.example')
    await s.getAccessToken('https://b.example')
    expect(p.getAccessToken).toHaveBeenLastCalledWith('https://b.example')
  })
  it('an app that declares no scopes and no resources gets no token', async () => {
    const p = parent()
    expect(await scopedSession(p, { identity: 'oidc' }).getAccessToken()).toBeUndefined()
  })
  it('never hands over the door token, does not sign in, and logout goes to the parent', async () => {
    const p = parent()
    const s = scopedSession(p, { identity: 'oidc', scopes: ['x'], resources: ['https://api.example.com'] })
    expect(await s.getDoorToken()).toBeUndefined()
    s.loginWithPkce()
    expect(p.loginWithPkce).not.toHaveBeenCalled()
    s.logout()
    expect(p.logout).toHaveBeenCalled()
    expect(s.session).toBe(p.session)
  })
})
