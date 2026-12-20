/**
 * A filter the API was given whole is the API's: the rows
 * it answers with are the rows (connector-manifest §3.2). A part it was not
 * given is applied to the rows, the whole filter with it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDeclaredConnector } from '../declared-connector.js'
import type { EngineDeclaration } from '@pwfabric/contracts'

afterEach(() => vi.unstubAllGlobals())

const RATES: EngineDeclaration = {
  host: 'rates.example.com',
  path: '/{entityType}',
  auth: { type: 'none' },
  read: { items: '$', id: 'date', flatten: '*' },
  query: { filter: { dialect: 'params' }, fieldMap: { quote: 'quotes' }},
}
const ROWS = [{ date: '2026-12-02', quote: 'TRY', rate: 50 }, { date: '2026-12-01', quote: 'TRY', rate: 49 }]

async function ask(query: Record<string, unknown>, declaration = RATES): Promise<{ url: string; dates: unknown[] }> {
  let url = ''
  vi.stubGlobal('fetch', vi.fn(async (u: string) => ((url = String(u)), { ok: true, status: 200, json: async () => ROWS })))
  const engine = createDeclaredConnector({ name: 'rates', declaration, config: {}, getAccessToken: async () => null } as never)
  const r = await engine.query('rates' as never, query as never)
  if (!r.success) throw new Error(r.error)
  return { url, dates: r.result.items.map((i) => (i as { date?: unknown }).date) }
}
const leaf = (field: string, value: unknown, operator = 'eq') => ({ field, operator, value })

describe('a declared engine whose API took the whole filter', () => {
  it('keeps the rows although a condition is on a parameter no row carries', async () => {
    const r = await ask({ filter: { and: [leaf('quote', 'TRY'), leaf('from', '2026-12-01')] } })
    expect(r.url).toContain('quotes=TRY')
    expect(r.url).toContain('from=2026-12-01')
    expect(r.dates).toEqual(['2026-12-02', '2026-12-01'])
  })
  it('applies the whole filter itself when a part was not sent: another operator, two values for one parameter, no mapping', async () => {
    expect((await ask({ filter: { and: [leaf('quote', 'TRY'), leaf('date', '2026-12-02', 'gte')] } })).dates).toEqual(['2026-12-02'])
    expect((await ask({ filter: { and: [leaf('date', '2026-12-01'), leaf('date', '2026-12-02')] } })).dates).toEqual([])
    const { query: _query, ...plain } = RATES
    expect((await ask({ filter: leaf('date', '2026-12-01') }, plain)).dates).toEqual(['2026-12-01'])
  })
})
