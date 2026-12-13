// @vitest-environment jsdom
/** The visitor's token goes only to REST sources on the API's own origin. */
import { describe, expect, it, vi } from 'vitest'
import { loadThin } from '../thin.js'

async function sourcesFor(dataSources: unknown[], apiBaseUrl = 'https://api.test') {
  type Src = { id: string; endpoint?: string; headers?: Record<string, string> }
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
    const out = await sourcesFor([{ id: 'rel', kind: 'rest', endpoint: '/api/y?z=1' }, { id: 'under', kind: 'rest', endpoint: 'items' }], 'https://api.test/base')
    const rel = out.find((s) => s.id === 'rel')!
    expect(rel.endpoint).toBe('https://api.test/api/y?z=1')
    expect(rel.headers?.['Authorization']).toBe('Bearer tok')
    expect(out.find((s) => s.id === 'under')!.endpoint).toBe('https://api.test/base/items')
  })
})
