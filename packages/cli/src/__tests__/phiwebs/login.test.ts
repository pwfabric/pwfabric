/**
 * `pwf login`, `whoami` and `logout` against a fake OIDC auth service:
 * discovery, the authorization redirect to a loopback port, PKCE S256, the
 * `resource` and `state`, refresh when the access token has expired,
 * revocation. No network beyond 127.0.0.1.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../../index.js'
import { runLogin as loginBody, runLogout as logoutBody, runWhoami as whoamiBody, type AccountDeps } from '../../commands/login.js'
import { guard } from '../../commands/lib/flags.js'
import type { CommandIO, ParsedArgs } from '../../commands/types.js'
import { authUrl, configDir, CREDENTIALS_FILE, DEFAULT_API_URL, DEFAULT_AUTH_URL } from '../../phiwebs/config.js'
import { readSession } from '../../phiwebs/session.js'
import { capture, tempDir } from '../commands/helpers.js'
import { startFakeAuth, type FakeAuth, type FakeAuthOptions } from './fake-platform.js'

const closers: { close(): Promise<void> }[] = []
afterEach(async () => {
  while (closers.length) await (closers.pop() as { close(): Promise<void> }).close()
})

/** A user whose browser follows the sign-in address (and its redirect to the loopback). */
const browser: AccountDeps['openBrowser'] = async (url) => {
  await fetch(url)
}

async function setup(options?: FakeAuthOptions): Promise<{ auth: FakeAuth; env: Record<string, string>; dir: string; home: string }> {
  const auth = await startFakeAuth(options)
  closers.push(auth)
  const home = await tempDir()
  return { auth, home, env: { APPDATA: home, XDG_CONFIG_HOME: home, PWF_AUTH_URL: auth.url }, dir: join(home, 'pwfabric') }
}

const args = (flags: Record<string, string | boolean> = {}): ParsedArgs => ({ positionals: [], flags })
const runLogin = (a: ParsedArgs, io: CommandIO, d?: AccountDeps) => guard('login', io, () => loginBody(a, io, d))
const runWhoami = (a: ParsedArgs, io: CommandIO, d?: AccountDeps) => guard('whoami', io, () => whoamiBody(a, io, d))
const runLogout = (a: ParsedArgs, io: CommandIO, d?: AccountDeps) => guard('logout', io, () => logoutBody(a, io, d))

describe('configuration', () => {
  it('defaults to the PhiWebs services; the flag wins over the environment', () => {
    expect(DEFAULT_AUTH_URL).toBe('https://auth.phiwebs.com')
    expect(DEFAULT_API_URL).toBe('https://api.phiwebs.com')
    expect(authUrl(undefined, {})).toBe('https://auth.phiwebs.com')
    expect(authUrl(undefined, { PWF_AUTH_URL: 'https://a.example.com/' })).toBe('https://a.example.com')
    expect(authUrl('https://b.example.com', { PWF_AUTH_URL: 'https://a.example.com' })).toBe('https://b.example.com')
    expect(() => authUrl('http://a.example.com', {})).toThrow(/https/)
  })
})

describe('pwf login', () => {
  it('signs in with discovery, PKCE S256, the market resource and a checked state, then whoami shows e-mail and organisation', async () => {
    const { auth, env, dir } = await setup()
    const c = capture(dir, env)
    expect(await runLogin(args(), c.io, { openBrowser: browser }), c.text()).toBe(0)
    expect(c.text()).toContain('Signed in to')
    expect(c.text()).toContain('ada@example.com (organisation org_acme)')

    const q = auth.authorizations[0] as Record<string, string>
    expect(q).toMatchObject({ client_id: 'pwf-cli', response_type: 'code', code_challenge_method: 'S256', resource: 'urn:phiwebs:market' })
    expect(q['redirect_uri']).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(q['scope']?.split(' ')).toEqual(expect.arrayContaining(['openid', 'email', 'offline_access', 'packs:read', 'licences:read', 'downloads:read']))
    expect(auth.tokenRequests[0]).toMatchObject({ grant_type: 'authorization_code', client_id: 'pwf-cli', resource: 'urn:phiwebs:market' })

    const w = capture(dir, env)
    expect(await runWhoami(args(), w.io), w.text()).toBe(0)
    expect(w.text()).toContain('ada@example.com')
    expect(w.text()).toContain('org_acme')
  })

  it('does not ask for offline_access when the server does not offer it', async () => {
    const { auth, env, dir } = await setup({ offlineAccess: false })
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    expect(auth.authorizations[0]?.['scope']).not.toContain('offline_access')
  })

  it('refuses an answer whose state is not its own', async () => {
    const { env, dir } = await setup()
    const c = capture(dir, env)
    const code = await runLogin(args(), c.io, {
      timeoutMs: 400,
      openBrowser: async (url) => {
        const back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location') as string)
        back.searchParams.set('state', 'forged')
        const res = await fetch(back)
        expect(res.status).toBe(400)
      },
    })
    expect(code).toBe(1)
    expect(c.text()).toContain('no answer from the browser')
    expect(await readSession({ env, home: dir })).toBeNull()
  })

  it('reports a denied sign-in and saves nothing', async () => {
    const { env, dir } = await setup({ deny: 'access_denied' })
    const c = capture(dir, env)
    expect(await runLogin(args(), c.io, { openBrowser: browser })).toBe(1)
    expect(c.text()).toContain('access_denied')
    expect(await readFile(join(configDir({ env }), CREDENTIALS_FILE), 'utf8').catch(() => null)).toBeNull()
  })

  it('refuses a token for another audience (the account panel\'s platform token) and saves nothing', async () => {
    for (const audience of ['platform', ['auth', 'platform']]) {
      const { env, dir } = await setup({ audience })
      const c = capture(dir, env)
      expect(await runLogin(args(), c.io, { openBrowser: browser })).toBe(1)
      expect(c.text()).toContain('not for the market ("market")')
      expect(c.text()).toContain('"platform"')
      expect(await readFile(join(configDir({ env }), CREDENTIALS_FILE), 'utf8').catch(() => null)).toBeNull()
    }
  })

  it('accepts a market token in an audience list, and an opaque token pwf cannot read', async () => {
    for (const audience of [['market', 'auth'], null]) {
      const { env, dir } = await setup({ audience })
      const c = capture(dir, env)
      expect(await runLogin(args(), c.io, { openBrowser: browser }), c.text()).toBe(0)
    }
  })

  it('the flag --auth-url names the service, and the access token is saved without leaking to the screen', async () => {
    const { auth, dir, home } = await setup()
    const env = { APPDATA: home, XDG_CONFIG_HOME: home }
    const c = capture(dir, env)
    expect(await runLogin(args({ 'auth-url': auth.url }), c.io, { openBrowser: browser }), c.text()).toBe(0)
    const saved = JSON.parse(await readFile(join(configDir({ env }), CREDENTIALS_FILE), 'utf8')) as { servers: Record<string, { accessToken: string }> }
    const token = saved.servers[auth.url]?.accessToken as string
    expect(token).toBeTruthy()
    expect(c.text()).not.toContain(token)
  })
})

describe('the session', () => {
  it('refreshes an expired access token, saves the rotated tokens, and keeps who it is for', async () => {
    const { auth, env, dir } = await setup({ expiresIn: 300 })
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    const fresh = await readSession({ env })
    // Ten minutes later the five-minute token has expired.
    const later = await readSession({ env, now: () => Date.now() + 10 * 60_000 })
    expect(later?.accessToken).not.toBe(fresh?.accessToken)
    expect(later?.email).toBe('ada@example.com')
    expect(later?.organisationId).toBe('org_acme')
    const refresh = auth.tokenRequests.find((r) => r['grant_type'] === 'refresh_token')
    expect(refresh).toMatchObject({ client_id: 'pwf-cli', resource: 'urn:phiwebs:market' })
    // The rotated refresh token is the one saved: another refresh works.
    expect((await readSession({ env, now: () => Date.now() + 20 * 60_000 }))?.accessToken).toBeTruthy()
    expect(auth.tokenRequests.filter((r) => r['grant_type'] === 'refresh_token')).toHaveLength(2)
  })

  it('a refresh the server refuses ends the session with a message to log in again', async () => {
    const { auth, env, dir } = await setup({ expiresIn: 300 })
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    auth.refuseRefresh = true
    const c = capture(dir, env)
    expect(await runWhoami(args(), c.io, { now: () => Date.now() + 10 * 60_000 })).toBe(1)
    expect(c.text()).toContain('pwf login')
    expect(await readSession({ env })).toBeNull()
  })

  it.each([500, 503])('a refresh that fails with %i keeps the saved session', async (status) => {
    const { auth, env, dir } = await setup({ expiresIn: 300 })
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    auth.failRefreshWith = status
    const c = capture(dir, env)
    expect(await runWhoami(args(), c.io, { now: () => Date.now() + 10 * 60_000 })).toBe(1)
    expect(await readSession({ env })).not.toBeNull()
    // The auth service recovers: the same session refreshes.
    auth.failRefreshWith = undefined
    expect((await readSession({ env, now: () => Date.now() + 10 * 60_000 }))?.accessToken).toBeTruthy()
  })

  it('a refresh that cannot reach the auth service keeps the saved session', async () => {
    const { env, dir } = await setup({ expiresIn: 300 })
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    const down: typeof fetch = () => Promise.reject(new Error('offline'))
    await expect(readSession({ env, fetch: down, now: () => Date.now() + 10 * 60_000 })).rejects.toMatchObject({ code: 'SERVER_UNREACHABLE' })
    expect(await readSession({ env })).not.toBeNull()
  })

  it('whoami says so when not signed in', async () => {
    const { env, dir } = await setup()
    const c = capture(dir, env)
    expect(await runWhoami(args(), c.io)).toBe(1)
    expect(c.text()).toContain('Not signed in')
  })
})

describe('pwf logout', () => {
  it('revokes the refresh and access tokens and deletes the session', async () => {
    const { auth, env, dir } = await setup()
    expect(await runLogin(args(), capture(dir, env).io, { openBrowser: browser })).toBe(0)
    const saved = JSON.parse(await readFile(join(configDir({ env }), CREDENTIALS_FILE), 'utf8')) as { servers: Record<string, { accessToken: string; refreshToken: string }> }
    const tokens = saved.servers[auth.url] as { accessToken: string; refreshToken: string }
    const c = capture(dir, env)
    expect(await runLogout(args(), c.io), c.text()).toBe(0)
    expect(auth.revoked).toEqual(expect.arrayContaining([{ token: tokens.refreshToken, hint: 'refresh_token' }, { token: tokens.accessToken, hint: 'access_token' }]))
    expect(await readSession({ env })).toBeNull()
    expect(await main(['whoami'], capture(dir, env).io)).toBe(1)
  })

  it('a second logout is harmless', async () => {
    const { env, dir } = await setup()
    const c = capture(dir, env)
    expect(await runLogout(args(), c.io)).toBe(0)
    expect(c.text()).toContain('Not signed in')
  })
})
