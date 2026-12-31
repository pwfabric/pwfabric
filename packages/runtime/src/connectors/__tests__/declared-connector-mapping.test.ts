/**
 * a declared engine that maps the query, follows next links, updates,
 * expands lookups and fetches token-protected pictures.
 *
 * @module @pwfabric/runtime/connectors/__tests__/declared-connector-mapping
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { createDeclaredConnector } from '../declared-connector.js'
import { isLazyMedia, loadLazyMedia } from '../lazy-media.js'
import { planDeclaredQuery } from '../declared-query.js'
import type { EntityTypeId } from '../../entity/types.js'
import type { EngineDeclaration } from '@pwfabric/contracts'

interface Call {
  readonly url: string
  readonly method: string
  readonly auth?: string
  readonly headers: Record<string, string>
  readonly body?: string
}
const calls: Call[] = []

type Route = (url: URL, init?: RequestInit) => unknown

function stub(route: Route): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        headers,
        ...(headers['Authorization'] ? { auth: headers['Authorization'] } : {}),
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      })
      const u = new URL(String(url))
      if (u.pathname.endsWith(':/stores/dev')) {
        return { ok: true, status: 200, json: async () => ({ id: 'site-1' }) } as unknown as Response
      }
      const answer = route(u, init)
      if (answer instanceof Blob) {
        return { ok: true, status: 200, blob: async () => answer } as unknown as Response
      }
      if (answer === 204) return { ok: true, status: 204, json: async () => ({}) } as unknown as Response
      if (typeof answer === 'number') return { ok: false, status: answer, json: async () => ({}) } as unknown as Response
      return { ok: true, status: 200, json: async () => answer } as unknown as Response
    })
  )
}

const API: EngineDeclaration = {
  host: 'api.example.com/v1.0',
  resolve: { path: '/sites/{storeHost}:{storePath}', field: 'id', as: 'siteId' },
  path: '/sites/{siteId}/lists/{entityType}/items',
  params: { expand: 'fields' },
  auth: { type: 'bearer' },
  read: { items: 'value', id: 'id', flatten: 'fields' },
  write: { bodyWrap: 'fields', update: { method: 'PATCH', path: '/{id}/fields' } },
  query: {
    field: 'fields/{field}',
    filter: { dialect: 'odata' },
    sort: { param: '$orderby', style: 'space' },
    limit: '$top',
    next: { link: '@odata.nextLink', maxPages: 3 },
    headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' },
  },
  media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content' },
}

const CONFIG = { storeHost: 'files.example.com', storePath: '/stores/dev' }

function engine(declaration: EngineDeclaration = API) {
  return createDeclaredConnector({ name: 'rest-lists', declaration, config: CONFIG, getAccessToken: async () => 'tok' })
}

beforeEach(() => {
  calls.length = 0
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('planDeclaredQuery', () => {
  const q = API.query

  it('writes an OData filter, a sort and a top when everything maps', () => {
    const plan = planDeclaredQuery(q, {
      filter: { field: 'IsActive', operator: 'eq', value: true, and: [{ field: 'Date', operator: 'gte', value: '2026-01-01' }] },
      sort: [{ field: 'Date', direction: 'desc' }],
      pagination: { offset: 10, limit: 5 },
    })
    expect(plan.params).toEqual({
      $filter: "(fields/IsActive eq true) and (fields/Date ge '2026-01-01')",
      $orderby: 'fields/Date desc',
      $top: '15',
    })
    expect(plan.pagedByServer).toBe(false)
    expect(plan.wanted).toBe(15)
  })

  it('sends only a relaxation: an operator the API lacks stays in the browser, and paging with it', () => {
    const plan = planDeclaredQuery(q, {
      filter: { field: 'Title', operator: 'contains', value: 'x', and: [{ field: 'IsActive', operator: 'eq', value: true }] },
      pagination: { offset: 0, limit: 5 },
    })
    expect(plan.params).toEqual({ $filter: 'fields/IsActive eq true' })
    expect(plan.wanted).toBeUndefined()
  })

  it('drops an OR whose branch cannot be sent, whole', () => {
    const plan = planDeclaredQuery(q, {
      filter: { or: [{ field: 'A', operator: 'eq', value: 1 }, { field: 'B', operator: 'contains', value: 'z' }] } as never,
    })
    expect(plan.params).toEqual({})
  })

  it('escapes quotes and writes `in` as an OR', () => {
    const plan = planDeclaredQuery(q, { filter: { field: 'Title', operator: 'in', value: ["O'Neil", 'B'] } })
    expect(plan.params['$filter']).toBe("(fields/Title eq 'O''Neil' or fields/Title eq 'B')")
  })

  it('pages on the server when limit and offset both map', () => {
    const plan = planDeclaredQuery(
      { limit: 'limit', offset: 'skip', sort: { param: 'sort', style: 'minus' }, filter: { dialect: 'params' }, search: 'q' },
      { filter: { field: 'type', operator: 'eq', value: 'a' }, sort: [{ field: 'date', direction: 'desc' }], search: 'hi', pagination: { page: 3, limit: 10, offset: 0 } }
    )
    expect(plan.params).toEqual({ type: 'a', sort: '-date', q: 'hi', limit: '10', skip: '20' })
    expect(plan.pagedByServer).toBe(true)
    expect(plan.searchMapped).toBe(true)
  })

  it('maps nothing without a declaration', () => {
    expect(planDeclaredQuery(undefined, { filter: { field: 'a', operator: 'eq', value: 1 } }).mapped).toBe(false)
  })
})

describe('declared engine: mapped read and next links (B2)', () => {
  it('sends the mapped query with its headers and follows the next link on the declared host', async () => {
    let page = 0
    stub((u) => {
      if (u.pathname.endsWith('/items')) {
        page++
        if (page === 1) {
          return {
            value: [{ id: '1', fields: { Title: 'b', IsActive: true } }],
            '@odata.nextLink': 'https://api.example.com/v1.0/sites/site-1/lists/News/items?$skiptoken=2',
          }
        }
        return { value: [{ id: '2', fields: { Title: 'a', IsActive: true } }] }
      }
      return {}
    })
    const res = await engine().query('News' as EntityTypeId, {
      filter: { field: 'IsActive', operator: 'eq', value: true },
      sort: [{ field: 'Title', direction: 'asc' }],
    })
    expect(res.success && res.result.items.map((r) => r['Title'])).toEqual(['a', 'b'])
    const reads = calls.filter((c) => c.url.includes('/items'))
    expect(reads).toHaveLength(2)
    const first = new URL(reads[0]!.url)
    expect(first.searchParams.get('$filter')).toBe('fields/IsActive eq true')
    expect(first.searchParams.get('$orderby')).toBe('fields/Title asc')
    expect(first.searchParams.get('expand')).toBe('fields')
    expect(reads[0]!.headers['Prefer']).toBe('HonorNonIndexedQueriesWarningMayFailRandomly')
    expect(reads[1]!.url).toContain('$skiptoken=2')
  })

  it('never follows a next link to another host (the token stays home)', async () => {
    stub((u) =>
      u.pathname.endsWith('/items')
        ? { value: [{ id: '1', fields: {} }], '@odata.nextLink': 'https://evil.example/next' }
        : {}
    )
    const res = await engine().query('News' as EntityTypeId, {})
    expect(res.success && res.result.hasMore).toBe(true)
    expect(calls.some((c) => c.url.includes('evil.example'))).toBe(false)
  })

  it('never follows a next link outside the declared base path on the declared host', async () => {
    for (const link of ['https://api.example.com/other/next', 'https://api.example.com/v1.0/../other/next', 'https://api.example.com/v1.0evil/next', 'https://api.example.com/v1.0/..%2fother/next', 'https://api.example.com/v1.0/..%252fother/next', 'https://u:p@api.example.com/v1.0/next']) {
      calls.length = 0
      stub((u) => (u.pathname.endsWith('/items') ? { value: [{ id: '1', fields: {} }], '@odata.nextLink': link } : {}))
      const res = await engine().query('News' as EntityTypeId, {})
      expect(res.success && res.result.hasMore, link).toBe(true)
      expect(calls.filter((c) => c.url.includes('/items')), link).toHaveLength(1)
      expect(calls.some((c) => c.url.includes('/other/') || c.url.includes('v1.0evil')), link).toBe(false)
    }
  })

  it('stops at maxPages', async () => {
    stub((u) =>
      u.pathname.endsWith('/items')
        ? { value: [{ id: String(Math.random()), fields: {} }], '@odata.nextLink': 'https://api.example.com/v1.0/next' }
        : { value: [{ id: 'n', fields: {} }], '@odata.nextLink': 'https://api.example.com/v1.0/next' }
    )
    const res = await engine().query('News' as EntityTypeId, {})
    expect(res.success && res.result.items).toHaveLength(3)
    expect(res.success && res.result.hasMore).toBe(true)
  })

  it('stops following once the page asked for is in hand', async () => {
    stub(() => ({ value: [{ id: 'x', fields: {} }, { id: 'y', fields: {} }], '@odata.nextLink': 'https://api.example.com/v1.0/next' }))
    const res = await engine().query('News' as EntityTypeId, { pagination: { offset: 0, limit: 2 } })
    expect(calls.filter((c) => c.url.includes('/items') || c.url.includes('/next'))).toHaveLength(1)
    expect(res.success && res.result.items).toHaveLength(2)
  })

  it('applies search in the browser when the declaration does not map it', async () => {
    stub(() => ({ value: [{ id: '1', fields: { Title: 'Café menu' } }, { id: '2', fields: { Title: 'Other' } }] }))
    const res = await engine().query('News' as EntityTypeId, { search: 'cafe' })
    expect(res.success && res.result.items.map((r) => r['id'])).toEqual(['1'])
  })
})

const PICTURE_VALUE = { fileName: '{name}', serverUrl: '{origin}', serverRelativeUrl: '{path}', altText: '{alt}' }
const DOWNLOAD_WITH_THUMBNAIL = {
  via: '/files/u!{urlBase64Url}/item',
  path: ['@api.downloadUrl'],
  thumbnail: { size: 'large', via: '/files/u!{urlBase64Url}/item?expand=thumbs(select={size})', path: ['thumbs', '0', '{size}', 'url'] },
}

describe('declared engine: update', () => {
  it('PATCHes the declared path with the bare fields and answers the row', async () => {
    stub((u, init) => (init?.method === 'PATCH' ? { Title: 'New', '@odata.etag': 'x' } : {}))
    const res = await engine().update('News' as EntityTypeId, '7', { id: '7', Title: 'New' })
    expect(res.success && res.data).toMatchObject({ id: '7', Title: 'New' })
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.url).toBe('https://api.example.com/v1.0/sites/site-1/lists/News/items/7/fields')
    expect(JSON.parse(patch.body!)).toEqual({ Title: 'New' })
    expect(patch.auth).toBe('Bearer tok')
  })

  it('PUTs with a wrap and accepts a 204', async () => {
    stub(() => 204)
    const res = await engine({
      host: 'api.example.com',
      path: '/{entityType}',
      auth: { type: 'none' },
      read: { items: '$', id: 'id', flatten: '*' },
      write: { update: { method: 'PUT', bodyWrap: 'data' } },
    }).update('posts' as EntityTypeId, '3', { title: 't' })
    expect(res.success && res.data).toMatchObject({ id: '3', title: 't' })
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toBe('https://api.example.com/posts/3')
    expect(JSON.parse(put.body!)).toEqual({ data: { title: 't' } })
  })

  it('still refuses an update nobody declared, naming write.update', async () => {
    const res = await engine({ ...API, write: { bodyWrap: 'fields' } }).update('News' as EntityTypeId, '1', {})
    expect(res.success).toBe(false)
    expect(!res.success && res.error).toContain('write.update')
  })
})

describe('declared engine: expand', () => {
  it('resolves single and multi lookups and person fields, reading each target once', async () => {
    stub((u) => {
      if (u.pathname.includes('/lists/News/')) {
        return {
          value: [
            { id: '1', fields: { Title: 'n1', CategoryRefId: '10', AuthorRefId: 5, Tags: [{ refId: 1 }, { refId: 2 }] } },
            { id: '2', fields: { Title: 'n2', CategoryRefId: '11' } },
          ],
        }
      }
      if (u.pathname.includes('/lists/NewsCategory/')) {
        return { value: [{ id: '10', fields: { Title: 'Notice' } }, { id: '11', fields: { Title: 'Campaign' } }] }
      }
      if (u.pathname.includes('/lists/Tags/')) return { value: [{ id: '1', fields: { Title: 'a' } }, { id: '2', fields: { Title: 'b' } }] }
      if (decodeURIComponent(u.pathname).includes('/lists/People/')) {
        return { value: [{ id: '5', fields: { Title: 'Person Five', EMail: 'p5@example.com' } }] }
      }
      return { value: [] }
    })
    const res = await engine().query('News' as EntityTypeId, {
      expand: [
        { field: 'CategoryRefId', entity: 'NewsCategory', map: { Title: 'Category' } },
        { field: 'AuthorRefId', entity: 'People', map: { Title: 'AuthorName', EMail: 'AuthorEmail' } },
        { field: 'Tags', entity: 'Tags', map: { Title: 'TagTitles' }, idKey: 'refId' },
      ],
    })
    expect(res.success).toBe(true)
    const [a, b] = res.success ? res.result.items : []
    expect(a).toMatchObject({ Category: 'Notice', AuthorName: 'Person Five', AuthorEmail: 'p5@example.com', TagTitles: ['a', 'b'] })
    expect(b).toMatchObject({ Category: 'Campaign' })
    expect(b && 'AuthorName' in b).toBe(false)
    expect(calls.filter((c) => c.url.includes('/lists/NewsCategory/'))).toHaveLength(1)
  })
})

describe('declared engine: authenticated media', () => {
  it('fetches a declared picture with the token through `via` and binds a blob/data URL', async () => {
    stub((u) => {
      if (u.pathname.startsWith('/v1.0/files/')) return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
      return { value: [{ id: '1', fields: { Image: 'https://files.example.com/stores/dev/Assets/a.png', Other: 'https://x/y.png' } }] }
    })
    const res = await engine().query('News' as EntityTypeId, {})
    const row = res.success ? res.result.items[0]! : {}
    expect(String(row['Image'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(row['Other']).toBe('https://x/y.png')
    const media = calls.find((c) => c.url.includes('/files/'))!
    expect(media.auth).toBe('Bearer tok')
    expect(media.url).toContain('/files/u!aHR0cHM6Ly9maWxlcy5leGFtcGxlLmNvbS9zdG9yZXMvZGV2L0Fzc2V0cy9hLnBuZw/item/content')
  })

  it('with `downloadUrl`, reads the signed address from the item and fetches it without the token', async () => {
    stub((u) => {
      if (u.hostname === 'tenant.example' && u.pathname === '/signed.png') return new Blob([new Uint8Array([9])], { type: 'image/png' })
      if (u.pathname.startsWith('/v1.0/files/') && u.pathname.endsWith('/item')) return { id: 'x', '@api.downloadUrl': 'https://tenant.example/signed.png' }
      return { value: [{ id: '1', fields: { Image: 'https://files.example.com/stores/dev/Assets/a.png' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', downloadUrl: { via: '/files/u!{urlBase64Url}/item', path: ['@api.downloadUrl'] } } }).query('News' as EntityTypeId, {})
    const row = res.success ? res.result.items[0]! : {}
    expect(String(row['Image'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    const signed = calls.find((c) => c.url.startsWith('https://tenant.example/signed.png'))!
    expect(signed.auth).toBeFalsy()
    expect(calls.some((c) => c.url.endsWith('/item/content'))).toBe(false)
  })

  it('with `downloadUrl.thumbnail`, fetches the item\'s thumbnail instead of the file', async () => {
    stub((u) => {
      if (u.hostname === 'tenant.example' && u.pathname === '/thumb.jpg') return new Blob([new Uint8Array([1])], { type: 'image/jpeg' })
      if (u.pathname.startsWith('/v1.0/files/') && u.pathname.includes('/item')) return { id: 'x', thumbs: [{ large: { url: 'https://tenant.example/thumb.jpg' } }], '@api.downloadUrl': 'https://tenant.example/full.png' }
      return { value: [{ id: '1', fields: { Image: 'https://files.example.com/stores/dev/Assets/a.png' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', downloadUrl: DOWNLOAD_WITH_THUMBNAIL } }).query('News' as EntityTypeId, {})
    expect(String(res.success && res.result.items[0]!['Image'])).toMatch(/^(blob:|data:image\/jpeg;base64,)/)
    expect(calls.some((c) => c.url.startsWith('https://tenant.example/full.png'))).toBe(false)
    // the declaration's own lookup, with {size} filled, and nothing the engine added to it
    const lookup = calls.find((c) => c.url.includes('/item?'))!
    expect(lookup.url).toContain('expand=thumbs(select=large)')
    expect(lookup.url).not.toContain('{size}')
  })

  it('with `downloadUrl.thumbnail`, an item with no such rendition is fetched whole from its signed address', async () => {
    stub((u) => {
      if (u.hostname === 'tenant.example' && u.pathname === '/full.png') return new Blob([new Uint8Array([2])], { type: 'image/png' })
      if (u.pathname.startsWith('/v1.0/files/') && u.pathname.includes('/item')) return { id: 'x', thumbs: [], '@api.downloadUrl': 'https://tenant.example/full.png' }
      return { value: [{ id: '1', fields: { Image: 'https://files.example.com/stores/dev/Assets/a.png' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', downloadUrl: DOWNLOAD_WITH_THUMBNAIL } }).query('News' as EntityTypeId, {})
    expect(String(res.success && res.result.items[0]!['Image'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(calls.some((c) => c.url.startsWith('https://tenant.example/full.png'))).toBe(true)
  })

  describe('an API that stopped signing its addresses', () => {
    const REFUSED = 401
    const rows = (n: number) => ({ value: Array.from({ length: n }, (_, i) => ({ id: String(i), fields: { Image: `https://files.example.com/stores/dev/Assets/${i}.png` } })) })
    const picture = () => new Blob([new Uint8Array([1])], { type: 'image/png' })
    const read = async (media: Record<string, unknown>, e = engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', ...media } })) => {
      const res = await e.query('News' as EntityTypeId, {})
      return { e, images: res.success ? res.result.items.map((r) => String(r['Image'])) : [] }
    }
    const isPicture = expect.stringMatching(/^(blob:|data:image\/png;base64,)/)

    it('fetches an address on its own host with the token', async () => {
      stub((u) => {
        if (u.pathname === '/v1.0/streams/7') return picture()
        if (u.pathname.endsWith('/item')) return { '@api.downloadUrl': 'https://api.example.com/v1.0/streams/7' }
        return rows(1)
      })
      expect((await read({ downloadUrl: { via: '/files/u!{urlBase64Url}/item', path: ['@api.downloadUrl'] } })).images).toEqual([isPicture])
      expect(calls.find((c) => c.url.endsWith('/streams/7'))!.auth).toBe('Bearer tok')
      expect(calls.some((c) => c.url.endsWith('/item/content'))).toBe(false)
    })

    it('sends no token to an address on its host outside the base path', async () => {
      stub((u) => {
        if (u.pathname.startsWith('/other/')) return REFUSED
        if (u.pathname.endsWith('/item')) return { '@api.downloadUrl': 'https://api.example.com/other/7' }
        return u.pathname.endsWith('/content') ? picture() : rows(1)
      })
      expect((await read({ downloadUrl: { via: '/files/u!{urlBase64Url}/item', path: ['@api.downloadUrl'] } })).images).toEqual([isPicture])
      expect(calls.find((c) => c.url.includes('/other/7'))!.auth).toBeFalsy()
    })

    it('reads the file with the token when its address is refused, and asks for the next ones so first', async () => {
      stub((u) => {
        if (u.hostname === 'tenant.example') return REFUSED
        if (u.pathname.endsWith('/item')) return { '@api.downloadUrl': 'https://tenant.example/plain' }
        return u.pathname.endsWith('/content') ? picture() : rows(calls.some((c) => c.url.endsWith('/content')) ? 3 : 1)
      })
      const media = { downloadUrl: { via: '/files/u!{urlBase64Url}/item', path: ['@api.downloadUrl'] } }
      const { e, images } = await read(media)
      expect(images).toEqual([isPicture])
      calls.length = 0
      calls.push({ url: '/content' } as never)
      expect((await read(media, e)).images).toEqual([isPicture, isPicture, isPicture])
      expect(calls.filter((c) => c.url.endsWith('/item') || c.url.includes('tenant.example'))).toEqual([])
    })

    it('reads the rendition at `thumbnail.content` when its address is refused, never the whole file', async () => {
      stub((u) => {
        if (u.hostname === 'tenant.example') return REFUSED
        if (u.pathname.endsWith('/renditions/large')) return picture()
        if (u.pathname.endsWith('/item')) return { thumbs: [{ large: { url: 'https://tenant.example/thumb' } }], '@api.downloadUrl': 'https://tenant.example/plain' }
        return u.pathname.endsWith('/content') ? REFUSED : rows(1)
      })
      const thumbnail = { ...DOWNLOAD_WITH_THUMBNAIL.thumbnail, content: '/files/u!{urlBase64Url}/renditions/{size}' }
      expect((await read({ downloadUrl: { ...DOWNLOAD_WITH_THUMBNAIL, thumbnail } })).images).toEqual([isPicture])
      expect(calls.find((c) => c.url.endsWith('/renditions/large'))!.auth).toBe('Bearer tok')
      expect(calls.some((c) => c.url.endsWith('/plain') || c.url.endsWith('/item/content'))).toBe(false)
    })
  })

  it('with `lazy`, leaves a token and fetches the picture only when it is asked for', async () => {
    stub((u) => {
      if (u.pathname.startsWith('/v1.0/files/')) return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
      return { value: [{ id: '1', fields: { Image: 'https://files.example.com/stores/dev/Assets/a.png', Title: 'x' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', lazy: ['Image'] } }).query('News' as EntityTypeId, {})
    const row = res.success ? res.result.items[0]! : {}
    expect(isLazyMedia(row['Image'])).toBe(true)
    expect(calls.some((c) => c.url.includes('/files/'))).toBe(false)
    expect(await loadLazyMedia(String(row['Image']))).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(calls.some((c) => c.url.includes('/files/'))).toBe(true)
  })

  it('without `via`, leaves a picture on another host alone (no token sent there)', async () => {
    stub((u) => (u.hostname === 'api.example.com' && u.pathname.endsWith('/items') ? { value: [{ id: '1', fields: { Image: 'https://cdn.example/a.png' } }] } : {}))
    const res = await engine({ ...API, media: { fields: ['Image'] } }).query('News' as EntityTypeId, {})
    expect(res.success && res.result.items[0]!['Image']).toBe('https://cdn.example/a.png')
    expect(calls.some((c) => c.url.startsWith('https://cdn.example'))).toBe(false)
  })

  it('without `via`, fetches a picture under the declared base path only: elsewhere on the same host is another party', async () => {
    const outside = ['https://api.example.com/other/a.png', '/other/a.png', '/v1.0/../other/a.png', '/v1.0/%2e%2e/other/a.png', '/v1.0evil/a.png', 'https://user:pass@api.example.com/v1.0/a.png']
    const under = 'https://api.example.com/v1.0/pictures/a.png'
    stub((u) => {
      if (u.pathname.endsWith('.png')) return new Blob([new Uint8Array([1])], { type: 'image/png' })
      return { value: [under, ...outside].map((Image, i) => ({ id: String(i), fields: { Image, Files: JSON.stringify([{ url: Image, name: 'a' }]) } })) }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], jsonFields: ['Files'] } }).query('News' as EntityTypeId, {})
    const rows = res.success ? res.result.items : []
    expect(String(rows[0]!['Image'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(rows.slice(1).map((r) => r['Image'])).toEqual(outside)
    expect(rows.slice(1).map((r) => (JSON.parse(String(r['Files'])) as { url: string }[])[0]!.url)).toEqual(outside)
    expect(calls.filter((c) => c.url.endsWith('.png')).map((c) => c.url)).toEqual([under])
  })

  it('fetches no picture whose address hides a dot segment behind an encoded separator, and one whose name holds a slash', async () => {
    const refused = ['..%2fother/a.png', '..%5cother/a.png', '%2e%2e%2fother/a.png', '..%252fother/a.png'].map((p) => `/v1.0/${p}`)
    const fetched = ['/v1.0/items/a%2fb.png', '/v1.0/a..b.png']
    stub((u) => {
      if (u.pathname.endsWith('.png') || u.pathname.startsWith('/v1.0/by/')) return new Blob([new Uint8Array([1])], { type: 'image/png' })
      return { value: [...refused, ...fetched].map((Image, i) => ({ id: String(i), fields: { Image } })) }
    })
    const res = await engine({ ...API, media: { fields: ['Image'] } }).query('News' as EntityTypeId, {})
    expect((res.success ? res.result.items : []).slice(0, 4).map((r) => r['Image'])).toEqual(refused)
    expect(calls.filter((c) => c.url.endsWith('.png')).map((c) => new URL(c.url).pathname)).toEqual(fetched)
    // Nor through `via`, whose path holds the address encoded once more.
    calls.length = 0
    await engine({ ...API, media: { fields: ['Image'], via: '/by/{url}' } }).query('News' as EntityTypeId, {})
    expect(calls.filter((c) => c.url.includes('/v1.0/by/'))).toHaveLength(2)
  })

  it('leaves a value that is not an address, and (with `extensions`) one that is not a picture, without a request', async () => {
    stub((u) => {
      if (u.pathname.startsWith('/v1.0/files/')) return new Blob([new Uint8Array([1])], { type: 'image/png' })
      return { value: [{ id: '1', fields: { webUrl: 'https://files.example.com/stores/dev/Lists/News/DispForm.aspx?ID=1', Image: 'hr-icon', Thumbnail: '850', File: 'https://files.example.com/stores/dev/Lib/a.PNG' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image', 'Thumbnail', 'File', 'webUrl'], via: '/files/u!{urlBase64Url}/item/content', extensions: ['png', 'jpg'] } }).query('News' as EntityTypeId, {})
    const row = res.success ? res.result.items[0]! : {}
    expect(row['Image']).toBe('hr-icon')
    expect(row['Thumbnail']).toBe('850')
    expect(String(row['webUrl'])).toContain('DispForm.aspx')
    expect(String(row['File'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(calls.filter((c) => c.url.includes('/files/'))).toHaveLength(1)
  })

  it('with `rebase`, reads a picture whose stored host is stale from the connection host (path kept)', async () => {
    stub((u) => {
      if (u.pathname.startsWith('/v1.0/files/')) return new Blob([new Uint8Array([1])], { type: 'image/png' })
      return { value: [{ id: '1', fields: { Image: 'http://localhost:3003/stores/dev/Assets/a.png' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', rebase: 'https://{storeHost}' } }).query('News' as EntityTypeId, {})
    expect(String(res.success && res.result.items[0]!['Image'])).toMatch(/^(blob:|data:image\/png;base64,)/)
    const media = calls.find((c) => c.url.includes('/files/'))!
    // base64url of https://files.example.com/stores/dev/Assets/a.png
    expect(media.url).toContain('/files/u!aHR0cHM6Ly9maWxlcy5leGFtcGxlLmNvbS9zdG9yZXMvZGV2L0Fzc2V0cy9hLnBuZw/')
  })
  it('with `via`, a picture the connection cannot fetch is left empty, not as its stale stored address', async () => {
    stub((u) => {
      if (u.pathname.startsWith('/v1.0/files/')) throw new Error('404')
      return { value: [{ id: '1', fields: { Image: 'http://localhost:3003/stores/dev/Assets/gone.png' } }] }
    })
    const res = await engine({ ...API, media: { fields: ['Image'], via: '/files/u!{urlBase64Url}/item/content', rebase: 'https://{storeHost}' } }).query('News' as EntityTypeId, {})
    expect(res.success && res.result.items[0]!['Image']).toBe('')
  })
})

describe('a declared search (POST with a query body)', () => {
  const SEARCH: EngineDeclaration = {
    host: 'api.example.com/v1.0',
    path: '/search/query',
    auth: { type: 'bearer' },
    read: { items: 'value', id: 'id' },
    search: {
      method: 'POST',
      path: '/search/query',
      body: { requests: [{ entityTypes: ['listItem'], query: { queryString: '{q} path:"https://{storeHost}{storePath}"' }, from: '{from}', size: '{size}' }] },
      items: 'value.0.hitsContainers.0.hits',
      map: { id: 'resource.fields.listItemId', title: 'resource.fields.title' },
      more: 'value.0.hitsContainers.0.moreResultsAvailable',
      pageSize: 2,
      maxPages: 3,
    },
  }
  const hit = (n: number) => ({ resource: { fields: { listItemId: String(n), title: `T${n}` } } })

  it('posts the body with the text bound, numbers kept as numbers, and reads the rows by map', async () => {
    stub(() => ({ value: [{ hitsContainers: [{ hits: [hit(1), hit(2)], moreResultsAvailable: false }] }] }))
    const res = await engine(SEARCH).query('hits' as EntityTypeId, { search: 'Super "x"', pagination: { limit: 10 } })
    expect(res.success && res.result.items).toEqual([{ id: '1', title: 'T1' }, { id: '2', title: 'T2' }])
    const call = calls.find((c) => c.method === 'POST')!
    expect(call.url).toBe('https://api.example.com/v1.0/search/query')
    expect(call.auth).toBe('Bearer tok')
    const sent = JSON.parse(call.body!).requests[0]
    expect(sent.query.queryString).toBe('Super  x path:"https://files.example.com/stores/dev"')
    expect(sent.from).toBe(0)
    expect(sent.size).toBe(2)
  })

  it('pages with from while more hits exist, up to the limit', async () => {
    let n = 0
    stub(() => {
      n++
      return { value: [{ hitsContainers: [{ hits: [hit(n * 2 - 1), hit(n * 2)], moreResultsAvailable: true }] }] }
    })
    const res = await engine(SEARCH).query('hits' as EntityTypeId, { search: 'a', pagination: { limit: 3 } })
    expect(res.success && res.result.items.map((i) => i['id'])).toEqual(['1', '2', '3'])
    expect(res.success && res.result.hasMore).toBe(true)
    const froms = calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body!).requests[0].from)
    expect(froms).toEqual([0, 2])
  })

  it('sends nothing for an empty text', async () => {
    stub(() => ({}))
    const res = await engine(SEARCH).query('hits' as EntityTypeId, { search: '  ' })
    expect(res.success && res.result.items).toEqual([])
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })
})

describe('declared upload: a path per entity type', () => {
  const UP: EngineDeclaration = { ...API, write: { ...API.write!, upload: { path: '/sites/{siteId}/drive/root:/Files/{name}:/content', paths: { Ads: '/sites/{siteId}/drive/root:/Ads/{name}:/content' }, field: 'FilesJson', maxBytes: 1000, query: '@api.conflictBehavior=rename', response: { address: 'webUrl' }, pictureValue: PICTURE_VALUE } } }
  const file = new File(['abc'], 'a b.png', { type: 'image/png' })
  const route: Route = (u, init) => {
    if (init?.method === 'PUT') return { id: 'f1', name: 'a b.png', webUrl: 'https://files.example.com/stores/dev/Shared%20Documents/x/a%20b.png' }
    return { id: '7', fields: {} }
  }
  it('stores the files of an entity type that has its own path there, any other under path', async () => {
    stub(route)
    await engine(UP).create('Ads' as EntityTypeId, { Title: 't', $files: [file] })
    await engine(UP).create('Other' as EntityTypeId, { Title: 't', $files: [file] })
    const puts = calls.filter((c) => c.method === 'PUT').map((c) => new URL(c.url).pathname)
    expect(puts[0]).toContain('/drive/root:/Ads/a%20b.png:/content')
    expect(puts[1]).toContain('/drive/root:/Files/a%20b.png:/content')
  })

  it('offers {entityType} in an upload path, URL-encoded as one segment like {name}', async () => {
    stub(route)
    const T: EngineDeclaration = { ...API, write: { ...API.write!, upload: { path: '/sites/{siteId}/drive/root:/Media/{entityType}/{name}:/content', paths: { 'Ads': '/sites/{siteId}/drive/root:/Ads/{entityType}/{name}:/content' }, field: 'FilesJson', maxBytes: 1000, response: { address: 'webUrl' }, pictureValue: PICTURE_VALUE } } }
    await engine(T).create('Ads' as EntityTypeId, { Title: 't', $files: [file] })
    await engine(T).create('Team News' as EntityTypeId, { Title: 't', $files: [file] })
    const puts = calls.filter((c) => c.method === 'PUT').map((c) => new URL(c.url).pathname)
    expect(puts[0]).toContain('/drive/root:/Ads/Ads/a%20b.png:/content')
    expect(puts[1]).toContain('/drive/root:/Media/Team%20News/a%20b.png:/content')
  })

  it('a change that names the list keeps only held entries, as stored (not as the page saw them), and adds new files', async () => {
    const held = [{ url: '/stores/dev/Shared Documents/Ads/one.png', name: 'one.png', type: 'image', id: 'A' }, { url: '/stores/dev/Shared Documents/Ads/two.png', name: 'two.png', type: 'image', id: 'B' }]
    stub((u, init) => {
      if (init?.method === 'PUT') return { id: 'C', name: 'new.png', webUrl: 'https://files.example.com/stores/dev/Shared%20Documents/Ads/new.png' }
      if (init?.method === 'PATCH') return {}
      return { id: '7', fields: { FilesJson: JSON.stringify(held) } }
    })
    const seen = JSON.stringify([{ url: 'blob:x', name: 'two.png', type: 'image', id: 'B' }, { url: 'blob:y', name: 'ghost.png', id: 'Z' }])
    const res = await engine(UP).update('Ads' as EntityTypeId, '7' as never, { Title: 't', FilesJson: seen, $files: [new File(['abc'], 'new.png', { type: 'image/png' })] })
    expect(res.success).toBe(true)
    const body = JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!)
    const list = JSON.parse(body.FilesJson)
    expect(list.map((e: { id: string }) => e.id)).toEqual(['B', 'C'])
    expect(list[0].url).toBe('/stores/dev/Shared Documents/Ads/two.png')
  })
})

describe('declared upload: a bound path segment cannot climb', () => {
  const T: EngineDeclaration = { ...API, write: { ...API.write!, upload: { path: '/sites/{siteId}/drive/root:/Media/{entityType}/{name}:/content', field: 'FilesJson', maxBytes: 1000, response: { address: 'webUrl' }, pictureValue: PICTURE_VALUE } } }
  const route: Route = (u, init) => {
    if (init?.method === 'PUT') return { id: 'f1', name: 'a.png', webUrl: 'https://files.example.com/stores/dev/Shared%20Documents/x/a.png' }
    return { id: '7', fields: {} }
  }
  const puts = (): string[] => calls.filter((c) => c.method === 'PUT').map((c) => c.url)

  it.each(['..', '.', '', 'a/b', 'a\\b', 'a\u0001b'])('refuses the entity type %j and sends no upload', async (type) => {
    stub(route)
    const res = await engine(T).create(type as EntityTypeId, { Title: 't', $files: [new File(['abc'], 'a.png', { type: 'image/png' })] })
    expect(res.success).toBe(false)
    expect(JSON.stringify(res)).toContain('UPLOAD_FAILED: unsafe name')
    expect(puts()).toHaveLength(0)
  })

  it('a file named .. or . or with a slash never becomes a path segment', async () => {
    stub(route)
    for (const n of ['..', '.', '../x', 'a/b.png']) await engine(T).create('Ads' as EntityTypeId, { Title: 't', $files: [new File(['abc'], n, { type: 'image/png' })] })
    for (const url of puts()) {
      const segs = new URL(url).pathname.split('/')
      expect(segs).not.toContain('..')
      expect(segs).not.toContain('.')
      expect(segs.slice(-2)[0]).not.toContain('/')
    }
  })

  it('an encoded dot (%2e%2e) is refused: a server that decodes twice would climb', async () => {
    stub(route)
    const res = await engine(T).create('%2e%2e' as EntityTypeId, { Title: 't', $files: [new File(['abc'], 'a.png', { type: 'image/png' })] })
    expect(res.success).toBe(false)
    expect(puts()).toHaveLength(0)
  })

  it.each(['..%2f..%2fother', '..%25%32%66other', '..;/other'])('a pre-flight that answers %j is followed by no request with a token', async (id) => {
    const answer = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET', headers: {}, auth: (init?.headers as Record<string, string> | undefined)?.['Authorization'] ?? '' })
      return { ok: true, status: 200, json: async () => ({ id, value: [] }) } as unknown as Response
    })
    vi.stubGlobal('fetch', answer)
    const file = new File(['abc'], 'a.png', { type: 'image/png' })
    const News = 'News' as EntityTypeId
    for (const ask of [
      () => engine(T).query(News, {}),
      () => engine(T).read(News, '1' as never),
      () => engine(T).create(News, { Title: 't' }),
      () => engine(T).create(News, { Title: 't', $files: [file] }),
      () => engine(T).update(News, '1' as never, { Title: 't' }),
      () => engine(T).delete(News, '1' as never),
    ]) {
      const res = await ask().catch(() => ({ success: false }))
      expect(res.success).toBe(false)
    }
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter((c) => !c.url.endsWith(':/stores/dev'))).toEqual([])
  })

  it('a pre-flight answer of several ids joined by commas is used as it came', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push({ url: String(url), method: 'GET', headers: {} })
      return { ok: true, status: 200, json: async () => ({ id: 'host.example,0a1b,2c3d', value: [] }) } as unknown as Response
    }))
    expect((await engine(T).query('News' as EntityTypeId, {})).success).toBe(true)
    expect(calls.some((c) => c.url.includes('/sites/host.example,0a1b,2c3d/lists/News/items'))).toBe(true)
  })

  it('refuses an id of .. in an update and sends nothing', async () => {
    stub(route)
    const res = await engine(T).update('Ads' as EntityTypeId, '..' as never, { Title: 't' })
    expect(res.success).toBe(false)
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })

  it('a normal type and name still upload', async () => {
    stub(route)
    await engine(T).create('Team News' as EntityTypeId, { Title: 't', $files: [new File(['abc'], 'a b.png', { type: 'image/png' })] })
    expect(new URL(puts()[0]!).pathname).toContain('/Media/Team%20News/a%20b.png:/content')
  })
})

describe('declared upload: picture columns ($images + $imageFields)', () => {
  const UP: EngineDeclaration = { ...API, write: { ...API.write!, upload: { path: '/sites/{siteId}/drive/root:/Files/{name}:/content', field: 'FilesJson', maxBytes: 1000, query: '@api.conflictBehavior=rename', response: { address: 'webUrl' }, pictureValue: PICTURE_VALUE } } }
  const route: Route = (u, init) => {
    if (init?.method === 'PUT') return { id: 'f1', name: 'a.png', webUrl: 'https://files.example.com/stores/dev/Shared%20Documents/Files/a.png' }
    return { id: '7', fields: {} }
  }
  it('stores the picture and writes the host picture value into the named column, not into the list field', async () => {
    stub(route)
    await engine(UP).create('News' as EntityTypeId, { Title: 't', $images: [new File(['abc'], 'a.png', { type: 'image/png' })], $imageFields: ['Image'], $imageAlts: ['Meeting room'] })
    const post = JSON.parse(calls.find((c) => c.method === 'POST')!.body!)
    expect(JSON.parse(post.fields.Image)).toEqual({ fileName: 'a.png', serverUrl: 'https://files.example.com', serverRelativeUrl: '/stores/dev/Shared Documents/Files/a.png', altText: 'Meeting room' })
    expect(post.fields.FilesJson).toBeUndefined()
  })
  it('adds the declared query to the PUT address and leaves the alt key out when no alt text is given', async () => {
    stub(route)
    await engine(UP).create('News' as EntityTypeId, { Title: 't', $images: [new File(['abc'], 'a.png', { type: 'image/png' })], $imageFields: ['Image'] })
    expect(calls.find((c) => c.method === 'PUT')!.url).toMatch(/:\/content\?@api\.conflictBehavior=rename$/)
    const post = JSON.parse(calls.find((c) => c.method === 'POST')!.body!)
    expect(JSON.parse(post.fields.Image)).toEqual({ fileName: 'a.png', serverUrl: 'https://files.example.com', serverRelativeUrl: '/stores/dev/Shared Documents/Files/a.png' })
  })
  it('refuses picture columns when the declaration builds no picture value, and sends nothing', async () => {
    stub(route)
    const { pictureValue: _unused, ...upload } = UP.write!.upload!
    const res = await engine({ ...UP, write: { ...UP.write!, upload } }).create('News' as EntityTypeId, { Title: 't', $images: [new File(['abc'], 'a.png')], $imageFields: ['Image'] })
    expect(res.success).toBe(false)
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })
  it('refuses lists of different length', async () => {
    stub(route)
    const res = await engine(UP).create('News' as EntityTypeId, { Title: 't', $images: [new File(['abc'], 'a.png')], $imageFields: [] })
    expect(res.success).toBe(false)
  })
})

describe('a declared search whose text is a JSON object', () => {
  const SCHED: EngineDeclaration = {
    host: 'api.example.com/v1.0',
    path: '/me/{entityType}',
    auth: { type: 'bearer' },
    read: { items: 'value', id: 'id' },
    search: {
      method: 'POST',
      path: '/me/calendar/getSchedule',
      body: { schedules: '{rooms}', startTime: { dateTime: '{day}T08:00:00', timeZone: 'UTC' }, availabilityViewInterval: '{step}' },
      items: 'value',
      map: { id: 'scheduleId', view: 'availabilityView' },
    },
  }
  it('binds each key: a lone {key} keeps its JSON type, an embedded one its text; quotes survive', async () => {
    stub(() => ({ value: [{ scheduleId: 'a@x.y', availabilityView: '0020' }] }))
    const res = await engine(SCHED).query('sched' as EntityTypeId, { search: '{"rooms":["a@x.y"],"day":"2026-12-10","step":30}' })
    expect(res.success && res.result.items).toEqual([{ id: 'a@x.y', view: '0020' }])
    const sent = JSON.parse(calls.find((c) => c.method === 'POST')!.body!)
    expect(sent.schedules).toEqual(['a@x.y'])
    expect(sent.startTime.dateTime).toBe('2026-12-10T08:00:00')
    expect(sent.availabilityViewInterval).toBe(30)
  })
})

describe('search args cannot override the declaration', () => {
  const decl = (args?: string[]): EngineDeclaration => ({
    host: 'api.example.com/v1.0',
    path: '/me/{entityType}',
    auth: { type: 'bearer' },
    read: { items: 'value', id: 'id' },
    search: {
      method: 'POST',
      path: '/search/query',
      body: { query: { queryString: '{q} path:"https://{storeHost}"' }, from: '{from}', size: '{size}', who: '{who}', label: 'x:{who}', site: '{storeHost}', host: '{storeHost}' },
      items: 'value',
      map: { id: 'id' },
      ...(args ? { args } : {}),
    },
  })
  const sentBody = async (d: EngineDeclaration, text: string): Promise<Record<string, any>> => {
    stub(() => ({ value: [] }))
    await engine(d).query('s' as EntityTypeId, { search: text })
    return JSON.parse(calls.filter((c) => c.method === 'POST').pop()!.body!)
  }
  it('q, from, size and bound keys keep their values', async () => {
    const sent = await sentBody(decl(), '{"q":"EVIL","from":99,"size":9999,"storeHost":"evil.test","who":"me"}')
    expect(sent.from).toBe(0)
    expect(sent.size).toBe(25)
    expect(sent.site).toBe('files.example.com')
    expect(sent.query.queryString).toBe(' path:"https://files.example.com"')
    expect(sent.who).toBe('me')
  })
  it('keys outside the allow-list are dropped', async () => {
    const sent = await sentBody(decl(['who']), '{"who":"me","label":"x","other":"y"}')
    expect(sent.who).toBe('me')
    const none = await sentBody(decl(['other']), '{"who":"me"}')
    expect(none.who).toBe('{who}')
  })
  it('a quote or backslash in a partial string cannot break out, and a whole value is type checked', async () => {
    const sent = await sentBody(decl(), '{"who":"a\\"},\\"x\\":{\\"y"}')
    expect(sent.label.includes(String.fromCharCode(34)) || sent.label.includes(String.fromCharCode(92))).toBe(false)
    expect(Object.keys(sent)).not.toContain('x')
    const obj = await sentBody(decl(), '{"who":{"a":1}}')
    expect(obj.who).toBe('')
  })
})

describe('derived media cannot leave its path or origin', () => {
  const derived = async (id: string): Promise<{ urls: string[]; photo: unknown }> => {
    stub((u) => {
      if (u.pathname.includes('/photo/')) return new Blob([new Uint8Array([1])], { type: 'image/jpeg' })
      return { value: [{ id }] }
    })
    const decl: EngineDeclaration = { host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id' }, media: { derived: [{ field: 'photo', path: '/users/{id}/photo/$value' }] } }
    const res = await engine(decl).query('users' as EntityTypeId, {})
    return { urls: calls.map((c) => c.url).filter((u) => u.includes('photo')), photo: res.success ? res.result.items[0]!['photo'] : undefined }
  }
  for (const bad of ['..', '.', '%2e%2e', '%2E%2E', 'a/b', 'a\b', 'https://evil.test/x', '%2fetc']) {
    it(`makes no request for ${bad}`, async () => {
      const r = await derived(bad)
      expect(r.urls).toEqual([])
      expect(r.photo).toBe('')
    })
  }
  it('still fetches an ordinary key', async () => {
    const r = await derived('u1')
    expect(r.urls).toHaveLength(1)
  })
})

describe('declared engine: derived media (a picture served by the row key)', () => {
  it('binds a blob/data URL from a path filled with the row key, and an empty value when the API has none', async () => {
    stub((u) => {
      if (u.pathname === '/v1.0/users/u1/photo/$value') return new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' })
      if (u.pathname.endsWith('/photo/$value')) throw new Error('404')
      return { value: [{ id: 'u1' }, { id: 'u2' }] }
    })
    const decl: EngineDeclaration = { host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id' }, media: { derived: [{ field: 'photo', path: '/users/{id}/photo/$value' }] } }
    const res = await engine(decl).query('users' as EntityTypeId, {})
    const rows = res.success ? res.result.items : []
    expect(String(rows[0]!['photo'])).toMatch(/^(blob:|data:image\/jpeg;base64,)/)
    expect(rows[1]!['photo']).toBe('')
    expect(calls.find((c) => c.url.includes('/users/u1/photo'))!.auth).toBe('Bearer tok')
  })
})

describe('declared engine: read.rename (a nested key with dots or an @)', () => {
  it('reads a row key from a path of segments', async () => {
    stub(() => ({ value: [{ id: '1', item: { size: 3, '@api.downloadUrl': 'https://dl/abc' } }] }))
    const decl: EngineDeclaration = { host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id', rename: { downloadUrl: ['item', '@api.downloadUrl'] } } }
    const res = await engine(decl).query('x' as EntityTypeId, {})
    expect(res.success && res.result.items[0]!['downloadUrl']).toBe('https://dl/abc')
  })
})

describe('declared engine: lazy derived media and enrich', () => {
  it('a lazy derived picture is a token until loadLazyMedia asks; a 404 is asked once', async () => {
    const { loadLazyMedia, isLazyMedia } = await import('../lazy-media.js')
    stub((u) => {
      if (u.pathname === '/v1.0/users/u1/photo/$value') return new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' })
      if (u.pathname.endsWith('/photo/$value')) throw new Error('404')
      return { value: [{ id: 'u1' }, { id: 'u2' }] }
    })
    const decl: EngineDeclaration = { host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id' }, media: { derived: [{ field: 'photo', path: '/users/{id}/photo/$value', lazy: true }] } }
    const res = await engine(decl).query('users' as EntityTypeId, {})
    const rows = res.success ? res.result.items : []
    expect(isLazyMedia(rows[0]!['photo'])).toBe(true)
    expect(calls.some((c) => c.url.includes('/photo/'))).toBe(false)
    expect(String(await loadLazyMedia(String(rows[0]!['photo'])))).toMatch(/^(blob:|data:image\/jpeg;base64,)/)
    expect(await loadLazyMedia(String(rows[1]!['photo']))).toBe('')
    await loadLazyMedia(String(rows[1]!['photo']))
    expect(calls.filter((c) => c.url.includes('/users/u2/photo')).length).toBe(1)
    expect(await loadLazyMedia('blob:x')).toBe('blob:x')
  })

  it('enrich reads one field per row in batches of the declared size, only for rows passing when', async () => {
    stub((u, init) => {
      if (u.pathname === '/v1.0/$batch') {
        const reqs = (JSON.parse(String(init?.body)) as { requests: { id: string; url: string }[] }).requests
        return { responses: reqs.map((r) => ({ id: r.id, status: r.url.includes('/u2') ? 404 : 200, body: { birthday: r.url.includes('/u1') ? '2000-05-17T00:00:00Z' : '' } })) }
      }
      return { value: [{ id: 'u1', on: true }, { id: 'u2', on: true }, { id: 'u3', on: false }] }
    })
    const decl: EngineDeclaration = { host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id', flatten: '*' }, enrich: { path: '/users/{id}?$select=birthday', fields: ['birthday'], when: { field: 'on', equals: true }, batch: { path: '/$batch', size: 1 } } }
    const res = await engine(decl).query('users' as EntityTypeId, {})
    const rows = res.success ? res.result.items : []
    expect(rows[0]!['birthday']).toBe('2000-05-17T00:00:00Z')
    expect(rows[1]!['birthday']).toBe('')
    expect(rows[2]!['birthday']).toBeUndefined()
    expect(calls.filter((c) => c.url.endsWith('/$batch')).length).toBe(2)
    await engine(decl).query('users' as EntityTypeId, {})
  })
})

describe('OData mapping table: every operator, as the API is asked', () => {
  const full = { ...API.query, filter: { dialect: 'odata' as const, operators: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'startsWith'] as never } }
  const one = (field: string, operator: string, value: unknown) =>
    planDeclaredQuery(full as never, { filter: { field, operator, value } as never }).params['$filter']

  it.each([
    ['Title', 'eq', 'a', "fields/Title eq 'a'"],
    ['Title', 'neq', 'a', "fields/Title ne 'a'"],
    ['Score', 'gt', 3, 'fields/Score gt 3'],
    ['Score', 'gte', 3, 'fields/Score ge 3'],
    ['Score', 'lt', 3, 'fields/Score lt 3'],
    ['Score', 'lte', 3, 'fields/Score le 3'],
    ['Date', 'gte', '2026-12-10T00:00:00Z', "fields/Date ge '2026-12-10T00:00:00Z'"],
    ['IsActive', 'eq', true, 'fields/IsActive eq true'],
    ['IsActive', 'eq', false, 'fields/IsActive eq false'],
    ['CategoryRefId', 'eq', 5, 'fields/CategoryRefId eq 5'],
    ['PublishingDate', 'eq', null, 'fields/PublishingDate eq null'],
    ['Title', 'startsWith', 'ab', "startswith(fields/Title,'ab')"],
    ['ItemId', 'in', ['1', '2', '3'], "(fields/ItemId eq '1' or fields/ItemId eq '2' or fields/ItemId eq '3')"],
    ['ItemId', 'in', ['1'], "fields/ItemId eq '1'"],
  ])('%s %s -> %s', (field, operator, value, expected) => {
    expect(one(field, operator, value as never)).toBe(expected)
  })

  it('`contains` is not an API operator: it stays in the browser and says so', () => {
    const plan = planDeclaredQuery(full as never, { filter: { field: 'Title', operator: 'contains', value: 'x' } })
    expect(plan.params['$filter']).toBeUndefined()
    expect(plan.clientSide.join(' ')).toContain('Title contains')
  })

  it('writes the active + publish-window filter of a module, in one $filter, with $orderby and $top', () => {
    const plan = planDeclaredQuery(full as never, {
      filter: {
        field: 'IsActive',
        operator: 'eq',
        value: true,
        and: [
          { or: [{ field: 'PublishingDate', operator: 'eq', value: null }, { field: 'PublishingDate', operator: 'lte', value: '2026-12-10T23:59:59Z' }] },
          { or: [{ field: 'LastReadDate', operator: 'eq', value: null }, { field: 'LastReadDate', operator: 'gte', value: '2026-12-10' }] },
        ],
      },
      sort: [{ field: 'Date', direction: 'desc' }],
      pagination: { offset: 0, limit: 8 },
    })
    expect(plan.params['$filter']).toBe(
      "(fields/IsActive eq true) and (fields/PublishingDate eq null or fields/PublishingDate le '2026-12-10T23:59:59Z') and (fields/LastReadDate eq null or fields/LastReadDate ge '2026-12-10')"
    )
    expect(plan.params['$orderby']).toBe('fields/Date desc')
    expect(plan.params['$top']).toBe('8')
    expect(plan.clientSide).toEqual([])
    expect([...plan.fieldsUsed].sort()).toEqual(['Date', 'IsActive', 'LastReadDate', 'PublishingDate'])
  })

  it('numeric booleans when the host wants 1 / 0', () => {
    const q = { ...full, filter: { ...full.filter, booleans: 'numeric' as const } }
    expect(planDeclaredQuery(q as never, { filter: { field: 'IsActive', operator: 'eq', value: true } }).params['$filter']).toBe('fields/IsActive eq 1')
  })

  it('an `in` list over maxIn is not sent (the browser applies it) and says so', () => {
    const q = { ...full, filter: { ...full.filter, maxIn: 3 } }
    const plan = planDeclaredQuery(q as never, { filter: { field: 'ItemId', operator: 'in', value: ['1', '2', '3', '4'] } })
    expect(plan.params['$filter']).toBeUndefined()
    expect(plan.clientSide.join(' ')).toContain('over 3')
  })

  it('an `in` of nothing matches nothing', () => {
    expect(planDeclaredQuery(full as never, { filter: { field: 'ItemId', operator: 'in', value: [] } }).matchesNothing).toBe(true)
    expect(planDeclaredQuery(full as never, { filter: { field: 'ItemId', operator: 'in', value: ['1'] } }).matchesNothing).toBe(false)
  })

  it('select asks for the named columns only', () => {
    const q = { ...full, select: { param: 'expand', value: 'fields($select={fields})' } }
    const plan = planDeclaredQuery(q as never, { select: ['Title', 'Date', 'CategoryRefId'] })
    expect(plan.params).toEqual({ expand: 'fields($select=Title,Date,CategoryRefId)' })
  })

  it('a query that says nothing about select leaves the fixed expand alone', () => {
    const q = { ...full, select: { param: 'expand', value: 'fields($select={fields})' } }
    expect(planDeclaredQuery(q as never, { pagination: { offset: 0, limit: 3 } }).params['expand']).toBeUndefined()
  })
})

describe('declared engine: indexed and non-indexed reads', () => {
  const NI: EngineDeclaration = {
    ...API,
    query: {
      ...API.query!,
      select: { param: 'expand', value: 'fields($select={fields})' },
      filter: { dialect: 'odata' },
      headers: undefined,
      nonIndexed: { headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' }, fields: { UserLikes: ['ItemId'], '*': ['Note'] } },
    } as never,
  }
  const listAnswer = () => stub((u) => (u.pathname.endsWith('/items') ? { value: [{ id: '1', fields: { Title: 't' } }] } : {}))
  const reads = () => calls.filter((c) => c.url.includes('/items'))

  it('sends no Prefer header by default, for an indexed filter', async () => {
    listAnswer()
    await engine(NI).query('News' as EntityTypeId, { filter: { field: 'IsActive', operator: 'eq', value: true } })
    expect(reads()[0]!.headers['Prefer']).toBeUndefined()
  })

  it('sends Prefer only when the filter names a column the declaration lists as non-indexed, and warns in development', async () => {
    listAnswer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await engine(NI).query('UserLikes' as EntityTypeId, { filter: { field: 'ItemId', operator: 'eq', value: '7' } })
    expect(reads()[0]!.headers['Prefer']).toBe('HonorNonIndexedQueriesWarningMayFailRandomly')
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('non-indexed column(s) ItemId')
    warn.mockRestore()
  })

  it('a `*` entry applies to every entity type; a column of another type does not', async () => {
    listAnswer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await engine(NI).query('News' as EntityTypeId, { sort: [{ field: 'Note', direction: 'asc' }] })
    await engine(NI).query('News' as EntityTypeId, { filter: { field: 'ItemId', operator: 'eq', value: '7' } })
    expect(reads()[0]!.headers['Prefer']).toBe('HonorNonIndexedQueriesWarningMayFailRandomly')
    expect(reads()[1]!.headers['Prefer']).toBeUndefined()
    warn.mockRestore()
  })

  it('asks for the selected columns only', async () => {
    listAnswer()
    await engine(NI).query('News' as EntityTypeId, { select: ['Title', 'Date'], pagination: { offset: 0, limit: 5 } })
    const u = new URL(reads()[0]!.url)
    expect(u.searchParams.get('expand')).toBe('fields($select=Title,Date)')
    expect(u.searchParams.get('$top')).toBe('5')
  })

  it('reads nothing for an `in` of nothing', async () => {
    listAnswer()
    const res = await engine(NI).query('UserLikes' as EntityTypeId, { filter: { field: 'ItemId', operator: 'in', value: [] } })
    expect(res.success && res.result.items).toEqual([])
    expect(reads()).toHaveLength(0)
  })

  it('warns once, in development, when part of a query stays in the browser', async () => {
    listAnswer()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const eng = engine(NI)
    await eng.query('News' as EntityTypeId, { filter: { field: 'Title', operator: 'contains', value: 'x' } })
    await eng.query('News' as EntityTypeId, { filter: { field: 'Title', operator: 'contains', value: 'x' } })
    const mine = warn.mock.calls.filter((c) => String(c[0]).includes('applied in the browser'))
    expect(mine).toHaveLength(1)
    expect(String(mine[0]![0])).toContain('Title contains')
    warn.mockRestore()
  })

  it('stops at the page cap and warns that rows were left', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stub(() => ({ value: [{ id: String(Math.random()), fields: {} }], '@odata.nextLink': 'https://api.example.com/v1.0/next' }))
    const res = await engine(NI).query('News' as EntityTypeId, {})
    expect(calls.filter((c) => c.url.includes('/items') || c.url.includes('/next'))).toHaveLength(3)
    expect(res.success && res.result.hasMore).toBe(true)
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('3-page cap')
    warn.mockRestore()
  })

  it('an absent column and a null are the same empty: `eq null` keeps a row the host sent without it', async () => {
    stub(() => ({ value: [{ id: '1', fields: { Title: 'a' } }, { id: '2', fields: { Title: 'b', PublishingDate: '2999-01-01T00:00:00Z' } }] }))
    // An API that takes no `eq`: the browser applies it.
    const here = { ...NI, query: { ...NI.query!, filter: { dialect: 'odata', operators: ['gt'] } } } as never
    const res = await engine(here).query('News' as EntityTypeId, { filter: { field: 'PublishingDate', operator: 'eq', value: null } })
    expect(res.success && res.result.items.map((r) => r['id'])).toEqual(['1'])
  })
})

describe('declared engine: a record by its address (recordKey)', () => {
  const RK: EngineDeclaration = { ...API, query: { ...API.query!, filter: { dialect: 'odata' }, recordKey: 'id' } as never }

  it('plans the record id from `id eq v`, at the top or in an AND', () => {
    expect(planDeclaredQuery(RK.query, { filter: { field: 'id', operator: 'eq', value: '7' } }).recordId).toBe('7')
    expect(planDeclaredQuery(RK.query, { filter: { field: 'IsActive', operator: 'eq', value: true, and: [{ field: 'id', operator: 'eq', value: 9 }] } }).recordId).toBe('9')
    expect(planDeclaredQuery(RK.query, { filter: { field: 'Title', operator: 'eq', value: 'x' } }).recordId).toBeUndefined()
  })

  it('reads ONE record (GET <collection>/<id>), never the collection', async () => {
    stub((u) => (u.pathname.endsWith('/items/7') ? { id: '7', fields: { Title: 'seven' } } : {}))
    const res = await engine(RK).query('News' as EntityTypeId, { filter: { field: 'id', operator: 'eq', value: '7' } })
    expect(res.success && res.result.items.map((r) => r['Title'])).toEqual(['seven'])
    const reads = calls.filter((c) => c.url.includes('/items'))
    expect(reads).toHaveLength(1)
    expect(new URL(reads[0]!.url).pathname.endsWith('/items/7')).toBe(true)
  })

  it('a record that is not there is no row', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith(':/stores/dev') ? ({ ok: true, status: 200, json: async () => ({ id: 's' }) } as unknown as Response) : ({ ok: false, status: 404, statusText: 'Not Found', headers: new Headers(), text: async () => '{"error":{"code":"itemNotFound"}}', json: async () => ({ error: { code: 'itemNotFound', message: 'Item not found' } }) } as unknown as Response))))
    const res = await engine(RK).query('News' as EntityTypeId, { filter: { field: 'id', operator: 'eq', value: '99' } })
    expect(res.success && res.result.items).toEqual([])
  })

  it('joins lookups by reading the few records they point at, not the target list', async () => {
    stub((u) => {
      if (u.pathname.endsWith('/lists/News/items')) return { value: [{ id: '1', fields: { CategoryRefId: '3' } }, { id: '2', fields: { CategoryRefId: '3' } }] }
      if (u.pathname.endsWith('/lists/Cat/items/3')) return { id: '3', fields: { Title: 'Genel' } }
      return {}
    })
    const res = await engine(RK).query('News' as EntityTypeId, { expand: [{ field: 'CategoryRefId', entity: 'Cat', map: { Title: 'CategoryTitle' } }] })
    expect(res.success && res.result.items.map((r) => r['CategoryTitle'])).toEqual(['Genel', 'Genel'])
    expect(calls.filter((c) => new URL(c.url).pathname.endsWith('/lists/Cat/items'))).toHaveLength(0)
    expect(calls.filter((c) => c.url.includes('/lists/Cat/items/3'))).toHaveLength(1)
  })
})

describe('numeric fields and field names', () => {
  const q = { ...API.query!, filter: { dialect: 'odata' as const, numeric: ['*RefId', 'id'] }, fieldMap: { id: 'fields/ID' } } as never
  it('writes number-looking text as a number for a listed field only', () => {
    expect(planDeclaredQuery(q, { filter: { field: 'EventRefId', operator: 'eq', value: '5' } }).params['$filter']).toBe('fields/EventRefId eq 5')
    expect(planDeclaredQuery(q, { filter: { field: 'Title', operator: 'eq', value: '5' } }).params['$filter']).toBe("fields/Title eq '5'")
    expect(planDeclaredQuery(q, { filter: { field: 'EventRefId', operator: 'in', value: ['1', '2'] } }).params['$filter']).toBe('(fields/EventRefId eq 1 or fields/EventRefId eq 2)')
  })
  it('a fieldMap entry names a field its own way', () => {
    expect(planDeclaredQuery(q, { filter: { field: 'id', operator: 'in', value: ['3', '4'] } }).params['$filter']).toBe('(fields/ID eq 3 or fields/ID eq 4)')
  })
})

describe('a value bound into a URL inside a JSON body is one path segment, or nothing is sent', () => {
  const batchDecl = (url: string): EngineDeclaration => ({
    host: 'api.example.com/v1.0',
    path: '/me/{entityType}',
    auth: { type: 'bearer' },
    read: { items: 'value', id: 'id' },
    search: {
      method: 'POST',
      path: '/$batch',
      body: { requests: [{ id: '1', method: 'GET', url }] },
      items: 'value',
      map: { id: 'id' },
    },
  })
  const ask = async (decl: EngineDeclaration, args: Record<string, unknown>) => {
    calls.length = 0
    stub(() => ({ value: [] }))
    const res = await engine(decl).query('s' as EntityTypeId, { search: JSON.stringify(args) })
    return { res, posts: calls.filter((c) => c.method === 'POST') }
  }
  const sub = async (who: unknown): Promise<string | undefined> => {
    const { posts } = await ask(batchDecl('/users/{who}/calendar'), { who })
    return posts[0] ? (JSON.parse(posts[0].body!) as { requests: { url: string }[] }).requests[0]!.url : undefined
  }

  const hostile = ['a\\/b', 'a\\\\b', '..', '.', '%2f', '%2F', '%252f', 'a?b', 'a#b', 'a/b', 'a b', 'a\nb', '\u002f', '/etc', 'https://evil.test/x']
  for (const bad of hostile) {
    it(`sends nothing for ${JSON.stringify(bad)} in a path position, and says why`, async () => {
      const { res, posts } = await ask(batchDecl('/users/{who}/calendar'), { who: bad })
      expect(posts).toEqual([])
      expect(res.success).toBe(false)
      expect(JSON.stringify(res)).toMatch(/cannot be put in a request path/)
    })
  }

  it('a slash written as a JSON escape in the search text is just a slash, and is refused too', async () => {
    calls.length = 0
    stub(() => ({ value: [] }))
    const res = await engine(batchDecl('/users/{who}/calendar')).query('s' as EntityTypeId, { search: '{"who":"a\\u002fb"}' })
    expect(res.success).toBe(false)
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('sends ordinary ids, e-mail addresses and ISO timestamps, encoded', async () => {
    expect(await sub('u1')).toBe('/users/u1/calendar')
    expect(await sub('ada@x.example')).toBe('/users/ada%40x.example/calendar')
    expect(await sub('2026-12-10T09:00:00Z')).toBe('/users/2026-12-10T09%3A00%3A00Z/calendar')
    expect(await sub(42)).toBe('/users/42/calendar')
  })

  it('encodes a value in a query position as a query value, so it cannot add parameters', async () => {
    const { posts } = await ask(batchDecl('/users/me/events?start={s}&end={e}'), { s: '2026-12-10T09:00:00+01:00', e: 'x&admin=1#y/../z' })
    const url = (JSON.parse(posts[0]!.body!) as { requests: { url: string }[] }).requests[0]!.url
    expect(url).toBe('/users/me/events?start=2026-12-10T09%3A00%3A00%2B01%3A00&end=x%26admin%3D1%23y%2F..%2Fz')
  })

  it('refuses a body address that is only a bound value, at runtime', async () => {
    const { res, posts } = await ask(batchDecl('{target}'), { target: 'https://evil.test/steal' })
    expect(posts).toEqual([])
    expect(res.success).toBe(false)
    expect(JSON.stringify(res)).toMatch(/whole address from a bound value/)
    const viaKey: EngineDeclaration = { ...batchDecl('/x'), search: { ...batchDecl('/x').search!, body: { url: '{target}/more' } } }
    expect((await ask(viaKey, { target: 'https://evil.test' })).posts).toEqual([])
  })

  it('enrich reads (single and $batch) leave a row whose id is not one safe segment blank, and send nothing for it', async () => {
    const enrichDecl = (batch: boolean): EngineDeclaration => ({
      host: 'api.example.com/v1.0', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'value', id: 'id', flatten: '*' },
      enrich: { path: '/users/{id}?$select=birthday', fields: ['birthday'], ...(batch ? { batch: { path: '/$batch' } } : {}) },
    })
    for (const batch of [false, true]) {
      calls.length = 0
      stub((u, init) => {
        if (u.pathname === '/v1.0/$batch') {
          const reqs = (JSON.parse(String(init?.body)) as { requests: { id: string }[] }).requests
          return { responses: reqs.map((r) => ({ id: r.id, status: 200, body: { birthday: '2000-01-01' } })) }
        }
        if (u.pathname.startsWith('/v1.0/users/')) return { birthday: '2000-01-01' }
        return { value: [{ id: 'u1' }, { id: 'a\\/b' }, { id: '..' }, { id: '%2f' }] }
      })
      const res = await engine(enrichDecl(batch)).query('users' as EntityTypeId, {})
      const rows = res.success ? res.result.items : []
      expect(rows.map((r) => r['birthday'])).toEqual(['2000-01-01', '', '', ''])
      const sentUrls = batch
        ? calls.filter((c) => c.url.endsWith('/$batch')).flatMap((c) => (JSON.parse(c.body!) as { requests: { url: string }[] }).requests.map((r) => r.url))
        : calls.map((c) => c.url).filter((u) => u.includes('/users/'))
      expect(sentUrls).toHaveLength(1)
      expect(sentUrls[0]).toContain('/users/u1')
    }
  })
})

describe('declared engine: media.fileAddress (the file itself, beside its picture)', () => {
  const FILES = [
    { url: '/stores/dev/Media/a b.mp4', name: 'a b.mp4', type: 'video', id: 'v1' },
    { url: '/stores/dev/Media/plan.pdf', name: 'plan.pdf', type: 'file' },
    { url: '/stores/dev/Media/p.png', name: 'p.png', type: 'image' },
  ]
  const media = { fields: ['Image'], jsonFields: ['Files'], lazy: ['Files'], rebase: 'https://files.example.com', via: '/files/u!{urlBase64Url}/item/content', downloadUrl: DOWNLOAD_WITH_THUMBNAIL }
  const route = (thumbs: unknown[]): Route => (u) => {
    if (u.hostname === 'tenant.example') return new Blob([new Uint8Array([1])], { type: 'image/jpeg' })
    if (u.pathname.includes('/files/')) return { thumbs, '@api.downloadUrl': 'https://tenant.example/whole-file' }
    return { value: [{ id: '1', fields: { Files: JSON.stringify(FILES) } }] }
  }
  const read = async (more: Record<string, unknown>): Promise<Record<string, string>[]> => {
    const res = await engine({ ...API, media: { ...media, ...more } }).query('News' as EntityTypeId, {})
    return JSON.parse(String(res.success && res.result.items[0]!['Files'])) as Record<string, string>[]
  }

  it('an entry carries its own absolute address, and a file that is no picture a token for its picture', async () => {
    stub(route([{ large: { url: 'https://tenant.example/poster.jpg' } }]))
    const [video, pdf, picture] = await read({ fileAddress: true })
    expect(video!['address']).toBe('https://files.example.com/stores/dev/Media/a%20b.mp4')
    expect(pdf!['address']).toBe('https://files.example.com/stores/dev/Media/plan.pdf')
    expect(picture!['address']).toBe('https://files.example.com/stores/dev/Media/p.png')
    expect(picture!['thumbnail']).toBeUndefined()
    expect(video).toMatchObject({ name: 'a b.mp4', type: 'video', id: 'v1' })
    expect(isLazyMedia(video!['url'])).toBe(true)
    expect(calls.some((c) => c.url.includes('/files/'))).toBe(false)
    expect(await loadLazyMedia(video!['thumbnail']!)).toMatch(/^(blob:|data:image\/jpeg;base64,)/)
  })

  it('a file without a rendition yet is never fetched whole for its picture, and is asked again', async () => {
    const thumbs: unknown[] = []
    stub(route(thumbs))
    const [video] = await read({ fileAddress: true })
    expect(await loadLazyMedia(video!['thumbnail']!)).toBe('')
    expect(calls.some((c) => c.url.includes('whole-file') || c.url.endsWith('/content'))).toBe(false)
    thumbs.push({ large: { url: 'https://tenant.example/poster.jpg' } })
    expect(await loadLazyMedia(video!['thumbnail']!)).toMatch(/^(blob:|data:image\/jpeg;base64,)/)
  })

  it('an address a row stores itself is replaced', async () => {
    stub((u) => (u.pathname.includes('/files/') ? {} : { value: [{ id: '1', fields: { Files: JSON.stringify([{ url: 'https://elsewhere.example/x.mp4', type: 'video', address: 'https://evil.example/x' }, { url: 'x', type: 'video', address: 'https://evil.example/x', thumbnail: 'https://evil.example/x' }]) } }] }))
    const list = await read({ fileAddress: true })
    expect(list[0]!['address']).toBe('https://files.example.com/x.mp4')
    expect(list[1]).toMatchObject({ address: '', thumbnail: '' })
  })

  it('without it, the list is as it was', async () => {
    stub(route([]))
    for (const [i, entry] of (await read({})).entries()) expect(Object.keys(entry)).toEqual(Object.keys(FILES[i]!))
  })
})

describe('declared upload: size per entity type, progress and cancel', () => {
  const UP: EngineDeclaration = { ...API, write: { ...API.write!, upload: { path: '/sites/{siteId}/drive/root:/Files/{name}:/content', field: 'FilesJson', maxBytes: 4, maxBytesByType: { Films: 100 }, response: { address: 'webUrl' } } } }
  const route: Route = (_u, init) => (init?.method === 'PUT' ? { id: 'f1', name: 'a.mp4', webUrl: 'https://files.example.com/stores/dev/a.mp4' } : { id: '7', fields: {} })
  const film = (size: number, name = 'a.mp4') => new File(['x'.repeat(size)], name, { type: 'video/mp4' })
  // Node has no XMLHttpRequest: one that reports half, then answers when `answer` runs.
  class FakeXhr {
    static open: FakeXhr[] = []
    upload: { onprogress?: (e: unknown) => void } = {}
    status = 200
    statusText = 'OK'
    responseText = JSON.stringify({ id: 'f1', name: 'a.mp4', webUrl: 'https://files.example.com/stores/dev/a.mp4' })
    headers: Record<string, string> = {}
    onload?: () => void
    onabort?: () => void
    size = 0
    open(): void {}
    setRequestHeader(k: string, v: string): void { this.headers[k] = v }
    getAllResponseHeaders(): string { return 'content-type: application/json' }
    send(body: Blob): void {
      this.size = body.size
      FakeXhr.open.push(this)
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.size / 2, total: body.size })
    }
    abort(): void { this.onabort?.() }
  }
  afterEach(() => { FakeXhr.open = [] })
  const sent = async (n: number): Promise<FakeXhr> => {
    await vi.waitFor(() => expect(FakeXhr.open.length).toBe(n))
    return FakeXhr.open[n - 1]!
  }

  it('the named entity type takes the larger file, any other keeps maxBytes', async () => {
    stub(route)
    expect((await engine(UP).create('Films' as EntityTypeId, { $files: [film(50)] })).success).toBe(true)
    calls.length = 0
    const other = await engine(UP).create('Other' as EntityTypeId, { $files: [film(50)] })
    expect(other).toMatchObject({ success: false, error: expect.stringContaining('the limit is 4') })
    const over = await engine(UP).create('Films' as EntityTypeId, { $files: [film(101)] })
    expect(over).toMatchObject({ success: false, error: expect.stringContaining('the limit is 100') })
    expect(calls).toHaveLength(0)
  })

  it('progress runs over all the files, and the token goes with each', async () => {
    stub(route)
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const seen: number[] = []
    const done = (engine(UP).create as (t: EntityTypeId, d: unknown, o: unknown) => Promise<{ success: boolean }>)('Films' as EntityTypeId, { $files: [film(30), film(10, 'b.mp4')] }, { onProgress: (f: number) => seen.push(f) })
    const first = await sent(1)
    expect(first.headers['Authorization']).toBe('Bearer tok')
    first.onload!()
    ;(await sent(2)).onload!()
    expect((await done).success).toBe(true)
    expect(seen).toEqual([0.375, 0.75, 0.875, 1])
  })

  it('a stop while a file is sent aborts it, sends no other file and writes no record', async () => {
    stub(route)
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const stop = new AbortController()
    const done = (engine(UP).create as (t: EntityTypeId, d: unknown, o: unknown) => Promise<unknown>)('Films' as EntityTypeId, { $files: [film(30), film(10, 'b.mp4')] }, { onProgress: () => {}, signal: stop.signal })
    await sent(1)
    stop.abort()
    expect(await done).toMatchObject({ success: false, error: expect.stringContaining('UPLOAD_CANCELLED') })
    expect(FakeXhr.open).toHaveLength(1)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })
})
