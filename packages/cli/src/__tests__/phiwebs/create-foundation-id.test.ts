/**
 * `pwf create <name> --foundation @pwpack/<…>` and `pwf_create_app` with a
 * foundation pack id: signed in against a fake API on 127.0.0.1, the pack
 * sources route and the download answered by a mocked fetch. The foundation
 * is downloaded from the workspace, checked against its sha256 and pinned as
 * a local one is; without a session the id is refused with `pwf login` as the
 * fix. No network beyond 127.0.0.1.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { hashPack, packContent, readFolder, sha256Hex, writePwpack, type PackFolder } from '@pwfabric/pack'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../../index.js'
import { runCreate as createBody, type CreateDeps } from '../../commands/create.js'
import { guard } from '../../commands/lib/flags.js'
import { runLogin as loginBody, type AccountDeps } from '../../commands/login.js'
import type { CommandIO, ParsedArgs } from '../../commands/types.js'
import { createPwfMcpServer } from '../../mcp/index.js'
import type { Fetch } from '../../phiwebs/oauth.js'
import { PACK_SOURCES_PATH } from '../../phiwebs/pack-sources.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from '../commands/helpers.js'
import { startFakeServer, type FakeServer } from './fake-server.js'

const closers: { close(): Promise<void> }[] = []
afterEach(async () => {
  while (closers.length) await (closers.pop() as { close(): Promise<void> }).close()
})

/** The fixture foundation's own id and version. */
const ID = '@pwpack/fixture/foundation'
const VERSION = '1.2.0'
const DOWNLOAD = 'https://storage.example.com/atoms/foundation-1.2.0.pwpack?X-Amz-Signature=very-secret'

const browser: AccountDeps['openBrowser'] = async (url) => {
  await fetch(url)
}
const args = (positionals: string[], flags: Record<string, string | boolean> = {}): ParsedArgs => ({ positionals, flags })
const create = (a: ParsedArgs, io: CommandIO, d?: CreateDeps) => guard('create', io, () => createBody(a, io, {}, d))

async function foundationArchive(): Promise<{ bytes: Uint8Array; hash: string }> {
  const pack = packContent(await readFolder(FIXTURE_FOUNDATION))
  return { bytes: await writePwpack(pack), hash: hashPack(pack) }
}

function mockedFetch(api: FakeServer, bytes: Uint8Array): Fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === `${api.url}${PACK_SOURCES_PATH}`) {
      return Response.json({ data: { packs: [{ id: ID, version: VERSION, sha256: sha256Hex(bytes), downloadUrl: DOWNLOAD }], skipped: [] } })
    }
    if (url === DOWNLOAD) return new Response(bytes, { headers: { 'content-type': 'application/gzip' } })
    return fetch(input, init)
  }) as Fetch
}

async function signedIn(): Promise<{ api: FakeServer; env: Record<string, string> }> {
  const api = await startFakeServer()
  closers.push(api)
  const home = await tempDir()
  const env = { APPDATA: home, XDG_CONFIG_HOME: home, PWF_PHIWEBS_URL: api.url }
  const c = capture(join(home, 'pwfabric'), env)
  expect(await guard('login', c.io, () => loginBody(args([]), c.io, { openBrowser: browser })), c.text()).toBe(0)
  return { api, env }
}

describe('pwf create --foundation <PhiWebs pack id>', () => {
  it('downloads the foundation from the workspace and pins it as a local one is', async () => {
    const { api, env } = await signedIn()
    const archive = await foundationArchive()
    const cwd = await tempDir()
    const c = capture(cwd, env)
    expect(await create(args(['demo'], { foundation: `${ID}@${VERSION}` }), c.io, { fetch: mockedFetch(api, archive.bytes) }), c.text()).toBe(0)
    expect(c.text()).toContain(`foundation ${ID}@${VERSION} (${archive.hash})`)
    expect(c.text()).not.toContain('very-secret')

    const root = join(cwd, 'demo')
    const doc = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8'))
    expect(doc.packs).toEqual([{ id: ID, version: VERSION, hash: archive.hash }])
    expect(doc.requires).toEqual([{ id: ID, range: '^1.0.0' }])
    expect(await main(['validate'], capture(root).io)).toBe(0)
  })

  it('asks for pwf login without a session', async () => {
    const home = await tempDir()
    const cwd = await tempDir()
    const c = capture(cwd, { APPDATA: home, XDG_CONFIG_HOME: home })
    expect(await create(args(['demo'], { foundation: '@pwpack/foundation' }), c.io)).not.toBe(0)
    expect(c.text()).toContain('NOT_SIGNED_IN')
    expect(c.text()).toContain('pwf login')
  })

  it('pwf_create_app takes the id too', async () => {
    const { api, env } = await signedIn()
    const archive = await foundationArchive()
    const server = createPwfMcpServer({ version: '0.0.0-test', phiwebs: { env, fetch: mockedFetch(api, archive.bytes) } })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(clientSide)
    closers.push(client)
    const projectDir = join(await tempDir(), 'demo')
    const r = (await client.callTool({ name: 'pwf_create_app', arguments: { projectDir, foundation: ID } })) as {
      isError?: boolean
      content: { text: string }[]
      structuredContent?: Record<string, unknown>
    }
    expect(r.isError, r.content.map((x) => x.text).join('\n')).toBeFalsy()
    expect(r.structuredContent?.['foundation']).toMatchObject({ id: ID, version: VERSION, hash: archive.hash })
  })
})

/** The fixture foundation under another id and version, as PhiWebs serves `@pwpack/foundation`. */
async function renamedFoundation(id: string, version: string): Promise<{ bytes: Uint8Array; hash: string }> {
  const base = await readFolder(FIXTURE_FOUNDATION)
  const files = new Map(base.files)
  const identity = JSON.parse(new TextDecoder().decode(files.get('pwpack.json') as Uint8Array))
  files.set('pwpack.json', new TextEncoder().encode(JSON.stringify({ ...identity, id, version })))
  const pack = packContent({ ...base, files } as PackFolder)
  return { bytes: await writePwpack(pack), hash: hashPack(pack) }
}

/** The pack sources route answering `answer`; the presigned download, `bytes`; the API's own file route, 403 NOT_ENTITLED. */
function sourcesFetch(api: FakeServer, answer: { packs?: unknown[]; skipped?: unknown[] }, bytes = new Uint8Array()): Fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === `${api.url}${PACK_SOURCES_PATH}`) return Response.json({ data: { packs: answer.packs ?? [], skipped: answer.skipped ?? [] } })
    if (url === DOWNLOAD) return new Response(bytes, { headers: { 'content-type': 'application/gzip' } })
    if (url.startsWith(`${api.url}${PACK_SOURCES_PATH}/file`)) {
      return Response.json({ error: { code: 'NOT_ENTITLED', message: 'This pack needs an active PhiWebs subscription or a commercial licence.' } }, { status: 403 })
    }
    return fetch(input, init)
  }) as Fetch
}

describe('pwf create without --foundation, signed in', () => {
  const FOUNDATION = '@pwpack/foundation'

  it('downloads @pwpack/foundation from the workspace', async () => {
    const { api, env } = await signedIn()
    const archive = await renamedFoundation(FOUNDATION, '3.8.0')
    const cwd = await tempDir()
    const c = capture(cwd, env)
    const answer = { packs: [{ id: FOUNDATION, version: '3.8.0', sha256: sha256Hex(archive.bytes), downloadUrl: DOWNLOAD }] }
    expect(await create(args(['demo']), c.io, { fetch: sourcesFetch(api, answer, archive.bytes) }), c.text()).toBe(0)
    expect(c.text()).toContain(`foundation ${FOUNDATION}@3.8.0 (${archive.hash})`)
    expect(c.text()).toContain('taken from your PhiWebs workspace')
    expect(c.text()).not.toContain('very-secret')
    const doc = JSON.parse(await readFile(join(cwd, 'demo', 'pwpack.json'), 'utf8'))
    expect(doc.packs).toEqual([{ id: FOUNDATION, version: '3.8.0', hash: archive.hash }])
  })

  it('a workspace without a subscription or licence: PACK_NOT_ENTITLED, says who it is for, and names the packs folder', async () => {
    const { api, env } = await signedIn()
    const cwd = await tempDir()
    const c = capture(cwd, env)
    const answer = { skipped: [{ id: FOUNDATION, version: '3.8.0', reason: 'not_entitled' }] }
    expect(await create(args(['demo']), c.io, { fetch: sourcesFetch(api, answer) })).toBe(1)
    const text = c.err.join('\n')
    expect(text).toContain(`PACK_NOT_ENTITLED: ${FOUNDATION}@3.8.0 cannot be used locally: it is available only to PhiWebs subscribers and commercial licensees`)
    expect(text).toContain('https://pwfabric.com/licence')
    expect(text).toContain(join(env['APPDATA'] as string, 'pwfabric', 'packs'))
    expect(c.text()).not.toContain('Created')
  })

  it('the file route refusing with 403 NOT_ENTITLED is PACK_NOT_ENTITLED, also for a named id', async () => {
    const { api, env } = await signedIn()
    const cwd = await tempDir()
    const c = capture(cwd, env)
    const answer = { packs: [{ id: FOUNDATION, version: '3.8.0', sha256: 'a'.repeat(64), downloadUrl: `${api.url}${PACK_SOURCES_PATH}/file?id=foundation` }] }
    expect(await create(args(['demo'], { foundation: FOUNDATION }), c.io, { fetch: sourcesFetch(api, answer) })).toBe(1)
    expect(c.err.join('\n')).toContain(`PACK_NOT_ENTITLED: ${FOUNDATION}@3.8.0 cannot be used locally: it is available only to PhiWebs subscribers and commercial licensees`)
  })

  it('takes the packs folder when the workspace does not give the foundation', async () => {
    const { api, env } = await signedIn()
    const dropDir = join(env['APPDATA'] as string, 'pwfabric', 'packs')
    await mkdir(dropDir, { recursive: true })
    const dropped = await renamedFoundation(FOUNDATION, '3.7.0')
    await writeFile(join(dropDir, 'foundation.pwpack'), dropped.bytes)
    const cwd = await tempDir()
    const c = capture(cwd, env)
    const answer = { skipped: [{ id: FOUNDATION, version: '3.8.0', reason: 'not_entitled' }] }
    expect(await create(args(['demo']), c.io, { fetch: sourcesFetch(api, answer) }), c.text()).toBe(0)
    expect(c.text()).toContain(`foundation ${FOUNDATION}@3.7.0 (${dropped.hash})`)
    expect(c.text()).toContain(`taken from ${join(dropDir, 'foundation.pwpack')}`)
    expect(c.err.join('\n')).toContain('PACK_NOT_ENTITLED')
  })
})
