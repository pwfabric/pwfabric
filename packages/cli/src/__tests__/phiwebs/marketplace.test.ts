/**
 * Publishing a pack folder to the PhiWebs marketplace, against a mocked
 * fetch: the three steps (upload URL, PUT to storage, build-publish), the
 * local size refusal, a refused or unreachable upload, and how each refusal
 * the API answers reads (its code, the detail it carries, the fix).
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createPack } from '../../commands/lib/scaffold.js'
import { CommandFailure } from '../../commands/lib/failure.js'
import { MARKETPLACE_PATHS, MAX_PACK_BYTES, publishPackFolder } from '../../phiwebs/marketplace.js'
import { tempDir } from '../commands/helpers.js'

/** When set, the packed archive is replaced by this many bytes (to test the size limit without packing 50 MB). */
const archive = vi.hoisted(() => ({ size: 0 }))
vi.mock('../../commands/pack.js', async (load) => {
  const actual = await load<typeof import('../../commands/pack.js')>()
  return {
    ...actual,
    packProject: async (root: string, out?: string) => {
      const packed = await actual.packProject(root, out)
      if (!archive.size) return packed
      await writeFile(packed.file, Buffer.alloc(archive.size))
      return { ...packed, bytes: archive.size }
    },
  }
})

const SERVER = 'https://api.example.test'
const UPLOAD_URL = 'https://storage.example.test/incoming/w-1/abc.pwpack?X-Amz-Signature=sig'
const KEY = 'incoming/w-1/abc.pwpack'

interface Call {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body: unknown
}

type Reply = { status: number; body?: unknown } | Error

/** A fetch that answers by `METHOD url-or-path` and records each call. */
function mockFetch(replies: Record<string, Reply>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const impl = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input)
    const method = init.method ?? 'GET'
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]))
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ url, method, headers, body })
    const reply = replies[`${method} ${url}`] ?? replies[`${method} ${url.startsWith(SERVER) ? url.slice(SERVER.length) : url}`]
    if (!reply) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: url } }), { status: 404 })
    if (reply instanceof Error) throw reply
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch: impl as typeof fetch, calls }
}

const APPROVED: Record<string, Reply> = {
  [`GET ${MARKETPLACE_PATHS.publisher}`]: { status: 200, body: { data: { id: 'pub-1', handle: 'acme', status: 'approved' } } },
}
const ISSUED: Record<string, Reply> = {
  [`POST ${MARKETPLACE_PATHS.requestUploadUrl}`]: {
    status: 201,
    body: { data: { uploadUrl: UPLOAD_URL, key: KEY, method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, expiresIn: 300, maxBytes: MAX_PACK_BYTES } },
  },
}
const STORED: Record<string, Reply> = { [`PUT ${UPLOAD_URL}`]: { status: 200 } }
const PUBLISHED: Record<string, Reply> = {
  [`POST ${MARKETPLACE_PATHS.buildPublish}`]: {
    status: 201,
    body: { data: { artifactId: 'a-1', listingId: 'l-1', packId: '@pwpack/acme/cards', version: '0.1.0', state: 'staged', listingStatus: 'pending', reviewFindings: [] } },
  },
}

async function packFolder(): Promise<string> {
  const dir = join(await tempDir(), 'cards')
  await createPack({ name: 'cards', id: '@pwpack/acme/cards', dir })
  return dir
}

async function refusal(promise: Promise<unknown>): Promise<CommandFailure> {
  const e = await promise.then(
    () => undefined,
    (err: unknown) => err
  )
  expect(e).toBeInstanceOf(CommandFailure)
  return e as CommandFailure
}

describe('publishPackFolder', () => {
  it('asks for an upload URL of the exact size, PUTs the bytes there without the token, then publishes the key', async () => {
    const pack = await packFolder()
    const { fetch, calls } = mockFetch({ ...APPROVED, ...ISSUED, ...STORED, ...PUBLISHED })
    const published = await publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch })

    const bytes = await readFile(join(pack, '.pwf', 'publish', 'cards-0.1.0.pwpack'))
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${SERVER}${MARKETPLACE_PATHS.publisher}`,
      `POST ${SERVER}${MARKETPLACE_PATHS.requestUploadUrl}`,
      `PUT ${UPLOAD_URL}`,
      `POST ${SERVER}${MARKETPLACE_PATHS.buildPublish}`,
    ])
    const [, ask, put, build] = calls as [Call, Call, Call, Call]
    expect(ask.body).toEqual({ size: bytes.length })
    expect(ask.headers['authorization']).toBe('Bearer tok')
    expect(ask.headers['content-type']).toBe('application/json')
    expect(put.headers).toEqual({ 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) })
    expect(Buffer.from(put.body as Uint8Array).equals(bytes)).toBe(true)
    // The server reads the manifest from pwpack.json: only the key and the scope go.
    expect(build.body).toEqual({ key: KEY, scope: 'marketplace' })
    expect(build.headers['authorization']).toBe('Bearer tok')

    expect(published).toMatchObject({ id: '@pwpack/acme/cards', version: '0.1.0', listingId: 'l-1', state: 'staged', listingStatus: 'pending', publisher: 'acme', bytes: bytes.length })
  })

  it('refuses a pack over 50 MB before asking for an upload URL', async () => {
    const pack = await packFolder()
    const { fetch, calls } = mockFetch({ ...APPROVED, ...ISSUED, ...STORED, ...PUBLISHED })
    archive.size = MAX_PACK_BYTES + 1
    try {
      const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
      expect(e.code).toBe('PACK_TOO_LARGE')
      expect(e.message).toContain(`${MAX_PACK_BYTES + 1} bytes`)
      expect(e.lines?.[1]).toContain('at most 50 MB')
    } finally {
      archive.size = 0
    }
    expect(calls.map((c) => c.url)).toEqual([`${SERVER}${MARKETPLACE_PATHS.publisher}`])
  })

  it('a refused PUT (an expired URL) stops before build-publish and says to publish again', async () => {
    const pack = await packFolder()
    const { fetch, calls } = mockFetch({ ...APPROVED, ...ISSUED, [`PUT ${UPLOAD_URL}`]: { status: 403 }, ...PUBLISHED })
    const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
    expect(e.code).toBe('UPLOAD_FAILED')
    expect(e.message).toContain('HTTP 403')
    expect(e.lines?.[1]).toContain('Publish again')
    expect(e.lines?.[1]).toContain('expired')
    expect(calls.some((c) => c.url.endsWith(MARKETPLACE_PATHS.buildPublish))).toBe(false)
  })

  it('an unreachable storage is UPLOAD_UNREACHABLE', async () => {
    const pack = await packFolder()
    const { fetch } = mockFetch({ ...APPROVED, ...ISSUED, [`PUT ${UPLOAD_URL}`]: new TypeError('fetch failed'), ...PUBLISHED })
    const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
    expect(e.code).toBe('UPLOAD_UNREACHABLE')
    expect(e.message).toContain('fetch failed')
  })

  it('an answer without an upload URL is UPLOAD_URL_UNAVAILABLE, and nothing is PUT', async () => {
    const pack = await packFolder()
    const { fetch, calls } = mockFetch({ ...APPROVED, [`POST ${MARKETPLACE_PATHS.requestUploadUrl}`]: { status: 201, body: { data: {} } } })
    const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
    expect(e.code).toBe('UPLOAD_URL_UNAVAILABLE')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('the upload URL route refusing the size reads as the 50 MB limit', async () => {
    const pack = await packFolder()
    const { fetch } = mockFetch({
      ...APPROVED,
      [`POST ${MARKETPLACE_PATHS.requestUploadUrl}`]: { status: 413, body: { error: { code: 'PACK_TOO_LARGE', message: 'The pack is larger than 50 MB.' } } },
    })
    const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
    expect(e.lines).toEqual(['PACK_TOO_LARGE: The pack is larger than 50 MB.', expect.stringContaining('at most 50 MB')])
  })

  const refusals: [code: string, status: number, error: Record<string, unknown>, message: string, fix: string][] = [
    ['PACK_TOO_LARGE', 413, { message: 'The pack is larger than 50 MB.' }, 'The pack is larger than 50 MB.', 'at most 50 MB'],
    ['KEY_NOT_OWNED', 403, { message: 'key is not an upload of this workspace.' }, 'key is not an upload of this workspace.', 'Publish again'],
    ['UPLOAD_NOT_FOUND', 404, { message: 'Nothing was uploaded at that key (or the upload expired).' }, 'Nothing was uploaded', 'fresh URL'],
    ['PWPACK_JSON_REQUIRED', 400, { message: 'The pack has no pwpack.json at its root.' }, 'no pwpack.json', 'pwpack.json at the pack root'],
    [
      'ESBUILD_FAILED',
      422,
      { message: "'lodash' is not a host import", details: { atomId: 'content.note', reason: 'NON_HOST_IMPORT', specifier: 'lodash', file: 'blocks/content/note/component.tsx:2' } },
      "'lodash' is not a host import (reason NON_HOST_IMPORT, in blocks/content/note/component.tsx:2)",
      'host modules',
    ],
    ['TGZ_EXTRACT_FAILED', 400, { message: 'incorrect header check' }, 'incorrect header check', 'could not open the archive'],
    ['PACK_ID_NAMESPACE', 400, { message: 'The pack id must be under @pwpack/acme/.' }, 'under @pwpack/acme/', 'publisher handle'],
    ['PUBLISHER_NOT_APPROVED', 403, { message: 'Publisher is not approved.' }, 'Publisher is not approved.', 'not approved yet'],
    ['VERSION_EXISTS', 409, { message: 'Version 0.1.0 is already published' }, 'Version 0.1.0', 'raise "version"'],
  ]
  for (const [code, status, error, message, fix] of refusals) {
    it(`build-publish ${code} reads with its message and fix`, async () => {
      const pack = await packFolder()
      const { fetch } = mockFetch({ ...APPROVED, ...ISSUED, ...STORED, [`POST ${MARKETPLACE_PATHS.buildPublish}`]: { status, body: { error: { code, ...error } } } })
      const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
      expect(e.code).toBe(code)
      expect(e.message).toContain(message)
      expect(e.lines?.[0]).toBe(`${code}: ${e.message}`)
      expect(e.lines?.[1]).toContain(fix)
    })
  }

  it('an ESBUILD_FAILED message that already names the file does not repeat it', async () => {
    const pack = await packFolder()
    const message = "blocks/content/note/component.tsx:2: 'lodash' is not a host import"
    const { fetch } = mockFetch({
      ...APPROVED,
      ...ISSUED,
      ...STORED,
      [`POST ${MARKETPLACE_PATHS.buildPublish}`]: { status: 422, body: { error: { code: 'ESBUILD_FAILED', message, details: { reason: 'NON_HOST_IMPORT', specifier: 'lodash', file: 'blocks/content/note/component.tsx:2' } } } },
    })
    const e = await refusal(publishPackFolder(pack, { server: SERVER, accessToken: 'tok', fetch }))
    expect(e.message).toBe(`${message} (reason NON_HOST_IMPORT)`)
  })
})
