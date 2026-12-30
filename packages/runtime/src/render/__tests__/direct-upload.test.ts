/**
 * A source with `upload` sends a file straight to storage (data-protocol §4.5),
 * against two real HTTP servers: the app's API and a store on another origin.
 *
 * @vitest-environment node
 * @module @pwfabric/runtime/render/__tests__/direct-upload
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataService } from '../../data/manager.js'
import { createSourceWriter } from '../source-writer.js'
import type { SurfaceDataSourceDefinition } from '../data-binding-types.js'

interface Seen { readonly method: string; readonly url: string; readonly headers: IncomingHttpHeaders; readonly body: string }
type Answer = (seen: Seen) => { status: number; body?: unknown }

const servers: Server[] = []
async function serve(log: Seen[], answer: Answer): Promise<string> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') }
      log.push(seen)
      const { status, body } = answer(seen)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    })
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

let api: Seen[]
let store: Seen[]
let storeStatus: number
let storeOrigin: string
let grant: (file: { name: string }) => { status: number; body?: unknown }
let apiOrigin: string

beforeEach(async () => {
  api = []
  store = []
  storeStatus = 201
  storeOrigin = await serve(store, () => ({ status: storeStatus }))
  grant = (file) => ({ status: 200, body: { url: `${storeOrigin}/bucket/${file.name}?sig=abc`, value: `files/${file.name}`, headers: { 'x-ms-blob-type': 'BlockBlob' } } })
  apiOrigin = await serve(api, (seen) => (seen.url === '/releases/uploads' ? grant(JSON.parse(seen.body)) : { status: 200, body: { id: 'r1' } }))
})
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))))
})

function writer(extra: Record<string, unknown> = {}) {
  const source = {
    id: 'releases',
    kind: 'rest',
    endpoint: `${apiOrigin}/releases`,
    headers: { authorization: 'Bearer visitor' },
    upload: { path: 'uploads', origins: [storeOrigin] },
    ...extra,
  } as unknown as SurfaceDataSourceDefinition
  const dataService = new DataService()
  dataService.registerSource(source as never)
  return createSourceWriter({ dataSources: [source], entityFacade: null, dataService })
}
const file = (name: string, text: string) => new File([text], name, { type: 'application/zip' })

describe('a write to a source that declares upload', () => {
  it('asks for an address, puts the bytes there, then writes the record with what was stored', async () => {
    const res = await writer()('releases', { op: 'create', values: { version: '1.0.0', pack: file('a.zip', 'hello') } })
    expect(res).toMatchObject({ success: true, id: 'r1' })
    expect(api.map((r) => [r.method, r.url, JSON.parse(r.body)])).toEqual([
      ['POST', '/releases/uploads', { name: 'a.zip', size: 5, type: 'application/zip' }],
      ['POST', '/releases', { version: '1.0.0', pack: 'files/a.zip' }],
    ])
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({ method: 'PUT', url: '/bucket/a.zip?sig=abc', body: 'hello' })
    expect(store[0]?.headers).toMatchObject({ 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/zip' })
  })

  it('never sends the visitor\'s token to storage', async () => {
    await writer()('releases', { op: 'create', values: { pack: file('a.zip', 'x') } })
    expect(api[0]?.headers.authorization).toBe('Bearer visitor')
    expect(store[0]?.headers.authorization).toBeUndefined()
    expect(store[0]?.headers.cookie).toBeUndefined()
  })

  it('stopped before or while a file is sent, writes no record', async () => {
    const stop = new AbortController()
    grant = (f) => {
      stop.abort()
      return { status: 200, body: { url: `${storeOrigin}/bucket/${f.name}`, value: f.name } }
    }
    const res = await writer()('releases', { op: 'create', values: { pack: file('a.zip', 'hello') }, signal: stop.signal })
    expect(res).toMatchObject({ success: false, error: { message: expect.stringContaining('UPLOAD_CANCELLED') } })
    expect(api.map((r) => r.url)).toEqual(['/releases/uploads'])
  })

  it('writes a list for a list of files, and leaves an empty file control out', async () => {
    await writer()('releases', { op: 'create', values: { files: [file('a', '1'), file('b', '2')], cover: new File([], '') } })
    expect(JSON.parse(api.at(-1)?.body ?? '')).toEqual({ files: ['files/a', 'files/b'] })
    expect(store.map((r) => r.body)).toEqual(['1', '2'])
  })

  it('reads an answer wrapped in data', async () => {
    const plain = grant
    grant = (f) => ({ status: 200, body: { data: plain(f).body } })
    expect((await writer()('releases', { op: 'create', values: { pack: file('a', '1') } })).success).toBe(true)
  })

  it('a write with no file asks for nothing', async () => {
    await writer()('releases', { op: 'create', values: { version: '1' } })
    expect(api.map((r) => r.url)).toEqual(['/releases'])
  })

  it('without upload the write stays multipart', async () => {
    await writer({ upload: undefined })('releases', { op: 'create', values: { pack: file('a', '1') } })
    expect(api.map((r) => r.url)).toEqual(['/releases'])
    expect(api[0]?.headers['content-type']).toMatch(/^multipart\/form-data/)
  })

  it('the record is not written when the API refuses, storage refuses, or the address is not a declared origin', async () => {
    const write = () => writer()('releases', { op: 'create', values: { pack: file('a', '1') } })
    const plain = grant

    grant = () => ({ status: 403, body: { error: { code: 'FORBIDDEN', message: 'no' } } })
    expect(await write()).toMatchObject({ success: false, error: { type: 'unauthorized' } })

    grant = plain
    storeStatus = 403
    expect(await write()).toMatchObject({ success: false, error: { type: 'connector', details: { fields: ['pack'] } } })

    store.length = 0
    for (const url of ['https://evil.example/x', `${storeOrigin}.evil.example/x`, 'javascript:alert(1)', undefined]) {
      grant = () => ({ status: 200, body: { url, value: 'v' } })
      expect(await write()).toMatchObject({ success: false, error: { details: { fields: ['pack'] } } })
    }
    grant = (f) => ({ status: 200, body: { url: `${storeOrigin}/${f.name}` } })
    expect(await write()).toMatchObject({ success: false })
    expect(store).toEqual([])

    expect(api.every((r) => r.url === '/releases/uploads')).toBe(true)
  })

  it('a wildcard origin takes a subdomain, not a lookalike, and a failed connection names the field', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch')
    const asked: string[] = []
    fetched.mockImplementation(async (url, init) => {
      asked.push(String(url))
      if (init?.method === 'PUT') throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify({ url: next, value: 'v' }), { status: 200 })
    })
    let next = 'https://eu.files.example.com/a'
    const w = writer({ upload: { path: 'uploads', origins: ['https://*.files.example.com'] } })
    const res = await w('releases', { op: 'create', values: { pack: file('a', '1') } })
    expect(asked).toContain('https://eu.files.example.com/a')
    expect(res).toMatchObject({ success: false, error: { details: { fields: ['pack'] } } })
    asked.length = 0
    next = 'https://evilfiles.example.com/a'
    await w('releases', { op: 'create', values: { pack: file('a', '1') } })
    expect(asked).toEqual([`${apiOrigin}/releases/uploads`])
    fetched.mockRestore()
  })
})

describe('progress', () => {
  it('counts the bytes of all files over XMLHttpRequest', async () => {
    const sent: string[] = []
    class FakeXhr {
      upload: { onprogress?: (e: unknown) => void } = {}
      status = 200
      statusText = 'OK'
      responseText = ''
      withCredentials = true
      onload?: () => void
      open(method: string, url: string) { sent.push(`${method} ${new URL(url).pathname}`) }
      setRequestHeader() {}
      getAllResponseHeaders() { return '' }
      send(body: Blob) {
        expect(this.withCredentials).toBe(false)
        this.upload.onprogress?.({ lengthComputable: true, loaded: body.size / 2, total: body.size })
        this.onload?.()
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const seen: number[] = []
    const res = await writer()('releases', { op: 'create', values: { files: [file('a', '11'), file('b', '222222')] }, onProgress: (f) => seen.push(f) })
    vi.unstubAllGlobals()
    expect(res.success).toBe(true)
    expect(sent).toEqual(['PUT /bucket/a', 'PUT /bucket/b'])
    expect(seen).toEqual([0.125, 0.25, 0.625, 1])
  })
})
