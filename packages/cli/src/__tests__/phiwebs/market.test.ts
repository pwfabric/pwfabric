/**
 * `pwf add @pwpack/...`, `pwf outdated`, `pwf update` and `pwf create` with a
 * foundation id against fake auth and market services: version choice, the
 * project id, the sha256 check, refresh on expiry, and each refusal the
 * market sends. No network beyond 127.0.0.1.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { hashPack, packContent, packFromRecord, readFolder, writePwpack, type PackFolder } from '@pwfabric/pack'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../../index.js'
import { runAdd as addBody, type AddDeps } from '../../commands/add.js'
import { runOutdated as outdatedBody, runUpdate as updateBody, type PacksDeps } from '../../commands/packs.js'
import { guard } from '../../commands/lib/flags.js'
import { runLogin as loginBody } from '../../commands/login.js'
import type { CommandIO, ParsedArgs } from '../../commands/types.js'
import { createPwfMcpServer } from '../../mcp/index.js'
import { parsePackRef } from '../../phiwebs/market.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from '../commands/helpers.js'
import { startFakeAuth, startFakeMarket, type FakeAuth, type FakeAuthOptions, type FakeMarket, type FakeMarketOptions, type FakeVersion } from './fake-platform.js'

const closers: { close(): Promise<void> }[] = []
afterEach(async () => {
  while (closers.length) await (closers.pop() as { close(): Promise<void> }).close()
})

const CARDS = '@pwpack/acme/cards'
const args = (positionals: string[] = [], flags: Record<string, string | boolean> = {}): ParsedArgs => ({ positionals, flags })
const add = (a: ParsedArgs, io: CommandIO, d?: AddDeps) => guard('add', io, () => addBody(a, io, d))
const outdated = (a: ParsedArgs, io: CommandIO, d?: PacksDeps) => guard('outdated', io, () => outdatedBody(a, io, d))
const update = (a: ParsedArgs, io: CommandIO, d?: PacksDeps) => guard('update', io, () => updateBody(a, io, d))

async function version(id: string, v: string, releasedAt: string, extra: Record<string, unknown> = {}, files: Record<string, string> = {}): Promise<FakeVersion & { hash: string }> {
  const listed = (extra['engines'] as { pwfabric?: string } | undefined)?.pwfabric
  const pack = packFromRecord({
    'pwpack.json': JSON.stringify({ id, version: v, runtime:'5',formatVersion:'1.3', ...extra }),
    'atoms/blocks/content/card/component.tsx': 'export default 1\n',
    ...files,
  })
  return { version: v, releasedAt, ...(listed ? { engines: listed } : {}), bytes: await writePwpack(pack), hash: hashPack(packContent(pack)) }
}

/** Cards 1.0.0 .. 1.2.0 are inside the licence window (until 2026-06-30), 2.0.0 is not. */
async function cardsVersions() {
  return [
    await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z'),
    await version(CARDS, '1.1.0', '2026-03-01T00:00:00.000Z'),
    await version(CARDS, '1.2.0', '2026-06-01T00:00:00.000Z'),
    await version(CARDS, '2.0.0', '2026-09-01T00:00:00.000Z'),
  ]
}

interface World {
  auth: FakeAuth
  market: FakeMarket
  env: Record<string, string>
  /** Where the app is. */
  app: string
  cwd: string
}

async function world(opts: { auth?: FakeAuthOptions; market?: Partial<FakeMarketOptions>; login?: boolean; packs?: FakeMarketOptions['packs'] } = {}): Promise<World> {
  const auth = await startFakeAuth(opts.auth)
  closers.push(auth)
  const market = await startFakeMarket({
    auth,
    packs: opts.packs ?? { [CARDS]: await cardsVersions() },
    grants: { [CARDS]: '2026-06-30T00:00:00.000Z' },
    ...opts.market,
  })
  closers.push(market)
  const home = await tempDir()
  const env = { APPDATA: home, XDG_CONFIG_HOME: home, PWF_AUTH_URL: auth.url, PWF_API_URL: market.url }
  const cwd = await tempDir()
  if (opts.login !== false) {
    const c = capture(cwd, env)
    const code = await guard('login', c.io, () =>
      loginBody(args(), c.io, {
        openBrowser: async (url) => {
          await fetch(url)
        },
      })
    )
    expect(code, c.text()).toBe(0)
  }
  expect(await main(['create', 'app', '--foundation', FIXTURE_FOUNDATION], capture(cwd, env).io)).toBe(0)
  return { auth, market, env, cwd, app: join(cwd, 'app') }
}

const identityOf = async (w: World): Promise<{ projectId: string; packs: { id: string; version: string; hash: string }[] }> =>
  JSON.parse(await readFile(join(w.app, 'pwpack.json'), 'utf8'))

describe('pack references', () => {
  it('reads @pwpack/<name> and @pwpack/<handle>/<name> with an optional version', () => {
    expect(parsePackRef('@pwpack/foundation')).toEqual({ id: '@pwpack/foundation' })
    expect(parsePackRef('@pwpack/acme/cards@1.2.0')).toEqual({ id: '@pwpack/acme/cards', version: '1.2.0' })
    expect(parsePackRef('@pwpack/acme/cards@1.2.0-rc.1')).toEqual({ id: '@pwpack/acme/cards', version: '1.2.0-rc.1' })
    expect(parsePackRef('@pwpack/acme/cards@1.2.0-rc.1+b.7')).toEqual({ id: '@pwpack/acme/cards', version: '1.2.0-rc.1+b.7' })
    expect(parsePackRef('@pwpack/acme/cards@1.2')).toBeNull()
    expect(parsePackRef('@pwpack/a/b/c')).toBeNull()
    expect(parsePackRef('./cards.pwpack')).toBeNull()
    expect(parsePackRef('@pwpack/Acme')).toBeNull()
  })
})

describe('pwf add <pack id>', () => {
  it('installs the newest licensed version, sends the project id, checks the sha256, and pins as a local file is', async () => {
    const w = await world()
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io), c.text()).toBe(0)
    expect(c.text()).toContain(`Added ${CARDS}@1.2.0`)
    expect(c.text()).not.toContain('very-secret')
    const doc = await identityOf(w)
    expect(doc.projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(doc.packs.find((p) => p.id === CARDS)?.version).toBe('1.2.0')
    expect(w.market.downloads).toHaveLength(1)
    expect(w.market.downloads[0]).toMatchObject({ packId: CARDS, version: '1.2.0', projectId: doc.projectId })
    expect(await main(['validate'], capture(w.app, w.env).io)).toBe(0)

    // The project id is stable: a second add sends the same one.
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    expect(w.market.downloads[1]?.projectId).toBe(doc.projectId)
    expect((await identityOf(w)).projectId).toBe(doc.projectId)
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.0.0')
  })

  it('refuses a version outside the licence window with its reason and fix, and installs nothing', async () => {
    const w = await world()
    const c = capture(w.app, w.env)
    expect(await add(args([`${CARDS}@2.0.0`]), c.io)).toBe(1)
    expect(c.text()).toContain('VERSION_OUTSIDE_WINDOW')
    expect(c.text()).toContain('fix:')
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)).toBeUndefined()
  })

  it('says NOT_ENTITLED when the organisation has no licence for the pack', async () => {
    const w = await world({ market: { grants: {} } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('NOT_ENTITLED')
    expect(c.text()).toContain('no licence')
  })

  it('says PACK_SCOPED_TO_APP when the pack is licensed for another project only', async () => {
    const w = await world({ market: { scopedToApp: true } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('PACK_SCOPED_TO_APP')
    expect(c.text()).toContain('licensed for another project')
    expect(c.text()).toContain('Buy the pack')
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)).toBeUndefined()
  })

  it('says DOWNLOADS_SUSPENDED when the organisation is suspended', async () => {
    const w = await world({ market: { suspended: true } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('DOWNLOADS_SUSPENDED')
    expect(c.text()).toContain('suspended')
  })

  it('asks for pwf login when not signed in, and names an unknown pack or version', async () => {
    const out = await world({ login: false })
    const c = capture(out.app, out.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('NOT_SIGNED_IN')
    expect(c.text()).toContain('pwf login')

    const w = await world()
    const unknown = capture(w.app, w.env)
    expect(await add(args(['@pwpack/acme/nothing']), unknown.io)).toBe(1)
    expect(unknown.text()).toContain('NOT_FOUND')
    const version = capture(w.app, w.env)
    expect(await add(args([`${CARDS}@9.9.9`]), version.io)).toBe(1)
    expect(version.text()).toContain('no version 9.9.9')
  })

  it('refuses bytes that do not match the sha256, and installs nothing', async () => {
    const w = await world({ market: { tamper: true } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('PACK_HASH_MISMATCH')
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)).toBeUndefined()
  })

  it('refreshes an access token that has expired, and one the market rejects once', async () => {
    const w = await world({ auth: { expiresIn: 300 } })
    const later = () => Date.now() + 10 * 60_000
    expect(await add(args([CARDS]), capture(w.app, w.env).io, { now: later })).toBe(0)
    expect(w.auth.tokenRequests.filter((r) => r['grant_type'] === 'refresh_token')).toHaveLength(1)

    w.market.reject401Once = true
    expect(await add(args([`${CARDS}@1.1.0`]), capture(w.app, w.env).io)).toBe(0)
    expect(w.auth.tokenRequests.filter((r) => r['grant_type'] === 'refresh_token')).toHaveLength(2)
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.1.0')
  })

  it('a refresh the server refuses ends the session', async () => {
    const w = await world({ auth: { expiresIn: 300 } })
    w.auth.refuseRefresh = true
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io, { now: () => Date.now() + 10 * 60_000 })).toBe(1)
    expect(c.text()).toContain('pwf login')
  })

  it('pwf_add_pack takes the id too', async () => {
    const w = await world()
    const server = createPwfMcpServer({ version: '0.0.0-test', phiwebs: { env: w.env } })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(clientSide)
    closers.push(client)
    const r = (await client.callTool({ name: 'pwf_add_pack', arguments: { projectDir: w.app, pack: CARDS } })) as { isError?: boolean; content: { text: string }[] }
    expect(r.isError, r.content.map((x) => x.text).join('\n')).toBeFalsy()
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.2.0')
  })
})

describe('pwf outdated', () => {
  it('shows pinned, newest and newest licensed for each pinned market pack', async () => {
    const w = await world()
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const c = capture(w.app, w.env)
    expect(await outdated(args(), c.io), c.text()).toBe(0)
    expect(c.text()).toMatch(/pinned\s+1\.0\.0/)
    expect(c.text()).toMatch(/newest\s+2\.0\.0/)
    expect(c.text()).toMatch(/newest licensed\s+1\.2\.0\s+<- update available/)
    expect(c.text()).toContain('2.0.0 is outside your licence window')

    const j = capture(w.app, w.env)
    expect(await outdated(args([], { json: true }), j.io)).toBe(0)
    expect(JSON.parse(j.out.join('\n')).packs).toContainEqual({ id: CARDS, pinned: '1.0.0', newest: '2.0.0', newestLicensed: '1.2.0', behind: true })
  })

  it('notes a pinned pack the market does not know (here, the app\'s own foundation)', async () => {
    const w = await world()
    const c = capture(w.app, w.env)
    expect(await outdated(args(), c.io), c.text()).toBe(0)
    expect(c.text()).toContain('@pwpack/fixture/foundation')
    expect(c.text()).toContain('not on the PhiWebs market')
  })
})

describe('pwf update', () => {
  it('moves a pin to the newest licensed version, with the upgrade checks', async () => {
    const w = await world()
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const before = (await identityOf(w)).packs.find((p) => p.id === CARDS)

    const check = capture(w.app, w.env)
    expect(await update(args([], { check: true }), check.io), check.text()).toBe(0)
    expect(check.text()).toContain('would re-pin to 1.2.0')
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)).toEqual(before)

    const c = capture(w.app, w.env)
    expect(await update(args([CARDS]), c.io), c.text()).toBe(0)
    expect(c.text()).toContain('re-pinned to 1.2.0')
    const after = (await identityOf(w)).packs.find((p) => p.id === CARDS)
    expect(after?.version).toBe('1.2.0')
    expect(after?.hash).not.toBe(before?.hash)
    expect(w.market.downloads.every((d) => d.version !== '2.0.0')).toBe(true)

    const again = capture(w.app, w.env)
    expect(await update(args(), again.io), again.text()).toBe(0)
    expect(again.text()).toContain('newest version your licence covers')
  })

  it('walks down the licensed versions to the newest one this engine can run', async () => {
    const excl = { engines: { pwfabric: '>=99 <100' } }
    const packs = {
      [CARDS]: [
        await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z'),
        await version(CARDS, '1.0.5', '2026-02-01T00:00:00.000Z'),
        await version(CARDS, '1.1.0', '2026-03-01T00:00:00.000Z', excl),
        await version(CARDS, '1.2.0', '2026-04-01T00:00:00.000Z', excl),
      ],
    }
    const w = await world({ packs })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const c = capture(w.app, w.env)
    expect(await update(args(), c.io), c.text()).toBe(0)
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.0.5')
    expect(w.market.downloads.map((d) => d.version)).toEqual(['1.0.0', '1.0.5'])
  })

  it('judges a listed runtime before engines: a version for another runtime is skipped, even when engines admits all', async () => {
    const packs = {
      [CARDS]: [
        await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z'),
        await version(CARDS, '1.0.5', '2026-02-01T00:00:00.000Z'),
        { ...(await version(CARDS, '1.1.0', '2026-03-01T00:00:00.000Z')), engines: '*', runtime: '99' },
      ],
    }
    const w = await world({ packs })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const c = capture(w.app, w.env)
    expect(await update(args(), c.io), c.text()).toBe(0)
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.0.5')
  })

  it('leaves the pin and says why when no newer licensed version runs on this engine', async () => {
    const excl = { engines: { pwfabric: '>=99 <100' } }
    const packs = { [CARDS]: [await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z'), await version(CARDS, '1.1.0', '2026-03-01T00:00:00.000Z', excl)] }
    const w = await world({ packs })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const c = capture(w.app, w.env)
    expect(await update(args(), c.io), c.text()).toBe(0)
    expect(c.text()).toContain('runs on this engine')
    expect(c.text()).toContain('the pin stays')
    expect((await identityOf(w)).packs.find((p) => p.id === CARDS)?.version).toBe('1.0.0')
    expect(w.market.downloads).toHaveLength(1)
  })

  it('refuses an archive that is not the pack and version asked for, and changes no pin', async () => {
    const OTHER = '@pwpack/acme/other'
    const packs = {
      [CARDS]: [await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z'), await version(OTHER, '1.1.0', '2026-03-01T00:00:00.000Z')],
      [OTHER]: [await version(OTHER, '1.0.0', '2026-01-01T00:00:00.000Z')],
    }
    const w = await world({ packs, market: { grants: { [CARDS]: '2026-06-30T00:00:00.000Z', [OTHER]: '2026-06-30T00:00:00.000Z' } } })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    expect(await add(args([OTHER]), capture(w.app, w.env).io)).toBe(0)
    const before = await identityOf(w)
    const c = capture(w.app, w.env)
    expect(await update(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('PACK_IDENTITY_MISMATCH')
    expect((await identityOf(w)).packs).toEqual(before.packs)
    const a = capture(w.app, w.env)
    expect(await add(args([`${CARDS}@1.1.0`]), a.io)).toBe(1)
    expect(a.text()).toContain('PACK_IDENTITY_MISMATCH')
    expect((await identityOf(w)).packs).toEqual(before.packs)
  })

  it('moves only the pack that was asked for, even when others are behind', async () => {
    const OTHER = '@pwpack/acme/other'
    const packs = {
      [CARDS]: await cardsVersions(),
      [OTHER]: [await version(OTHER, '1.0.0', '2026-01-01T00:00:00.000Z'), await version(OTHER, '1.1.0', '2026-03-01T00:00:00.000Z')],
    }
    const w = await world({ packs, market: { grants: { [CARDS]: '2026-06-30T00:00:00.000Z', [OTHER]: '2026-06-30T00:00:00.000Z' } } })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    expect(await add(args([`${OTHER}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    expect(await update(args([CARDS]), capture(w.app, w.env).io)).toBe(0)
    const packsNow = (await identityOf(w)).packs
    expect(packsNow.find((p) => p.id === CARDS)?.version).toBe('1.2.0')
    expect(packsNow.find((p) => p.id === OTHER)?.version).toBe('1.0.0')
  })

  it('reports a block the newer build removed', async () => {
    const manifest = (id: string) => JSON.stringify({ id, definition: { props: [{ name: 'title' }] } })
    const packs = {
      [CARDS]: [
        await version(CARDS, '1.0.0', '2026-01-01T00:00:00.000Z', {}, { 'atoms/blocks/content/card/manifest.json': manifest('content.card'), 'atoms/blocks/content/old/manifest.json': manifest('content.old'), 'atoms/blocks/content/old/component.tsx': 'export default 1\n' }),
        await version(CARDS, '1.1.0', '2026-03-01T00:00:00.000Z', {}, { 'atoms/blocks/content/card/manifest.json': manifest('content.card') }),
      ],
    }
    const w = await world({ packs })
    expect(await add(args([`${CARDS}@1.0.0`]), capture(w.app, w.env).io)).toBe(0)
    const c = capture(w.app, w.env)
    expect(await update(args([], { check: true }), c.io), c.text()).toBe(0)
    expect(c.text()).toContain('block removed: content.old')
  })

  it('needs a pinned pack id to name', async () => {
    const w = await world()
    const c = capture(w.app, w.env)
    expect(await update(args(['@pwpack/acme/other']), c.io)).toBe(1)
    expect(c.text()).toContain('pins no')
  })
})

describe('pwf create --foundation <pack id>', () => {
  async function foundationVersion(): Promise<FakeVersion & { hash: string }> {
    const base = await readFolder(FIXTURE_FOUNDATION)
    const files = new Map(base.files)
    const identity = JSON.parse(new TextDecoder().decode(files.get('pwpack.json') as Uint8Array))
    files.set('pwpack.json', new TextEncoder().encode(JSON.stringify({ ...identity, id: '@pwpack/foundation', version: '3.7.2' })))
    const pack = packContent({ ...base, files } as PackFolder)
    return { version: '3.7.2', releasedAt: '2026-01-01T00:00:00.000Z', bytes: await writePwpack(pack), hash: hashPack(pack) }
  }

  it('downloads the foundation with the new app\'s project id and pins it', async () => {
    const v = await foundationVersion()
    const auth = await startFakeAuth()
    closers.push(auth)
    const market = await startFakeMarket({ auth, packs: { '@pwpack/foundation': [v] }, grants: { '@pwpack/foundation': '2027-01-01T00:00:00.000Z' } })
    closers.push(market)
    const home = await tempDir()
    const env = { APPDATA: home, XDG_CONFIG_HOME: home, PWF_AUTH_URL: auth.url, PWF_API_URL: market.url }
    const cwd = await tempDir()
    const l = capture(cwd, env)
    expect(await guard('login', l.io, () => loginBody(args(), l.io, { openBrowser: async (url) => void (await fetch(url)) })), l.text()).toBe(0)

    const c = capture(cwd, env)
    expect(await main(['create', 'demo', '--foundation', '@pwpack/foundation'], c.io), c.text()).toBe(0)
    const doc = JSON.parse(await readFile(join(cwd, 'demo', 'pwpack.json'), 'utf8')) as { projectId: string; packs: unknown[] }
    expect(doc.packs).toEqual([{ id: '@pwpack/foundation', version: '3.7.2', hash: v.hash }])
    expect(market.downloads[0]?.projectId).toBe(doc.projectId)
    expect(c.text()).not.toContain('very-secret')
    expect(await main(['validate'], capture(join(cwd, 'demo')).io)).toBe(0)
  })

  it('asks for pwf login without a session', async () => {
    const home = await tempDir()
    const cwd = await tempDir()
    const c = capture(cwd, { APPDATA: home, XDG_CONFIG_HOME: home })
    expect(await main(['create', 'demo', '--foundation', '@pwpack/foundation'], c.io)).not.toBe(0)
    expect(c.text()).toContain('NOT_SIGNED_IN')
    expect(c.text()).toContain('pwf login')
  })
})

describe('what the market sends is data', () => {
  it('refuses a version that is not strict semver (it would name a file)', async () => {
    const evil = { version: '../../../evil', releasedAt: '2026-01-01T00:00:00.000Z', bytes: new Uint8Array([1, 2, 3]) }
    const w = await world({ packs: { [CARDS]: [evil] } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    expect(c.text()).toContain('MARKET_UNEXPECTED')
  })

  it('shows no control character of a market message', async () => {
    const w = await world({ market: { grants: {}, notEntitledMessage: 'bad \u001b]0;pwned\u0007 \u009b2J end' } })
    const c = capture(w.app, w.env)
    expect(await add(args([CARDS]), c.io)).toBe(1)
    // eslint-disable-next-line no-control-regex
    expect(c.text()).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    expect(c.text()).toContain('bad')
  })

  it('does not send the session to another API origin, nor refresh it for one', async () => {
    const w = await world({ auth: { expiresIn: 300 } })
    const other = await startFakeMarket({ auth: w.auth, packs: { [CARDS]: await cardsVersions() }, grants: { [CARDS]: '2026-06-30T00:00:00.000Z' } })
    closers.push(other)
    const env = { ...w.env, PWF_API_URL: other.url }
    const c = capture(w.app, env)
    const refreshesBefore = w.auth.tokenRequests.length
    expect(await add(args([CARDS]), c.io, { now: () => Date.now() + 10 * 60_000 })).toBe(1)
    expect(c.text()).toContain('API_MISMATCH')
    expect(c.text()).toContain('pwf login --api-url')
    expect(other.downloads).toHaveLength(0)
    expect(w.auth.tokenRequests.length).toBe(refreshesBefore)
    const flag = capture(w.app, w.env)
    expect(await add(args([CARDS], { 'api-url': other.url }), flag.io)).toBe(1)
    expect(flag.text()).toContain('API_MISMATCH')
  })
})
