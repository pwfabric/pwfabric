// @vitest-environment jsdom
/** The visitor's token goes only to REST sources on the API's own origin. */
import { describe, expect, it, vi } from 'vitest'
import { loadThin } from '../thin.js'

async function sourcesFor(dataSources: unknown[], apiBaseUrl = 'https://api.test') {
  type Src = { id: string; endpoint?: string; headers?: Record<string, string>; method?: string }
  const body = { data: { surfaceId: 's', worldId: 'w', definition: { blocks: [], dataSources } } }
  const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response)
  const out = await loadThin({ surfaceId: 's' }, { apiBaseUrl, fetchImpl, auth: { accessToken: 'tok' } })
  const cap = out.surface.capabilities?.find((c) => c.capability === 'platform/persistence')
  return (cap?.config as { dataSources: Src[] }).dataSources
}

describe('thin embed token scope', () => {
  it('gives the token to a source on the API origin, relative or absolute, and to no other host', async () => {
    const out = await sourcesFor([
      { id: 'own', kind: 'rest', endpoint: 'https://api.test/api/x' },
      { id: 'rel', kind: 'rest', endpoint: '/api/y' },
      { id: 'other', kind: 'rest', endpoint: 'https://evil.example/x' },
      { id: 'plain', kind: 'rest', endpoint: 'http://api.test/x' },
      { id: 'tpl', kind: 'rest', endpoint: '{{state.url}}' },
      { id: 'proto', kind: 'rest', endpoint: '//evil.example/x' },
      { id: 'user', kind: 'rest', endpoint: 'https://api.test@evil.example/x' },
    ])
    const auth = Object.fromEntries(out.map((s) => [s.id, s.headers?.['Authorization']]))
    expect(auth['own']).toBe('Bearer tok')
    expect(auth['rel']).toBe('Bearer tok')
    for (const id of ['other', 'plain', 'tpl', 'proto', 'user']) expect(auth[id], id).toBeUndefined()
  })

  it('writes a relative endpoint out against the API base, so it is fetched where it was checked', async () => {
    // The test page is on another origin than the API.
    expect(window.location.origin).not.toBe('https://api.test')
    const out = await sourcesFor([{ id: 'rel', kind: 'rest', endpoint: '/base/api/y?z=1' }, { id: 'under', kind: 'rest', endpoint: 'items' }], 'https://api.test/base')
    const rel = out.find((s) => s.id === 'rel')!
    expect(rel.endpoint).toBe('https://api.test/base/api/y?z=1')
    expect(rel.headers?.['Authorization']).toBe('Bearer tok')
    expect(out.find((s) => s.id === 'under')!.endpoint).toBe('https://api.test/base/items')
  })

  it('goes under the base path only: another path of the API host is another party', async () => {
    const out = await sourcesFor(
      ['/other/x', 'https://api.test/other/x', '/base/../other/x', '/base/%2e%2e/other/x', '/baseevil/x', '/base/x', 'x'].map((endpoint) => ({ id: endpoint, kind: 'rest', endpoint })),
      'https://api.test/base'
    )
    expect(out.filter((s) => s.headers?.['Authorization']).map((s) => s.id)).toEqual(['/base/x', 'x'])
  })

  it('does not follow a dot segment behind an encoded separator, and keeps an id that holds one', async () => {
    const out = await sourcesFor(
      ['..%2fother/x', '..%5cother/x', '%2e%2e%2fother/x', '..%252fother/x', 'items/a%2fb', 'items/a..b'].map((path) => ({ id: path, kind: 'rest', endpoint: `/base/${path}` })),
      'https://api.test/base'
    )
    expect(out.filter((s) => s.headers?.['Authorization']).map((s) => s.id)).toEqual(['items/a%2fb', 'items/a..b'])
  })

  it('goes with a read only, and beside no header that makes the read something else', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const out = await sourcesFor([
      ...['GET', 'POST', 'PUT', 'DELETE', 'delete'].map((method) => ({ id: method, kind: 'rest', endpoint: '/api/x', method })),
      { id: 'headers', kind: 'rest', endpoint: '/api/x', headers: { 'X-HTTP-Method-Override': 'DELETE', authorization: 'Basic x', 'x-tenant': '7' } },
    ])
    expect(out.filter((s) => s.headers?.['Authorization']).map((s) => s.id)).toEqual(['GET', 'headers'])
    expect(out.at(-1)?.headers).toEqual({ 'x-tenant': '7', Authorization: 'Bearer tok' })
    expect(warn).toHaveBeenCalledTimes(4)
    warn.mockRestore()
  })

  it('never goes out over plain http, but to a loopback address in development', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { surfaceId: 's', worldId: 'w', definition: { blocks: [] } } }) }) as unknown as Response)
    const load = (apiBaseUrl: string, accessToken?: string) => loadThin({ surfaceId: 's' }, { apiBaseUrl, fetchImpl, ...(accessToken ? { auth: { accessToken } } : {}) })
    await expect(load('http://api.test', 'tok')).rejects.toThrow(/https/)
    expect(fetchImpl).not.toHaveBeenCalled()
    await load('http://api.test')
    await load('http://localhost:4000', 'tok')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
