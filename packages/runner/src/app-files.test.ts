import { describe, expect, it, vi } from 'vitest'
import { MAX_READ_BYTES, createAppFiles, fillSourceUrl } from './app-files.js'
import type { EditPolicy } from '@pwfabric/contracts/edit-policy'

const policy: EditPolicy = {
  version: 1,
  source: { connection: 'sp', url: 'https://api.test/sites/{storeHost}:{storePath}:/lists/PortalApp/drive/root:/{file}:/content' },
  files: { 'appearance.json': { paths: { 'theme.colors.primary': { format: 'color' } } }, 'messages/tr.json': { paths: { '*': { text: true } } } },
}
const bundled = { theme: { colors: { primary: '#002046', accent: '#006A63' } } }
const reply = (status: number, body: string) => ({ ok: status < 300, status, text: async () => body }) as unknown as Response
function files(fetchImpl: typeof fetch, token: string | null = 'T') {
  const warn = vi.fn()
  return { warn, f: createAppFiles({ policy, config: { storeHost: 'files.example.com', storePath: '/sites/P' }, getToken: async () => token, manifest: [], fonts: () => [], fetchImpl, warn }) }
}

describe('app files in a library', () => {
  it('fills the source address from the connection config', () => {
    expect(fillSourceUrl(policy.source.url, { storeHost: 'files.example.com', storePath: '/sites/P' }, 'surfaces/a b.json')).toBe('https://api.test/sites/files.example.com:/sites/P:/lists/PortalApp/drive/root:/surfaces/a%20b.json:/content')
  })
  it('uses the library copy when it passes the policy (one request, bearer token)', async () => {
    const calls: unknown[][] = []
    const { f } = files((async (...a: unknown[]) => { calls.push(a); return reply(200, JSON.stringify({ theme: { colors: { primary: '#14532D', accent: '#006A63' } } })) }) as unknown as typeof fetch)
    const got = await f.resolve('appearance.json', async () => bundled)
    expect(got.theme.colors.primary).toBe('#14532D')
    await f.resolve('appearance.json', async () => bundled)
    expect(calls).toHaveLength(1)
    expect((calls[0]![1] as RequestInit).headers).toEqual({ Authorization: 'Bearer T' })
  })
  it('does not read a library file larger than the cap (declared or streamed): the bundled copy is used', async () => {
    const big = { ok: true, status: 200, headers: new Headers({ 'content-length': String(MAX_READ_BYTES + 1) }), text: async () => '{}' } as unknown as Response
    const a = files((async () => big) as unknown as typeof fetch)
    expect((await a.f.resolve('appearance.json', async () => bundled)).theme.colors.primary).toBe('#002046')
    expect(a.warn).toHaveBeenCalled()
    const body = '{"x":"' + 'a'.repeat(MAX_READ_BYTES) + '"}'
    const b = files((async () => new Response(body)) as unknown as typeof fetch)
    expect((await b.f.resolve('appearance.json', async () => bundled)).theme.colors.primary).toBe('#002046')
  })
  it('ignores a file that touches a locked path, with the reason', async () => {
    const { f, warn } = files((async () => reply(200, JSON.stringify({ theme: { colors: { primary: '#14532D', accent: '#ff0000' } } }))) as unknown as typeof fetch)
    expect(await f.resolve('appearance.json', async () => bundled)).toBe(bundled)
    expect(warn.mock.calls[0]![0]).toMatch(/REFUSED/)
    expect(f.report()[0]).toMatchObject({ source: 'bundled' })
    expect(f.report()[0]!.reasons[0]).toMatch(/locked/)
  })
  it('falls back for missing, broken, unreadable files and when there is no token; files outside the policy never touch the network', async () => {
    const fetchImpl = vi.fn(async () => reply(404, ''))
    const { f } = files(fetchImpl as unknown as typeof fetch)
    expect(await f.resolve('appearance.json', async () => bundled)).toBe(bundled)
    expect(await f.resolve('navigation.json', async () => bundled)).toBe(bundled)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const bad = files((async () => reply(200, '{not json')) as unknown as typeof fetch)
    expect(await bad.f.resolve('appearance.json', async () => bundled)).toBe(bundled)
    expect(bad.warn).toHaveBeenCalled()
    const boom = files((async () => { throw new Error('offline') }) as unknown as typeof fetch)
    expect(await boom.f.resolve('appearance.json', async () => bundled)).toBe(bundled)
    const noToken = files(vi.fn() as unknown as typeof fetch, null)
    expect(await noToken.f.resolve('appearance.json', async () => bundled)).toBe(bundled)
  })
  it('after `forget`, a read on its way for one person is not handed to the next, and its end leaves the next one\'s alone', async () => {
    const { f } = files(vi.fn() as unknown as typeof fetch, null)
    let failFirst = (_: Error): void => undefined
    let answerSecond = (_: unknown): void => undefined
    const first = f.resolve('appearance.json', () => new Promise<unknown>((_, reject) => (failFirst = reject)))
    await Promise.resolve()
    f.forget()
    const read = vi.fn(() => new Promise<unknown>((r) => (answerSecond = r)))
    const second = f.resolve('appearance.json', read)
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    failFirst(new Error('gone'))
    await expect(first).rejects.toThrow('gone')
    const shared = f.resolve('appearance.json', read)
    await Promise.resolve()
    answerSecond('of the second')
    expect(await Promise.all([second, shared])).toEqual(['of the second', 'of the second'])
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('accepts edited messages (plain text) and refuses markup', async () => {
    const b = { a: 'Hello' }
    const ok = files((async () => reply(200, '{"a":"Merhaba"}')) as unknown as typeof fetch)
    expect(await ok.f.resolve('messages/tr.json', async () => b)).toEqual({ a: 'Merhaba' })
    const bad = files((async () => reply(200, '{"a":"<script>"}')) as unknown as typeof fetch)
    expect(await bad.f.resolve('messages/tr.json', async () => b)).toBe(b)
  })
})

describe('the host surface for blocks (io)', () => {
  const lib = { theme: { colors: { primary: '#14532D', accent: '#006A63' } } }
  function setup(opts: { token?: string | null; fetchImpl?: typeof fetch; declared?: boolean } = {}) {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = opts.fetchImpl ?? ((async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(init.method === 'PUT' ? 200 : 404, '') }) as unknown as typeof fetch)
    const warn = vi.fn()
    const loadBundled = vi.fn(async (file: string) => { if (file === 'appearance.json') return bundled; throw new Error('missing') })
    const f = createAppFiles({
      policy: opts.declared === false ? null : policy, config: { storeHost: 'files.example.com', storePath: '/sites/P' },
      getToken: async () => (opts.token === undefined ? 'T' : opts.token), manifest: [], fonts: () => [], fetchImpl, warn,
      ...(opts.declared === false ? {} : { loadBundled }),
    })
    return { f, calls, io: f.io(), loadBundled }
  }
  it('is not exposed without declared files', () => {
    expect(setup({ declared: false }).io).toBeNull()
    const noFiles = createAppFiles({ policy: { ...policy, files: {} }, config: undefined, getToken: async () => 'T', manifest: [], fonts: () => [], loadBundled: async () => ({}) })
    expect(noFiles.io()).toBeNull()
    const noLoader = createAppFiles({ policy, config: undefined, getToken: async () => 'T', manifest: [], fonts: () => [] })
    expect(noLoader.io()).toBeNull()
  })
  it('refuses a policy violation with the reasons and sends nothing', async () => {
    const { io, calls } = setup()
    const r = await io!.write('appearance.json', JSON.stringify({ theme: { colors: { primary: '#14532D', accent: '#ff0000' } } }))
    expect(r.ok).toBe(false)
    expect(r.reasons?.[0]).toMatch(/locked/)
    expect((await io!.write('appearance.json', JSON.stringify({ theme: { colors: { primary: 'red', accent: '#006A63' } } }))).ok).toBe(false)
    expect((await io!.write('appearance.json', '{not json')).ok).toBe(false)
    expect(calls).toHaveLength(0)
  })
  it('refuses a path outside the declared files, however it is written', async () => {
    const { io, calls, loadBundled } = setup()
    for (const p of ['navigation.json', '../appearance.json', '/appearance.json', 'appearance.json/../x', 'messages\\tr.json', '__proto__', 'constructor', 'toString', '']) {
      expect((await io!.write(p, '{}')).ok).toBe(false)
      expect(await io!.read(p)).toBeNull()
      expect(await io!.bundled(p)).toBeNull()
    }
    expect(calls).toHaveLength(0)
    expect(loadBundled).not.toHaveBeenCalled()
  })
  it('refuses without a token, and reports the library refusing', async () => {
    const none = setup({ token: null })
    expect((await none.io!.write('appearance.json', JSON.stringify(lib))).error).toMatch(/sign in/)
    const denied = setup({ fetchImpl: (async () => reply(403, 'secret detail')) as unknown as typeof fetch })
    const r = await denied.io!.write('appearance.json', JSON.stringify(lib))
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/did not allow/) })
    const down = setup({ fetchImpl: (async () => { throw new Error('boom') }) as unknown as typeof fetch })
    expect((await down.io!.write('appearance.json', JSON.stringify(lib))).ok).toBe(false)
  })
  it('writes with a stubbed API (PUT, the user\'s token, the judged text) and refreshes the memo of that identity', async () => {
    const jwt = (oid: string) => `h.${btoa(JSON.stringify({ oid }))}.s`
    let stored: string | null = null
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (init.method === 'PUT') { stored = init.body as string; return reply(200, '{}') }
      return stored ? reply(200, stored) : reply(404, '')
    }) as unknown as typeof fetch
    let token = jwt('alice')
    const f = createAppFiles({ policy, config: { storeHost: 'files.example.com', storePath: '/sites/P' }, getToken: async () => token, manifest: [], fonts: () => [], fetchImpl, loadBundled: async () => bundled })
    const io = f.io()!
    expect(JSON.parse((await io.read('appearance.json'))!)).toEqual(bundled) // library has none: shipped copy; remembered
    expect(calls).toHaveLength(1)
    const text = JSON.stringify(lib, null, 2)
    expect(await io.write('appearance.json', text)).toEqual({ ok: true })
    const put = calls[1]!
    expect(put.url).toBe('https://api.test/sites/files.example.com:/sites/P:/lists/PortalApp/drive/root:/appearance.json:/content')
    expect(put.init.method).toBe('PUT')
    expect(put.init.body).toBe(text)
    expect(put.init.headers).toMatchObject({ Authorization: `Bearer ${token}` })
    // the memo now holds the saved copy: no new request, and the runner's own resolve sees it
    expect(JSON.parse((await io.read('appearance.json'))!)).toEqual(lib)
    expect(await f.resolve('appearance.json', async () => bundled)).toEqual(lib)
    expect(calls).toHaveLength(2)
    expect(f.report().find((r) => r.file === 'appearance.json')).toMatchObject({ source: 'library' })
    // another identity does not reuse it
    token = jwt('bob')
    await f.resolve('appearance.json', async () => bundled)
    expect(calls).toHaveLength(3)
  })
  it('never hands the token to the block', async () => {
    const { io } = setup()
    expect(Object.keys(io!).sort()).toEqual(['bundled', 'policy', 'read', 'write'])
    expect(JSON.stringify(await io!.policy())).not.toContain('Bearer')
    expect(Object.isFrozen(io)).toBe(true)
  })
})

describe('a font stack in a library file', () => {
  it('a long list that does not match is refused at once and the bundled copy is used', async () => {
    const fontPolicy: EditPolicy = { ...policy, files: { 'appearance.json': { paths: { 'theme.font': { font: true } } } } }
    const shipped = { theme: { font: 'Inter' } }
    const body = JSON.stringify({ theme: { font: 'a ' + ', a '.repeat(27) + '.' } })
    const warn = vi.fn()
    const f = createAppFiles({ policy: fontPolicy, config: { storeHost: 'files.example.com', storePath: '/sites/P' }, getToken: async () => 'T', manifest: [], fonts: () => ['Inter'], fetchImpl: (async () => reply(200, body)) as unknown as typeof fetch, warn })
    const t = performance.now()
    expect(await f.resolve('appearance.json', async () => shipped)).toBe(shipped)
    expect(performance.now() - t).toBeLessThan(1000)
    expect(warn.mock.calls[0]![0]).toMatch(/not a font stack/)
  })
})
