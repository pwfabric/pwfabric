import { request } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LocalHost } from '../../host/types.js'
import { contentTypeOf, createDevServer, isPagePath, logLines, startDevServer, urlFor, withoutFrameAncestors } from '../../dev/server.js'
import type { DevServer } from '../../dev/types.js'
import { makeValidApp } from './helpers.js'

vi.setConfig({ testTimeout: 90_000 })

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanups.reverse()) await c()
  cleanups = []
})

async function app(): Promise<string> {
  const a = await makeValidApp()
  cleanups.push(a.cleanup)
  return a.root
}
function track(server: DevServer): DevServer {
  cleanups.push(() => server.close())
  return server
}

/** Reads Server-Sent Events from `url` until `count` events named `name` arrived. */
function sse(url: string): { next: (name: string) => Promise<string>; close: () => void } {
  const waiting: { name: string; resolve: (data: string) => void }[] = []
  let buffer = ''
  const req = request(url, (res) => {
    res.setEncoding('utf8')
    res.on('data', (chunk: string) => {
      buffer += chunk
      let at: number
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        const event = /^event: (.*)$/m.exec(frame)?.[1]
        const data = /^data: (.*)$/m.exec(frame)?.[1] ?? ''
        const i = waiting.findIndex((w) => w.name === event)
        if (i >= 0) waiting.splice(i, 1)[0]?.resolve(data)
      }
    })
  })
  req.on('error', () => undefined)
  req.end()
  return {
    next: (name) => new Promise((resolve) => waiting.push({ name, resolve })),
    close: () => req.destroy(),
  }
}

/** A content-hashed runtime file the shell names: `assets/runner.<8 hex>.js`. */
function assetIn(html: string, name: 'runner' | 'theme' | 'embed' | 'boot'): string {
  const hit = new RegExp(`assets/${name}\\.[0-9a-f]{8}\\.(js|css)`).exec(html)?.[0]
  if (!hit) throw new Error(`the shell names no assets/${name}.<hash>`)
  return hit
}

describe('dev server', () => {
  it('serves the app, rebuilds on change and tells the page to reload', async () => {
    const root = await app()
    const lines: string[] = []
    const server = track(await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: { debounceMs: 50 } }))
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    expect(lines[0]).toMatch(/^built in \d+ ms — 1 page, 2 block types, 4\/5 atoms compiled/)

    const get = (p: string): Promise<Response> => fetch(new URL(p, server.url))
    const index = await get('/')
    expect(index.status).toBe(200)
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const html = await index.text()
    expect(html).toContain('/_pwf/reload.js')
    expect(await (await get('/_pwf/reload.js')).text()).toContain('/_pwf/events')
    const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? '{}') as { imports: Record<string, string> }

    const runner = await get(`/${assetIn(html, 'runner')}`)
    expect(runner.status).toBe(200)
    expect(runner.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await runner.text()).toContain('runApp')
    // Every global shim is served; a shared module file (lit-html) is served only to an app whose blocks import it.
    for (const target of new Set(Object.values(map.imports))) {
      if (target.endsWith('/lit-html.mjs')) {
        expect((await get(target.replace(/^\.\//, '/'))).status, target).toBe(404)
        continue
      }
      const res = await get(target.replace(/^\.\//, '/'))
      expect(res.status, target).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    }
    const manifest = (await (await get('/blocks/manifest.json')).json()) as { moduleUrl: string }[]
    const block = await get(`/${manifest[0]?.moduleUrl}`)
    expect(block.status).toBe(200)
    expect(block.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect((await get('/pwpack/project.json')).headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(html).toMatch(/<link rel="stylesheet" href="\.\/assets\/theme\.[0-9a-f]{8}\.css" \/>/)

    // Edit a page: the watcher rebuilds, the page hears `reload`, the envelope changed.
    const events = sse(new URL('/_pwf/events', server.url).href)
    cleanups.push(async () => events.close())
    await new Promise((r) => setTimeout(r, 200))
    const reload = events.next('reload')
    await writeFile(
      join(root, 'app/surfaces/home.receipt.json'),
      JSON.stringify({ title: 'Home', blocks: [{ id: 'hello', type: 'title', props: { text: 'Edited' } }] })
    )
    expect(JSON.parse(await reload)).toEqual({ ok: true })
    const receipt = (await (await get('/pwpack/surfaces/home.receipt.json')).json()) as { blocks: { props: { text: string } }[] }
    expect(receipt.blocks[0]?.props.text).toBe('Edited')
    expect(((await (await get('/blocks/manifest.json')).json()) as unknown[]).length).toBe(1)
  })

  it('does not reload the page for a file the app does not read', async () => {
    // A screenshot saved into the app folder rebuilt the app and reloaded the
    // open page — every piece of page state (a removed cart line, a chosen
    // filter) went back to `initialState`, which looked like a resize bug.
    const root = await app()
    const lines: string[] = []
    const server = track(await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: { debounceMs: 50 } }))
    const events = sse(new URL('/_pwf/events', server.url).href)
    cleanups.push(async () => events.close())
    await new Promise((r) => setTimeout(r, 200))
    let reloads = 0
    const count = (): void => {
      void events.next('reload').then(() => {
        reloads++
        count()
      })
    }
    count()
    const builds = (): number => lines.filter((l) => /^built in/.test(l)).length
    const before = builds()
    await mkdir(join(root, 'shots'), { recursive: true })
    await writeFile(join(root, 'shots/x.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    await vi.waitFor(() => expect(builds()).toBeGreaterThan(before), { timeout: 30_000 })
    await new Promise((r) => setTimeout(r, 300))
    expect(reloads).toBe(0)

    // A change the app does read still reloads it.
    await writeFile(
      join(root, 'app/surfaces/home.receipt.json'),
      JSON.stringify({ title: 'Home', blocks: [{ id: 'hello', type: 'title', props: { text: 'Edited' } }] })
    )
    await vi.waitFor(() => expect(reloads).toBe(1), { timeout: 30_000 })
  })

  it('shows an overlay while the build has errors, and recovers', async () => {
    const root = await app()
    const lines: string[] = []
    const server = track(await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: false }))
    const good = await (await fetch(server.url)).text()
    await writeFile(join(root, 'app/surfaces/home.receipt.json'), JSON.stringify({ blocks: [{ type: 'missing-block' }] }))
    const failed = await server.rebuild()
    expect(failed.ok).toBe(false)
    expect(failed.diagnostics.some((d) => d.includes('UNKNOWN_BLOCK_TYPE'))).toBe(true)
    expect(lines.some((l) => l.startsWith('build failed'))).toBe(true)
    expect(lines.some((l) => l.includes('UNKNOWN_BLOCK_TYPE'))).toBe(true)

    const page = await fetch(server.url)
    const html = await page.text()
    expect(html).toContain('Build failed')
    expect(html).toContain('missing-block')
    expect(html).toContain('/_pwf/reload.js')
    const status = (await (await fetch(new URL('/_pwf/status', server.url))).json()) as { ok: boolean }
    expect(status.ok).toBe(false)
    // Deep links get the overlay too; assets keep serving.
    expect(await (await fetch(new URL('/some/page', server.url))).text()).toContain('Build failed')
    expect((await fetch(new URL(`/${assetIn(good, 'runner')}`, server.url))).status).toBe(200)

    await writeFile(join(root, 'app/surfaces/home.receipt.json'), JSON.stringify({ blocks: [{ type: 'title' }] }))
    expect((await server.rebuild()).ok).toBe(true)
    expect(await (await fetch(server.url)).text()).toMatch(/\.\/assets\/boot\.[0-9a-f]{8}\.js/)
  })

  it('answers a request that arrives during the first build with the built page, not 404', async () => {
    const root = await app()
    const { createServer } = await import('node:net')
    const port = await new Promise<number>((ok) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as { port: number }).port
        probe.close(() => ok(p))
      })
    })
    const starting = createDevServer({ root, port }, { watch: false })
    let status = 0
    for (let i = 0; i < 400 && status === 0; i++) {
      status = await new Promise<number>((ok) => {
        const req = request({ host: '127.0.0.1', port, path: '/', method: 'GET' }, (res) => {
          res.resume()
          ok(res.statusCode ?? 0)
        })
        req.on('error', () => ok(0))
        req.end()
      })
      if (status === 0) await new Promise((r) => setTimeout(r, 5))
    }
    track(await starting)
    expect(status).toBe(200)
  })

  it('answers 403 to a Host that is not the interface, unless --allow-host named it', async () => {
    const root = await app()
    const ask = (port: number, host: string): Promise<number> =>
      new Promise((ok, fail) => {
        const req = request({ host: '127.0.0.1', port, path: '/', headers: { host } }, (res) => {
          res.resume()
          ok(res.statusCode ?? 0)
        })
        req.on('error', fail)
        req.end()
      })
    const plain = track(await createDevServer({ root, port: 0 }, { watch: false }))
    const open = track(await createDevServer({ root, port: 0, allowHosts: ['preview.test'] }, { watch: false }))
    const portOf = (s: DevServer): number => Number(new URL(s.url).port)
    expect(await ask(portOf(plain), 'preview.test')).toBe(403)
    expect(await ask(portOf(open), 'preview.test:4600')).toBe(200)
    expect(await ask(portOf(open), 'evil.example')).toBe(403)
    expect(await ask(portOf(open), 'localhost')).toBe(200)
  })

  it('answers 404, 400, 405, HEAD and the SPA fallback', async () => {
    const root = await app()
    const server = track(await startDevServer({ root, port: 0, localHost: false }))
    await server.close()
    const live = track(await createDevServer({ root, port: 0 }, { watch: false }))
    const at = (p: string, init?: RequestInit): Promise<Response> => fetch(new URL(p, live.url), init)
    expect((await at('/nope.js')).status).toBe(404)
    expect((await at('/_headers')).status).toBe(404)
    expect((await at('/%E0%A4%A')).status).toBe(400)
    expect((await at('/..%2Fsecret')).status).toBe(400)
    expect((await at('/', { method: 'POST' })).status).toBe(405)
    const head = await at(`/${assetIn(await (await at('/')).text(), 'runner')}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(Number(head.headers.get('content-length'))).toBeGreaterThan(1000)
    expect(await head.text()).toBe('')
    const deep = await at('/about')
    expect(deep.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await deep.text()).toMatch(/\.\/assets\/boot\.[0-9a-f]{8}\.js/)
    // A dotted page id is a page, not a file of an unknown type.
    const dotted = await at('/layout.two-pane')
    expect(dotted.status).toBe(200)
    expect(await dotted.text()).toMatch(/\.\/assets\/boot\.[0-9a-f]{8}\.js/)
  })

  it('answers as pwf run answers the same build: page documents, 404.html, the declared headers without caching (path routing under a base)', async () => {
    const root = await app()
    await writeFile(
      join(root, 'app', 'surfaces', 'guide.receipt.json'),
      JSON.stringify({ title: 'Guide', blocks: [{ id: 'page', type: 'stack', props: {}, children: [{ id: 't', type: 'title', props: { text: 'Guide' } }] }] })
    )
    const identity = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { app: { surfaceOrder: string[] } }
    identity.app.surfaceOrder = ['home', 'guide']
    await writeFile(join(root, 'pwpack.json'), JSON.stringify(identity))
    const live = track(await createDevServer({ root, port: 0, router: 'path', base: '/docs/' }, { watch: false }))
    const at = (p: string): Promise<Response> => fetch(new URL(p, live.url), { redirect: 'manual' })

    const entry = await at('/docs/')
    expect(entry.status).toBe(200)
    const entryHtml = await entry.text()
    expect(entryHtml).toContain('<base href="/docs/" />')
    expect(entryHtml).toContain('data-pw-static="home"')
    // The headers the build declares (_headers), but no caching.
    expect(entry.headers.get('content-security-policy')).toContain("default-src 'none'")
    // A preview can be framed (the studio shows it in a frame); pwf run keeps frame-ancestors.
    expect(entry.headers.get('content-security-policy')).not.toContain('frame-ancestors')
    expect(entry.headers.get('cache-control')).toBe('no-store')
    // A page's OWN document, not the entry's shell.
    const guide = await at('/docs/guide/')
    expect(guide.status).toBe(200)
    expect(await guide.text()).toContain('data-pw-static="guide"')
    // A page path no file answers: the app's 404.html, with status 404.
    const missing = await at('/docs/missing/')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await missing.text()).toContain('<meta name="robots" content="noindex"')
    // A file under the base is the build's.
    expect((await at(`/docs/${assetIn(entryHtml, 'runner')}`)).status).toBe(200)
    // The base without its slash is sent to it; anything outside it is not the app.
    const bare = await at('/docs')
    expect(bare.status).toBe(308)
    expect(bare.headers.get('location')).toBe('/docs/')
    expect((await at('/')).status).toBe(404)
    expect((await at(`/${assetIn(entryHtml, 'runner')}`)).status).toBe(404)
  })

  it('under hash routing sends a deep page path to its hash address, relative to where it was asked, so every file resolves from the app root', async () => {
    const root = await app()
    await writeFile(
      join(root, 'app', 'surfaces', 'reservation.receipt.json'),
      JSON.stringify({ title: 'Reservation', blocks: [{ id: 'page', type: 'stack', props: {}, children: [{ id: 't', type: 'title', props: { text: 'Book' } }] }] })
    )
    const identity = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { app: { surfaceOrder: string[] } }
    identity.app.surfaceOrder = ['home', 'reservation']
    await writeFile(join(root, 'pwpack.json'), JSON.stringify(identity))
    const live = track(await createDevServer({ root, port: 0 }, { watch: false }))
    const at = (p: string): Promise<Response> => fetch(new URL(p, live.url), { redirect: 'manual' })

    const slashed = await at('/reservation/')
    expect(slashed.status).toBe(302)
    expect(slashed.headers.get('location')).toBe('../#/reservation')
    expect(slashed.headers.get('cache-control')).toBe('no-store')
    const bare = await at('/reservation?when=today')
    expect(bare.status).toBe(302)
    expect(bare.headers.get('location')).toBe('./#/reservation?when=today')
    expect((await at('/docs/intro/')).headers.get('location')).toBe('../../#/docs/intro')
    // Resolved against the address asked (a preview may serve the app under a
    // prefix of its own), the redirect lands on the app root.
    const landed = new URL(slashed.headers.get('location') as string, new URL('/reservation/', live.url))
    expect(landed.pathname).toBe('/')
    expect(landed.hash).toBe('#/reservation')
    const shell = await at(landed.pathname)
    expect(shell.status).toBe(200)
    expect(await shell.text()).toMatch(/src="\.\/assets\/boot\.[0-9a-f]{8}\.js"/)
    // What the page then asks for is there, at the root.
    expect((await at('/pwpack/project.json')).status).toBe(200)
    expect((await at('/pwpack/surfaces/reservation.receipt.json')).status).toBe(200)
    // A file is never redirected: one under a page path is missing.
    expect((await at('/reservation/pwpack/project.json')).status).toBe(404)
    // The root itself is the shell.
    expect((await at('/')).status).toBe(200)
  })

  it('under hash routing serves the shell, after a deep page path, without adding a <base href>', async () => {
    const root = await app()
    const live = track(await createDevServer({ root, port: 0 }, { watch: false }))
    const deep = await fetch(new URL('/about', live.url))
    expect(deep.status).toBe(200)
    const html = await deep.text()
    expect(html).toMatch(/\.\/assets\/boot\.[0-9a-f]{8}\.js/)
    expect(html).not.toMatch(/<base[\s>]/)
    expect(deep.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(deep.headers.get('content-security-policy')).not.toContain('frame-ancestors')
    expect(deep.headers.get('cache-control')).toBe('no-store')
  })

  it('keeps every directive but frame-ancestors', () => {
    expect(withoutFrameAncestors("default-src 'none'; frame-ancestors 'none'; img-src 'self'")).toBe(
      "default-src 'none'; img-src 'self'"
    )
    expect(withoutFrameAncestors("FRAME-ANCESTORS 'self';script-src 'self'")).toBe("script-src 'self'")
    expect(withoutFrameAncestors("default-src 'none'")).toBe("default-src 'none'")
  })

  it('mounts a local host: forwards its requests and carries its envelope entries', async () => {
    const root = await app()
    const seen: string[] = []
    const host: LocalHost = {
      envelopeEntries: (origin) => ({ 'auth.json': { provider: 'password', loginUrl: `${origin}/_host/login` } }),
      handle: async (req, res) => {
        seen.push(req.url ?? '')
        if (!req.url?.startsWith('/_host/')) return false
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"host":true}')
        return true
      },
      reset: () => undefined,
      reseed: () => undefined,
    }
    const server = track(await createDevServer({ root, port: 0, localHost: host }, { watch: false }))
    expect(await (await fetch(new URL('/_host/session', server.url))).json()).toEqual({ host: true })
    const auth = (await (await fetch(new URL('/pwpack/auth.json', server.url))).json()) as { loginUrl: string }
    expect(auth.loginUrl).toBe('/_host/login')
    expect(seen).toContain('/_host/session')
  })


  it('creates a host when the app declares one and a factory is given, and notes when none is', async () => {
    const root = await app()
    await writeFile(join(root, 'app/definitions/auth.json'), JSON.stringify({ required: true, methods: ['password'] }))
    await writeFile(join(root, 'app/definitions/entities.json'), JSON.stringify({ entities: [{ typeId: 'Note', fields: [] }] }))
    const lines: string[] = []
    track(await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: false }))
    expect(lines[0]).toContain('declares sign-in and records, but no local host is mounted')

    const made: { root: string; prefix: string }[] = []
    const server = track(
      await createDevServer(
        { root, port: 0, localHost: true },
        {
          watch: false,
          createHost: (o) => {
            made.push({ root: o.root, prefix: o.prefix })
            return { envelopeEntries: () => ({}), handle: async () => false, reset: () => undefined, reseed: () => undefined }
          },
        }
      )
    )
    expect(made).toEqual([{ root, prefix: '/_host' }])
    const project = (await (await fetch(new URL('/pwpack/project.json', server.url))).json()) as { identity: unknown }
    // This host adds no auth.json, so the identity says it has no door.
    expect(project.identity).toEqual({ required: true, topology: 'app', methods: ['password'], registration: 'closed', door: false })
  })

  it('mounts the host on a later build when the app gains its first entity while running', async () => {
    const root = await app()
    const made: string[] = []
    const lines: string[] = []
    const server = track(
      await createDevServer(
        { root, port: 0, log: (l) => lines.push(l) },
        {
          watch: false,
          createHost: (o) => {
            made.push(o.prefix)
            return {
              envelopeEntries: () => ({}),
              handle: async (req, res) => {
                if (!req.url?.startsWith('/_host/')) return false
                res.writeHead(200, { 'content-type': 'application/json' })
                res.end('{"host":true}')
                return true
              },
              reset: () => undefined,
              reseed: () => undefined,
            }
          },
        }
      )
    )
    // A bare page needs no host.
    expect(made).toEqual([])
    // No host: the path falls through to the page (SPA fallback), not a records answer.
    expect((await fetch(new URL('/_host/records/Note', server.url))).headers.get('content-type')).toContain('text/html')

    await writeFile(join(root, 'app/definitions/entities.json'), JSON.stringify({ entities: [{ typeId: 'Note', fields: [] }] }))
    await server.rebuild()
    expect(made).toEqual(['/_host'])
    expect(await (await fetch(new URL('/_host/records/Note', server.url))).json()).toEqual({ host: true })
    expect(lines.some((l) => l.startsWith('local host mounted at'))).toBe(true)
    await server.rebuild()
    expect(made).toEqual(['/_host'])
  })

  it('seeds the records again when the content, the sample data or the entities change (E17)', async () => {
    const root = await app()
    let reseeds = 0
    const lines: string[] = []
    const host: LocalHost = {
      envelopeEntries: () => ({}),
      handle: async () => false,
      reset: () => undefined,
      reseed: () => {
        reseeds++
      },
    }
    const server = track(await createDevServer({ root, port: 0, localHost: host, log: (l) => lines.push(l) }, { watch: { debounceMs: 50 } }))
    const events = sse(new URL('/_pwf/events', server.url).href)
    cleanups.push(async () => events.close())
    await new Promise((r) => setTimeout(r, 200))
    const builds = (): number => lines.filter((l) => /^(built|build failed) in/.test(l)).length

    // A file the records do not come from: no reseed.
    const before = builds()
    await mkdir(join(root, 'shots'), { recursive: true })
    await writeFile(join(root, 'shots/x.png'), new Uint8Array([1]))
    await vi.waitFor(() => expect(builds()).toBeGreaterThan(before), { timeout: 30_000 })
    expect(reseeds).toBe(0)

    // Content: reseeded, and the open page reloads to read it.
    const reload = events.next('reload')
    await mkdir(join(root, 'app/content'), { recursive: true })
    await writeFile(join(root, 'app/content/Note.json'), JSON.stringify([{ id: 'n1', text: 'hi' }]))
    // Not the next build: that can still be one for the screenshot above.
    await vi.waitFor(() => expect(reseeds).toBeGreaterThan(0), { timeout: 30_000 })
    await reload

    const after = reseeds
    await writeFile(join(root, 'app/definitions/entities.json'), JSON.stringify({ entities: [{ typeId: 'Note', fields: [] }] }))
    await vi.waitFor(() => expect(reseeds).toBeGreaterThan(after), { timeout: 30_000 })
  })

  it('refuses a port that is taken', async () => {
    const root = await app()
    const first = track(await createDevServer({ root, port: 0 }, { watch: false }))
    const port = Number(new URL(first.url).port)
    await expect(createDevServer({ root, port }, { watch: false })).rejects.toMatchObject({ code: 'EADDRINUSE' })
  })

  it('reports a build that throws as an internal error', async () => {
    const root = await app()
    const server = track(
      await createDevServer({ root, port: 0 }, { watch: false, assemble: { runtime: { get runnerJs(): string { throw new Error('boom') }, embedJs: '' } } })
    )
    const r = await server.rebuild()
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0]).toContain('INTERNAL')
    // Its message, not its stack: the stack is for --debug.
    expect(r.diagnostics[0]).toContain('boom')
    expect(r.diagnostics[0]).toContain('pwf dev --debug')
    expect(r.diagnostics[0]).not.toMatch(/\n\s+at /)
    const debug = track(
      await createDevServer({ root, port: 0, debug: true }, { watch: false, assemble: { runtime: { get runnerJs(): string { throw new Error('boom') }, embedJs: '' } } })
    )
    expect((await debug.rebuild()).diagnostics[0]).toMatch(/\n\s+at /)
  })

  it("reports a file the host cannot read as the app's error, not INTERNAL, and tells the open page", async () => {
    const root = await app()
    await writeFile(join(root, 'app/definitions/entities.json'), JSON.stringify({ entities: [{ typeId: 'Note', fields: [] }] }))
    await writeFile(join(root, 'app/definitions/auth.json'), JSON.stringify({ access: { rules: [{ subject: 'public', model: 'Note', rule: 'read' }] } }))
    const { createLocalHost } = await import('../../host/index.js')
    const lines: string[] = []
    const server = track(await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: false, createHost: createLocalHost }))
    expect((await server.rebuild()).ok).toBe(true)
    const events = sse(new URL('/_pwf/events', server.url).href)
    cleanups.push(async () => events.close())
    const reload = events.next('reload')
    // The host reads auth.json for the envelope; a syntax error there used to be an INTERNAL with a stack trace.
    await writeFile(join(root, 'app/definitions/auth.json'), '{ "access": ')
    const failed = await server.rebuild()
    expect(failed.ok).toBe(false)
    expect(failed.diagnostics.join('\n')).not.toContain('INTERNAL')
    expect(failed.diagnostics.some((d) => d.includes('JSON_INVALID') && d.includes('app/definitions/auth.json'))).toBe(true)
    expect(lines.join('\n')).not.toMatch(/\n\s+at /)
    expect(JSON.parse(await reload)).toEqual({ ok: false })
    // The page shows the errors in its place, and the reload client prints them in the console.
    const html = await (await fetch(server.url)).text()
    expect(html).toContain('Build failed')
    expect(html).toContain('id="pwf-build-errors"')
    const listed = JSON.parse(/<script type="application\/json" id="pwf-build-errors">([^<]*)<\/script>/.exec(html)?.[1] ?? '[]') as string[]
    expect(listed.some((l) => l.startsWith('PWF1005 JSON_INVALID app/definitions/auth.json'))).toBe(true)
    const client = await (await fetch(new URL('/_pwf/reload.js', server.url))).text()
    expect(client).toContain("getElementById('pwf-build-errors')")
    expect(client).toContain('console.error')
    // The next good build clears it: the page reloads into the app.
    const again = events.next('reload')
    await writeFile(join(root, 'app/definitions/auth.json'), JSON.stringify({ access: { rules: [{ subject: 'public', model: 'Note', rule: 'read' }] } }))
    expect((await server.rebuild()).ok).toBe(true)
    expect(JSON.parse(await again)).toEqual({ ok: true })
    expect(await (await fetch(server.url)).text()).not.toContain('Build failed')
  })
})

describe('server helpers', () => {
  it('maps content types and addresses', () => {
    expect(contentTypeOf('a/b.mjs')).toBe('text/javascript; charset=utf-8')
    expect(contentTypeOf('x.WEBP')).toBe('image/webp')
    expect(contentTypeOf('x.bin')).toBe('application/octet-stream')
    expect(isPagePath('layout.two-pane')).toBe(true)
    expect(isPagePath('nope.js')).toBe(false)
    // An app's own media files are files, opened as what they are.
    expect(contentTypeOf('pwpack/media/sprint-25.csv')).toBe('text/csv; charset=utf-8')
    expect(contentTypeOf('pwpack/media/receipt.pdf')).toBe('application/pdf')
    expect(isPagePath('pwpack/media/sprint-25.csv')).toBe(false)
    expect(isPagePath('pwpack/media/receipt.pdf')).toBe(false)
    expect(urlFor('127.0.0.1', 1)).toBe('http://127.0.0.1:1/')
    expect(urlFor('0.0.0.0', 2)).toBe('http://localhost:2/')
    expect(urlFor('::1', 3)).toBe('http://[::1]:3/')
  })
  it('prints the app findings and counts what pinned packs say', () => {
    expect(
      logLines([
        { severity: 'error', code: 'E', message: 'm', path: '.pwf/packs/x/a.ts' },
        { severity: 'warning', code: 'W', message: 'w', path: '.pwf/packs/x/b.ts' },
        { severity: 'warning', code: 'W2', message: 'w', path: '.pwf/packs/x/c.ts' },
        { severity: 'info', code: 'I', message: 'i' },
        { severity: 'warning', code: 'A', message: 'a', path: 'app/x.json' },
      ])
    ).toEqual([
      'error   .pwf/packs/x/a.ts  E  m',
      'warning app/x.json  A  a',
      '2 findings in pinned packs (`pwf build` lists them)',
    ])
    expect(logLines([{ severity: 'info', code: 'X', message: 'x', path: '.pwf/packs/q' }])).toEqual([
      '1 finding in pinned packs (`pwf build` lists them)',
    ])
  })
})
