/**
 * A write to a `rest` source with `returns: "data"` whose 2xx answer has no
 * `data` member was saved: it is a success with nothing to bind, not a
 * failure. A read that finds no `data` is still an error (the source is
 * misdeclared or the server answered something else).
 *
 * @module @pwfabric/runtime/data/__tests__/manager-write-without-data
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { DataService } from '../manager.js'
import { createSourceWriter } from '../../render/source-writer.js'
import type { SurfaceDataSourceDefinition } from '../../render/data-binding-types.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

function reply(status: number, body: unknown): void {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, statusText: 'OK', json: async () => body })) as never)
}

const source = { id: 'items', kind: 'rest', endpoint: 'https://api.test/items', returns: 'data' } as const

describe('a write whose 2xx answer has no `data`', () => {
  it('POST answered { ok: true } succeeds with no data', async () => {
    reply(201, { ok: true })
    const ds = new DataService()
    ds.registerSource(source)
    const r = await ds.fetchData('items', { method: 'POST', body: { title: 'a' } })
    expect(r.success).toBe(true)
    expect(r.success && r.data).toBeUndefined()
  })

  it('PATCH answered with a body that is not an object succeeds too', async () => {
    reply(200, true)
    const ds = new DataService()
    ds.registerSource(source)
    const r = await ds.fetchData('items', { method: 'PATCH', recordId: '1', body: { title: 'b' } })
    expect(r.success).toBe(true)
  })

  it('a write action through the source writer reports success', async () => {
    reply(200, { saved: 1 })
    const ds = new DataService()
    ds.registerSource(source)
    const write = createSourceWriter({ dataSources: [source as SurfaceDataSourceDefinition], entityFacade: null, dataService: ds })
    const r = await write('items', { op: 'update', id: '7', values: { title: 'c' } })
    expect(r.success).toBe(true)
    expect(r.success && r.id).toBe('7')
  })

  it('a write that answers `data` still binds it', async () => {
    reply(201, { data: { id: 'n1', title: 'a' } })
    const ds = new DataService()
    ds.registerSource(source)
    const r = await ds.fetchData('items', { method: 'POST', body: { title: 'a' } })
    expect(r.success && r.data).toEqual({ id: 'n1', title: 'a' })
  })

  it('a READ without `data` is still an error', async () => {
    reply(200, { ok: true })
    const ds = new DataService()
    ds.registerSource(source)
    const r = await ds.fetchData('items')
    expect(r.success).toBe(false)
  })
})
