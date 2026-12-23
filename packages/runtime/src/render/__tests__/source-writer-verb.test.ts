/**
 * A `write` action names its verb and an address under the source (4.5):
 * `POST <endpoint>/<id>/answer`, not only `PATCH <endpoint>/<id>`.
 *
 * @module @pwfabric/runtime/render/__tests__/source-writer-verb
 */
import { describe, it, expect, vi } from 'vitest'
import { createSourceWriter } from '../source-writer.js'
import { DataService, recordIdText, underAddress, writePathProblem } from '../../data/manager.js'
import type { SurfaceDataSourceDefinition } from '../data-binding-types.js'

const source = { id: 'projects', kind: 'rest', endpoint: '/api/projects' } as SurfaceDataSourceDefinition

function dataService() {
  return { fetchData: vi.fn(async (_id: string, _opts: unknown) => ({ success: true as const, data: { id: 'x' }, metadata: {} })) }
}

describe('the verb and the path of a write reach the data layer', () => {
  it('without them nothing changes', async () => {
    const ds = dataService()
    const write = createSourceWriter({ dataSources: [source], entityFacade: null, dataService: ds as never })
    await write('projects', { op: 'update', id: 'p1', values: { a: 1 } })
    expect(ds.fetchData.mock.calls[0]?.[1]).toEqual({ method: 'PATCH', body: { a: 1 }, recordId: 'p1' })
  })

  it('an update names POST and a path', async () => {
    const ds = dataService()
    const write = createSourceWriter({ dataSources: [source], entityFacade: null, dataService: ds as never })
    await write('projects', { op: 'update', id: 'p1', values: { q: 'q1' }, method: 'POST', path: 'answer' })
    expect(ds.fetchData.mock.calls[0]?.[1]).toEqual({ method: 'POST', body: { q: 'q1' }, recordId: 'p1', path: 'answer' })
  })

  it('a create names PUT; a delete sends no body unless it names another verb', async () => {
    const ds = dataService()
    const write = createSourceWriter({ dataSources: [source], entityFacade: null, dataService: ds as never })
    await write('projects', { op: 'create', values: { a: 1 }, method: 'PUT', path: '/open' })
    await write('projects', { op: 'delete', id: 'p1', values: { a: 1 }, path: 'close' })
    await write('projects', { op: 'delete', id: 'p1', values: { a: 1 }, method: 'POST', path: 'archive' })
    expect(ds.fetchData.mock.calls.map((c) => c[1])).toEqual([
      { method: 'PUT', body: { a: 1 }, path: '/open' },
      { method: 'DELETE', recordId: 'p1', path: 'close' },
      { method: 'POST', body: { a: 1 }, recordId: 'p1', path: 'archive' },
    ])
  })
})

describe('the data layer sends it to <endpoint>[/<id>]/<path>', () => {
  async function urlOf(options: Record<string, unknown>, endpoint = 'https://api.test/api/projects'): Promise<[string, RequestInit]> {
    const original = globalThis.fetch
    const spy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    ;(globalThis.fetch as unknown) = spy
    try {
      const svc = new DataService({})
      svc.registerSource({ id: 's', kind: 'rest', endpoint })
      const res = await svc.fetchData('s', options as never)
      if (!res.success) throw new Error(res.error.message)
      return spy.mock.calls[0] as unknown as [string, RequestInit]
    } finally {
      globalThis.fetch = original
    }
  }

  it('POSTs under the record', async () => {
    const [url, init] = await urlOf({ method: 'POST', recordId: 'a b', path: 'answer', body: { q: 1 } })
    expect(url).toBe('https://api.test/api/projects/a%20b/answer')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"q":1}')
  })

  it('goes under the endpoint when no record is named', async () => {
    const [url] = await urlOf({ method: 'POST', path: '/open?force=1' }, 'https://api.test/api/projects/')
    expect(url).toBe('https://api.test/api/projects/open?force=1')
  })

  it('refuses a path that climbs out or names a host', async () => {
    await expect(urlOf({ method: 'POST', path: '../admin' })).rejects.toThrow(/stay under/)
    await expect(urlOf({ method: 'POST', path: 'a/%2E%2E/b' })).rejects.toThrow(/stay under/)
    await expect(urlOf({ method: 'POST', path: 'https://evil.example/x' })).rejects.toThrow(/stay under/)
  })
})

describe('underAddress', () => {
  it('moves the base\'s own query behind the path', () => {
    expect(underAddress('https://h/x?token=1', 'go')).toBe('https://h/x/go?token=1')
    expect(underAddress('https://h/x?token=1', 'go?a=2')).toBe('https://h/x/go?a=2&token=1')
  })
})

describe('writePathProblem: the one check of a write\'s own path', () => {
  // The write action checked the raw path while the request normalised it,
  // so "/", "?x" and "//" passed as non-empty and wrote to the source itself.
  it('refuses a path with no segment, an empty segment, a climb or another address', () => {
    for (const bad of [undefined, null, '', '   ', '/', '//', '?x', '#y', '/?a=1', 'a//b', 'items/', '/items/ /x', '..', 'a/./b', '%2e%2e/x', 'a/%2E', 'https://evil.example/x', 'javascript:alert(1)', 'a\tb', '/\t/evil.com', 'a\nb', 'x\u007f', '\\evil.com', 'a\\..\\b', '/\\evil']) {
      expect(writePathProblem(bad), String(bad)).toBeDefined()
    }
  })
  it('accepts a path under the source, with or without a query', () => {
    for (const good of ['go', '/go', 'items/7', '/items/7/archive?force=1', 'a?b=', 7]) expect(writePathProblem(good), String(good)).toBeUndefined()
  })
  it('underAddress refuses what it refuses', () => {
    expect(() => underAddress('https://h/x', '/')).toThrow(/must stay under/)
    expect(() => underAddress('https://h/x', 'items/')).toThrow(/must stay under/)
    expect(underAddress('https://h/x', '/items/7?force=1')).toBe('https://h/x/items/7?force=1')
    expect(underAddress('/_host/records/T', 'items/7')).toBe('/_host/records/T/items/7')
    expect(() => underAddress('https://h/x', 'a\tb')).toThrow(/must stay under/)
  })
})

describe('one condition for a record id (recordIdText), shared by the page and the request', () => {
  it('takes text or a number, trimmed; refuses blank, . and .., an unresolved expression and a control character', () => {
    expect(recordIdText(' b-1 ')).toBe('b-1')
    expect(recordIdText(7)).toBe('7')
    for (const bad of ['', '   ', '.', '..', '{{state.id}}', 'a\tb', undefined, null, {}, []]) expect(recordIdText(bad), String(bad)).toBeNull()
  })
  it('a path segment is an allowlist: pchar, letters of any language and whole percent-encodings', () => {
    for (const good of ['café', 'items/7', 'a%20b', "it's", 'v1@x:2']) expect(writePathProblem(good), good).toBeUndefined()
    for (const bad of ['a<b', 'a"b', 'a b', 'a%zz', 'a%2', 'a`b', 'a{b}']) expect(writePathProblem(bad), bad).toBeDefined()
  })
  it('each segment is checked decoded: an encoded separator, backslash, control character, dot segment or second encoding is refused', () => {
    for (const bad of ['..%2f..%2fadmin', '..%5cadmin', 'a%00b', '%252e%252e', 'a%2Fb', '%2e%2e', '%2E', 'x/%20', 'a%0ab', '..;/admin', '..;x=1/admin', '..%3B/admin', '..%20/admin', 'a;b', '%20..', 'items/%20x']) expect(writePathProblem(bad), bad).toBeDefined()
    for (const good of ['a%20b', 'caf%C3%A9', 'items/7']) expect(writePathProblem(good), good).toBeUndefined()
  })
})
