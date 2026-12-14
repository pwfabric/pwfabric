/**
 * Values a query supplies in place of connection config are checked segment by segment
 * before they reach any request path; author-set config is trusted and left as it is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDeclaredConnector } from '../declared-connector.js'
import type { EntityTypeId } from '../../entity/types.js'

afterEach(() => vi.unstubAllGlobals())

const DECL = {
  host: 'api.example.com/v1.0',
  resolve: { path: '/sites/{storeHost}:{storePath}', field: 'id', as: 'siteId' },
  path: '/sites/{siteId}/lists/{entityType}/items',
  auth: { type: 'bearer' as const },
  read: { items: 'value', id: 'id', flatten: 'fields' },
}

function setup(config: Record<string, unknown> = { storeHost: 'files.example.com', storePath: '/sites/dev' }) {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(String(url))
      return { ok: true, status: 200, json: async () => (String(url).includes('/lists/') ? { value: [] } : { id: 'site-abc' }) } as unknown as Response
    })
  )
  const engine = createDeclaredConnector({ name: 'lists', declaration: DECL as never, config, getAccessToken: async () => 'tok' })
  return { engine, urls }
}

const ET = 'Clubs' as EntityTypeId

describe('query path overrides', () => {
  it.each([
    ['/sites/a/../b'],
    ['..'],
    ['/sites/x?y'],
    ['/sites/x#y'],
    ['a\\b'],
    ['%2e%2e'],
    ['/sites/%2E%2e/b'],
    ['/sites/x%3Fy'],
    ['/sites/x%5Cy'],
    ['/sites//b'],
    ['/sites/.'],
    ['/sites/x\u0000y'],
    ['/sites/x\ny'],
    ['/sites/x%00y'],
    ['/sites/%252e%252e'],
  ])('refuses %j and sends no request', async (bad) => {
    const { engine, urls } = setup()
    const res = await engine.query(ET, { storePath: bad } as never)
    expect(res.success).toBe(false)
    expect(!res.success && res.error).toBe('SOURCE_FAILED: unsafe path override (storePath)')
    expect(urls).toEqual([])
  })

  it('a normal multi-segment override still works', async () => {
    const { engine, urls } = setup()
    const res = await engine.query(ET, { storePath: '/sites/team' } as never)
    expect(res.success).toBe(true)
    expect(urls[0]).toContain('/sites/files.example.com:/sites/team')
  })

  it('encodes the override itself, one segment each: pass raw values, do not pre-encode', async () => {
    const encoded = async (value: string): Promise<string> => {
      const { engine, urls } = setup()
      expect((await engine.query(ET, { storePath: value } as never)).success).toBe(true)
      return urls[0] ?? ''
    }
    expect(await encoded('/sites/Sayfa 1')).toContain('/sites/files.example.com:/sites/Sayfa%201')
    expect(await encoded('/sites/A1:C5')).toContain('/sites/files.example.com:/sites/A1%3AC5')
    // A value the pack encoded itself is encoded again: that is what the engine now does to every override.
    expect(await encoded('/sites/Sayfa%201')).toContain('/sites/files.example.com:/sites/Sayfa%25201')
  })

  it('config values are not affected, even when unusual', async () => {
    const { engine, urls } = setup({ storeHost: 'files.example.com', storePath: '/sites/dev:/x' })
    const res = await engine.query(ET, {})
    expect(res.success).toBe(true)
    expect(urls[0]).toContain('/sites/files.example.com:/sites/dev:/x')
  })
})

describe('host-change attempts', () => {
  it.each([['evil.com/x'], ['@evil.com'], ['//evil.com'], ['\\\\evil.com']])('an override %j sends no request', async (bad) => {
    const { engine, urls } = setup()
    const res = await engine.query(ET, { storePath: bad } as never)
    expect(res.success).toBe(false)
    expect(urls).toEqual([])
  })

  it('a path template that starts with a placeholder is refused at construction', () => {
    expect(() => createDeclaredConnector({ name: 'x', declaration: { ...DECL, path: '{siteId}/lists' } as never, config: { storeHost: 'h', storePath: '/p' }, getAccessToken: async () => 't' })).toThrow(/whole address/)
  })

  it('a config host that carries userinfo cannot send a request to another origin', async () => {
    const { urls } = setup()
    const e = createDeclaredConnector({ name: 'x', declaration: { ...DECL, host: '{h}', resolve: undefined } as never, config: { h: 'api.example.com@evil.example' }, getAccessToken: async () => 't' })
    const res = await e.query(ET, {})
    expect(res.success).toBe(false)
    expect(urls).toEqual([])
  })
})
