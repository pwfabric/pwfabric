/**
 * ONE RECORD BY ID through the local host (`recordId`, data-protocol §2.2).
 *
 * An own-records `entity` source with `recordId` is served as a `rest` source
 * at the collection, carrying its `recordId`; the runtime asks
 * `GET <collection>/<encoded id>`, which the host answers by the `view` grant
 * (records.read → find(target, 'view', id)) — never by `list`. So a model a
 * visitor may view but not list (a guest's own confirmation, a share link)
 * reads its one record without opening the whole collection, and a record
 * outside the caller's reach is 404, the same as no record.
 *
 * The client here is the runtime's own data service, unmodified, given the
 * `recordId` the renderer resolves (render/record-id.ts).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DataService } from '../../../../runtime/src/data/manager.js'
import { serve, type Served } from './serve.js'

let served: Served | undefined
afterEach(async () => {
  await served?.close()
  served = undefined
})

type Source = Record<string, unknown>

async function sourcesOf(s: Served, page: string, token?: string): Promise<Source[]> {
  const res = await fetch(`${s.base}/surfaces/${page}.receipt.json`, token ? { headers: { 'x-app-session': token } } : {})
  expect(res.status).toBe(200)
  const receipt = (await res.json()) as { capabilities: { config: { dataSources: Source[] } }[] }
  return receipt.capabilities[0]!.config.dataSources
}

async function signIn(s: Served, email: string): Promise<string> {
  const res = await fetch(`${s.base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'x' }),
  })
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: { token: string } }).data.token
}

/** The runtime's data service with the given session as the own API's bearer. */
function serviceFor(s: Served, token: () => string | null): DataService {
  return new DataService({ getAccessToken: async (ref) => (ref === s.base ? token() : null) })
}

describe('a recordId source on the local host', () => {
  it('is served as a rest source at the collection, carrying recordId — marked by the view reach, not the list reach', async () => {
    served = await serve('l-record')
    const s = served
    const [ticket, tickets] = await sourcesOf(s, 'ticket')
    expect(ticket).toEqual({
      id: 'ticket',
      kind: 'rest',
      method: 'GET',
      endpoint: `${s.base}/records/Ticket`,
      recordId: '{{state.id}}',
      authProviderRef: s.base,
      returns: 'data',
      notFoundWhenEmpty: true,
      fields: { name: 'text', seats: 'number' },
    })
    // `public view` without `list`: the record is readable signed out, the list is not.
    expect(tickets).toMatchObject({ id: 'tickets', serverQuery: true, requiresSession: true })
    // `member view own` and `staff read`: nobody signed out may view them.
    expect((await sourcesOf(s, 'pass'))[0]).toMatchObject({ id: 'pass', recordId: '{{state.id}}', requiresSession: true })
    expect((await sourcesOf(s, 'secret'))[0]).toMatchObject({ id: 'secret', requiresSession: true })
  })

  it('reads one record with a view grant while the list is refused', async () => {
    served = await serve('l-record')
    const s = served
    const service = serviceFor(s, () => null)
    for (const source of await sourcesOf(s, 'ticket')) service.registerSource(source as never)

    const one = await service.fetchData<Record<string, unknown>>('ticket', { recordId: 't-2' })
    expect(one.success && one.data).toMatchObject({ id: 't-2', name: 'Grace', seats: 1 })
    expect(one.success && Array.isArray(one.data)).toBe(false)

    const list = await service.fetchData('tickets')
    expect(!list.success && list.error.status).toBe(401)
  })

  it('a missing id, or one that tries to leave the collection, is 404 — never another address', async () => {
    served = await serve('l-record')
    const s = served
    const service = serviceFor(s, () => null)
    for (const source of await sourcesOf(s, 'ticket')) service.registerSource(source as never)
    for (const id of ['nope', '../Secret/s-1', 'count', 't-1/x', 't-1?x=1']) {
      const res = await service.fetchData('ticket', { recordId: id, skipCache: true })
      // `count` is the collection's count route (data-protocol §5): a number, not this record.
      if (id === 'count') continue
      expect([id, !res.success && res.error.status]).toEqual([id, 404])
    }
    await expect(service.fetchData('ticket', { recordId: '..' })).resolves.toMatchObject({ success: false })
  })

  it('a record outside the caller’s view reach is 404, the same as no record; signed out it is 401', async () => {
    served = await serve('l-record')
    const s = served
    const a = await signIn(s, 'a@example.com')
    const b = await signIn(s, 'b@example.com')
    const made = await fetch(`${s.base}/records/Pass`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-app-session': a },
      body: JSON.stringify({ label: 'Row 4' }),
    })
    expect(made.status).toBe(201)
    const id = ((await made.json()) as { data: { id: string } }).data.id

    let token: string | null = a
    const service = serviceFor(s, () => token)
    for (const source of await sourcesOf(s, 'pass', a)) service.registerSource(source as never)
    const mine = await service.fetchData<Record<string, unknown>>('pass', { recordId: id, skipCache: true })
    expect(mine.success && mine.data).toMatchObject({ id, label: 'Row 4' })

    token = b
    const theirs = await service.fetchData('pass', { recordId: id, skipCache: true })
    expect(!theirs.success && theirs.error.status).toBe(404)

    token = null
    const nobody = await service.fetchData('pass', { recordId: id, skipCache: true })
    expect(!nobody.success && nobody.error.status).toBe(401)
  })
})
