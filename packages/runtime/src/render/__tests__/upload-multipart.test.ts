/**
 * A rest `write` that carries a File sends multipart/form-data, with progress (4.5).
 *
 * @module @pwfabric/runtime/render/__tests__/upload-multipart
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createSourceWriter, multipartOf } from '../source-writer.js'
import { DataService } from '../../data/manager.js'
import type { SurfaceDataSourceDefinition } from '../data-binding-types.js'

const photo = new File(['abc'], 'photo.png', { type: 'image/png' })
const rest = (extra: Record<string, unknown> = {}) => ({ id: 'uploads', kind: 'rest', endpoint: '/api/uploads', ...extra }) as SurfaceDataSourceDefinition

function dataService() {
  return { fetchData: vi.fn(async (_id: string, _opts: { body?: unknown; onProgress?: unknown }) => ({ success: true as const, data: { id: 'u1' }, metadata: {} })) }
}

describe('multipartOf', () => {
  it('writes a file under its name, a list by repeating it, the rest as text', () => {
    const form = multipartOf({ title: 'Cat', n: 3, ok: true, tags: ['a', 'b'], skip: null, gone: undefined, photo, more: [photo, photo] })
    expect(form.get('title')).toBe('Cat')
    expect(form.get('n')).toBe('3')
    expect(form.get('ok')).toBe('true')
    expect(form.get('tags')).toBe('["a","b"]')
    expect(form.has('skip')).toBe(false)
    expect(form.has('gone')).toBe(false)
    expect((form.get('photo') as File).name).toBe('photo.png')
    expect(form.getAll('more')).toHaveLength(2)
  })
})

describe('a write that carries a file', () => {
  it('a rest source gets a FormData body, with the file and the progress callback', async () => {
    const ds = dataService()
    const onProgress = vi.fn()
    const write = createSourceWriter({ dataSources: [rest()], entityFacade: null, dataService: ds as never })
    const res = await write('uploads', { op: 'create', values: { title: 'Cat', photo }, onProgress })
    expect(res.success).toBe(true)
    const call = ds.fetchData.mock.calls[0]?.[1]
    expect(call?.body).toBeInstanceOf(FormData)
    expect((call?.body as FormData).get('title')).toBe('Cat')
    expect((call?.body as FormData).get('photo')).toBeInstanceOf(File)
    expect(call?.onProgress).toBe(onProgress)
  })

  it('keeps a file even when the source declares its fields, and still drops the page\'s helper values', async () => {
    const ds = dataService()
    const write = createSourceWriter({ dataSources: [rest({ fields: { title: 'text' } })], entityFacade: null, dataService: ds as never })
    await write('uploads', { op: 'create', values: { title: 'Cat', code: '123', photo } })
    const body = ds.fetchData.mock.calls[0]?.[1].body as FormData
    expect(body.has('photo')).toBe(true)
    expect(body.has('title')).toBe(true)
    expect(body.has('code')).toBe(false)
  })

  it('a write with no file stays JSON', async () => {
    const ds = dataService()
    const write = createSourceWriter({ dataSources: [rest()], entityFacade: null, dataService: ds as never })
    await write('uploads', { op: 'create', values: { title: 'Cat' }, onProgress: vi.fn() })
    expect(ds.fetchData.mock.calls[0]?.[1]).toEqual({ method: 'POST', body: { title: 'Cat' } })
  })

  it('a record store still refuses a file, naming the field', async () => {
    const ds = dataService()
    const store = { id: 'r', kind: 'entity', entityType: 'Photo' } as SurfaceDataSourceDefinition
    const own = rest({ id: 'own', entityType: 'Photo', serverQuery: true })
    const write = createSourceWriter({ dataSources: [store, own], entityFacade: null, dataService: ds as never })
    for (const id of ['r', 'own']) {
      const res = await write(id, { op: 'create', values: { photo } })
      expect(res.success).toBe(false)
      expect(JSON.stringify(res)).toContain('photo')
    }
    expect(ds.fetchData).not.toHaveBeenCalled()
  })
})

describe('the data layer sends a FormData body', () => {
  const original = { fetch: globalThis.fetch, xhr: (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest }
  afterEach(() => {
    globalThis.fetch = original.fetch
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = original.xhr
  })

  it('over fetch with no Content-Type of its own when no progress is asked for', async () => {
    const spy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 'u1' }) }))
    ;(globalThis.fetch as unknown) = spy
    const svc = new DataService({})
    svc.registerSource({ id: 'u', kind: 'rest', endpoint: '/api/uploads', headers: { 'content-type': 'application/json', 'X-Mine': '1' } })
    const form = new FormData()
    form.append('photo', photo)
    const res = await svc.fetchData('u', { method: 'POST', body: form })
    expect(res.success).toBe(true)
    const init = (spy.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.body).toBe(form)
    expect(init.headers).toEqual({ 'X-Mine': '1' })
    expect(init.credentials).toBe('same-origin')
  })

  it('over XMLHttpRequest when progress is asked for, and answers like fetch', async () => {
    const sent: unknown[] = []
    class FakeXhr {
      static last: FakeXhr
      upload: { onprogress?: (e: unknown) => void } = {}
      headers: Record<string, string> = {}
      withCredentials = false
      responseType = ''
      status = 201
      statusText = 'Created'
      responseText = '{"data":{"id":"u9"}}'
      onload?: () => void
      onerror?: () => void
      ontimeout?: () => void
      onabort?: () => void
      constructor() {
        FakeXhr.last = this
      }
      open(method: string, url: string) {
        sent.push([method, url])
      }
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v
      }
      getAllResponseHeaders() {
        return 'Content-Type: application/json\r\nX-A: b\r\n'
      }
      abort() {
        this.onabort?.()
      }
      send(body: unknown) {
        sent.push(body)
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 })
        this.upload.onprogress?.({ lengthComputable: true, loaded: 3, total: 4 })
        queueMicrotask(() => this.onload?.())
      }
    }
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr
    ;(globalThis.fetch as unknown) = vi.fn()
    const svc = new DataService({})
    svc.registerSource({ id: 'u', kind: 'rest', endpoint: 'https://api.test/uploads', headers: { 'X-Mine': '1' }, returns: 'data' } as never)
    const form = new FormData()
    form.append('photo', photo)
    const seen: number[] = []
    const res = await svc.fetchData('u', { method: 'POST', body: form, onProgress: (f) => seen.push(f) })
    expect(res.success && res.data).toEqual({ id: 'u9' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(seen).toEqual([0.25, 0.75, 1])
    expect(sent[0]).toEqual(['POST', 'https://api.test/uploads'])
    expect(sent[1]).toBe(form)
    expect(FakeXhr.last.headers).toEqual({ 'X-Mine': '1' })
    expect(FakeXhr.last.withCredentials).toBe(false)
  })

  it('a refused upload keeps the server\'s words', async () => {
    class RefusingXhr {
      upload = {}
      status = 413
      statusText = 'Too Large'
      responseText = '{"error":"The file is too large"}'
      onload?: () => void
      open() {}
      setRequestHeader() {}
      getAllResponseHeaders() {
        return ''
      }
      send() {
        queueMicrotask(() => this.onload?.())
      }
    }
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = RefusingXhr
    const svc = new DataService({})
    svc.registerSource({ id: 'u', kind: 'rest', endpoint: '/api/uploads' })
    const form = new FormData()
    const res = await svc.fetchData('u', { method: 'POST', body: form, onProgress: () => {} })
    expect(res.success).toBe(false)
    if (!res.success) {
      expect(res.error.status).toBe(413)
      expect(res.error.message).toBe('The file is too large')
    }
  })
})
