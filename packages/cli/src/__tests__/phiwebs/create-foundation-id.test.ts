/**
 * `pwf create <name> --foundation @pwpack/<…>` and `pwf_create_app` with a
 * foundation pack id: signed in against a fake API on 127.0.0.1, the pack
 * sources route and the download answered by a mocked fetch. The foundation
 * is downloaded from the workspace, checked against its sha256 and pinned as
 * a local one is; without a session the id is refused with `pwf login` as the
 * fix. No network beyond 127.0.0.1.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { hashPack, packContent, readFolder, sha256Hex, writePwpack } from '@pwfabric/pack'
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
