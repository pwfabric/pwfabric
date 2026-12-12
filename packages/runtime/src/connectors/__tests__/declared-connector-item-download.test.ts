/**
 * Two things a plain REST API needs of a declared connection:
 *
 *  - `read.item`: an endpoint that answers ONE object (`/me`) is one record;
 *  - `download(path)`: a file fetched with the connection's own bearer token,
 *    named by `Content-Disposition`, never sent anywhere but the declared host.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDeclaredConnector } from '../declared-connector.js'
import { fileNameFromDisposition, fileNameFromPath, isFileDownloader, safeFileName, saveBlob } from '../file-download.js'
import type { EntityTypeId } from '../../entity/types.js'

afterEach(() => vi.unstubAllGlobals())

const ET = 'me' as EntityTypeId

function rest(body: unknown, read: Record<string, unknown>, config: Record<string, unknown> = {}, getAccessToken: () => Promise<string | null> = async () => 'tok') {
  const calls: { url: string; headers: Record<string, string>; credentials?: string }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string>, ...(init?.credentials ? { credentials: init.credentials } : {}) })
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    })
  )
  const engine = createDeclaredConnector({
    name: 'api',
    declaration: { host: '{baseUrl}', path: '/{entityType}', auth: { type: 'bearer' }, read } as never,
    config: { baseUrl: 'api.example.com/v1', ...config },
    getAccessToken,
  })
  return { engine, calls }
}

describe('read.item — one object is one record', () => {
  it('reads the object at the path as the only row, flattened, with its id', async () => {
    const { engine } = rest({ user: { id: 'u1', email: 'a@b.c', name: 'Ada' } }, { item: 'user', id: 'id', flatten: '*' })
    const res = await engine.query(ET, {})
    expect(res).toMatchObject({ success: true, result: { total: 1, items: [{ id: 'u1', email: 'a@b.c', name: 'Ada' }] } })
  })

  it('"$" is the response itself; a template in item fills from the connection config', async () => {
    const whole = rest({ id: 7, plan: 'pro' }, { item: '$', id: 'id', flatten: '*' })
    expect((await whole.engine.query(ET, {})).success && (await whole.engine.query(ET, {}))).toMatchObject({ result: { items: [{ id: 7, plan: 'pro' }] } })
    const templated = rest({ data: { id: 1, k: 'v' } }, { item: '{where}', id: 'id', flatten: '*' }, { where: 'data' })
    expect(await templated.engine.query(ET, {})).toMatchObject({ result: { items: [{ id: 1, k: 'v' }] } })
  })

  it('an object with no id is still a record (id "item")', async () => {
    const { engine } = rest({ me: { email: 'a@b.c' } }, { item: 'me', id: 'id', flatten: '*' })
    expect(await engine.query(ET, {})).toMatchObject({ result: { items: [{ id: 'item', email: 'a@b.c' }] } })
  })

  it('nothing at the path is no record; a list or a text there is an error naming the path', async () => {
    const none = rest({}, { item: 'user', id: 'id', flatten: '*' })
    expect(await none.engine.query(ET, {})).toMatchObject({ success: true, result: { items: [], total: 0 } })
    const list = rest({ user: [{ id: 1 }] }, { item: 'user', id: 'id', flatten: '*' })
    const res = await list.engine.query(ET, {})
    expect(res.success).toBe(false)
    expect(!res.success && res.error).toMatch(/"user" holds a list, not one object; declare it as read\.items/)
    const text = rest({ user: 'x' }, { item: 'user', id: 'id', flatten: '*' })
    const t = await text.engine.query(ET, {})
    expect(!t.success && t.error).toMatch(/holds a string, not an object/)
  })

  it('items still reads a list, and an object under items is still an error (never guessed)', async () => {
    const list = rest({ rows: [{ id: 1 }, { id: 2 }] }, { items: 'rows', id: 'id', flatten: '*' })
    expect(await list.engine.query(ET, {})).toMatchObject({ result: { total: 2 } })
    const obj = rest({ id: 1 }, { items: '$', id: 'id', flatten: '*' })
    expect((await obj.engine.query(ET, {})).success).toBe(false)
  })
})

describe('download — a file through the connection', () => {
  function file(headers: Record<string, string>, ok = true, status = 200) {
    const calls: { url: string; headers: Record<string, string>; credentials?: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string>, ...(init?.credentials ? { credentials: init.credentials } : {}) })
        return { ok, status, blob: async () => new Blob(['%PDF-1'], { type: 'application/pdf' }), headers: { get: (n: string) => headers[n] ?? null } } as unknown as Response
      })
    )
    return calls
  }
  const connector = (auth: 'bearer' | 'none' = 'bearer', token: () => Promise<string | null> = async () => 'tok-res') =>
    createDeclaredConnector({
      name: 'files',
      declaration: { host: 'api.example.com/v1', path: '/{entityType}', auth: { type: auth }, read: { items: 'rows', id: 'id' } } as never,
      config: {},
      getAccessToken: token,
    })

  it('fetches with the connection\'s bearer token, keeps the bytes and takes the name from Content-Disposition', async () => {
    const calls = file({ 'Content-Disposition': 'attachment; filename="invoice 7.pdf"' })
    const c = connector()
    expect(isFileDownloader(c)).toBe(true)
    const got = await c.download('/invoices/7/pdf')
    expect(calls[0]).toMatchObject({ url: 'https://api.example.com/v1/invoices/7/pdf', headers: { Authorization: 'Bearer tok-res' }, credentials: 'omit' })
    expect(got).toMatchObject({ success: true, filename: 'invoice 7.pdf' })
    expect(got.success && got.blob.size).toBe(6)
  })

  it('a connection without a credential sends none; no name in the header falls back to the path', async () => {
    const calls = file({})
    const got = await connector('none').download('/reports/q3%20report.csv?x=1')
    expect(calls[0]?.headers['Authorization']).toBeUndefined()
    expect(got).toMatchObject({ success: true, filename: 'q3 report.csv' })
  })

  it('refuses an address that leaves the host or the host path, before any request', async () => {
    const calls = file({})
    const c = connector()
    for (const bad of ['https://evil.example/x', '//evil.example/x', 'files/x', '/a/../../etc', '/a/%2e%2e/b', '/a\\b', '/a\u0001b', '/a/%2Fb']) {
      const got = await c.download(bad)
      expect(got.success, bad).toBe(false)
    }
    expect(calls).toEqual([])
  })

  it('a refused download says the status and carries its code; a network failure says why', async () => {
    file({}, false, 403)
    expect(await connector().download('/x')).toEqual({ success: false, error: 'the download answered 403', code: 403 })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await connector().download('/x')).toEqual({ success: false, error: 'offline' })
  })
})

describe('file names', () => {
  it('RFC 5987 filename* wins over filename; unsafe characters and directories are removed', () => {
    expect(fileNameFromDisposition(`attachment; filename="a.txt"; filename*=UTF-8''%C3%BCbersicht.pdf`)).toBe('übersicht.pdf')
    expect(fileNameFromDisposition('attachment; filename=plain.csv')).toBe('plain.csv')
    expect(fileNameFromDisposition('attachment; filename="../../etc/passwd"')).toBe('.._.._etc_passwd'.replace(/^\.+/, ''))
    expect(fileNameFromDisposition('attachment; filename="..\\..\\etc\\passwd"')).toMatch(/^[^\\/]+$/)
    expect(fileNameFromDisposition('inline')).toBeUndefined()
    expect(fileNameFromDisposition(null)).toBeUndefined()
    expect(fileNameFromDisposition(`attachment; filename*=UTF-8''%E0%A4%A`)).toBeUndefined()
  })
  it('safeFileName and fileNameFromPath', () => {
    expect(safeFileName('.hidden')).toBe('hidden')
    expect(safeFileName('///')).toBeUndefined()
    expect(safeFileName('a'.repeat(300))?.length).toBe(200)
    expect(fileNameFromPath('/a/b/report.xlsx?x=1#y')).toBe('report.xlsx')
    expect(fileNameFromPath('/')).toBeUndefined()
    expect(fileNameFromPath('/bad%ZZname')).toBe('bad%ZZname')
  })
  it('saveBlob saves from an object address and lets it go', () => {
    vi.useFakeTimers()
    const click = vi.fn()
    const el = { href: '', download: '', rel: '', style: {} as Record<string, string>, click, remove: vi.fn() }
    const doc = { createElement: () => el, body: { appendChild: vi.fn() } } as unknown as Document
    const create = vi.fn(() => 'blob:abc')
    const revoke = vi.fn()
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
    saveBlob(new Blob(['x']), 'f.txt', doc)
    expect(el).toMatchObject({ href: 'blob:abc', download: 'f.txt' })
    expect(click).toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(revoke).toHaveBeenCalledWith('blob:abc')
    vi.useRealTimers()
  })
})
