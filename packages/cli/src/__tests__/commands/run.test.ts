import { describe, expect, it } from 'vitest'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packFromRecord, writePwpack } from '@pwfabric/pack'
import { main } from '../../index.js'
import { appFolderOf, parsePort, runRun, untilSignal, DEFAULT_RUN_PORT } from '../../commands/run.js'
import { contentTypeOf, isPagePath, parseHeadersFile, redirectPath, requestPath, startStaticServer, type StaticServer } from '../../commands/lib/static-server.js'
import { headersFile } from '../../dev/csp.js'
import { capture, tempDir } from './helpers.js'

async function builtApp(): Promise<string> {
  const dir = await tempDir()
  await mkdir(join(dir, 'assets'), { recursive: true })
  await mkdir(join(dir, 'docs'), { recursive: true })
  await writeFile(join(dir, 'index.html'), '<!doctype html><div id="root"></div>')
  await writeFile(join(dir, 'assets', 'runner.js'), 'export const runApp = () => {}')
  await writeFile(join(dir, 'docs', 'index.html'), '<p>docs</p>')
  return dir
}

describe('static server', () => {
  it('serves files with their content types; a folder without 404.html (hash routing, an older build) falls back to index.html for pages; 404s missing assets', async () => {
    const dir = await builtApp()
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      const index = await fetch(server.url)
      expect(index.status).toBe(200)
      expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(await index.text()).toContain('id="root"')

      const js = await fetch(new URL('assets/runner.js', server.url))
      expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
      expect(await js.text()).toContain('runApp')

      const page = await fetch(new URL('menu/today', server.url))
      expect(page.status).toBe(200)
      expect(await page.text()).toContain('id="root"')

      // A page id may carry a dot: only a known file type makes a path an asset.
      const dotted = await fetch(new URL('layout.two-pane', server.url))
      expect(dotted.status).toBe(200)
      expect(await dotted.text()).toContain('id="root"')

      expect(await (await fetch(new URL('docs', server.url))).text()).toBe('<p>docs</p>')
      expect((await fetch(new URL('assets/missing.js', server.url))).status).toBe(404)
      expect((await fetch(new URL('x%2F..%2F..%2Fsecret.txt', server.url))).status).toBe(404)
      expect((await fetch(new URL('%E0%A4%A', server.url))).status).toBe(404)

      const head = await fetch(new URL('assets/runner.js', server.url), { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe('30')
      expect((await fetch(server.url, { method: 'POST' })).status).toBe(405)
    } finally {
      await server.close()
    }
  })

  it('serves a path-routed build as a static host does: each page’s own document, 404.html with status 404', async () => {
    const dir = await builtApp()
    await mkdir(join(dir, 'pricing'), { recursive: true })
    await writeFile(join(dir, 'pricing', 'index.html'), '<!doctype html><base href="/" /><p>pricing</p>')
    await writeFile(join(dir, '404.html'), '<!doctype html><base href="/" /><p>not here</p>')
    await writeFile(join(dir, 'llms.txt'), '# App')
    await writeFile(join(dir, 'llms-full.txt'), '# App')
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      for (const file of ['llms.txt', 'llms-full.txt']) {
        const res = await fetch(new URL(file, server.url))
        expect(res.status, file).toBe(200)
        expect(res.headers.get('content-type'), file).toBe('text/plain; charset=utf-8')
      }
      for (const path of ['pricing', 'pricing/', 'pricing/index.html']) {
        const res = await fetch(new URL(path, server.url))
        expect(res.status, path).toBe(200)
        expect(await res.text(), path).toContain('<p>pricing</p>')
      }
      for (const path of ['nope', 'a/b/c', 'layout.two-pane']) {
        const res = await fetch(new URL(path, server.url))
        expect(res.status, path).toBe(404)
        expect(await res.text(), path).toContain('<p>not here</p>')
      }
      // A missing asset is no page: a plain 404, never a document.
      const asset = await fetch(new URL('assets/missing.js', server.url))
      expect(asset.status).toBe(404)
      expect(await asset.text()).toBe('not found\n')
      expect(await (await fetch(server.url)).text()).toContain('id="root"')
    } finally {
      await server.close()
    }
  })

  it('answers a missing page with the NEAREST 404.html: a locale’s own under its prefix, the root’s elsewhere', async () => {
    const dir = await builtApp()
    await mkdir(join(dir, 'de'), { recursive: true })
    await writeFile(join(dir, '404.html'), '<!doctype html><html lang="en"><p>not here</p>')
    await writeFile(join(dir, 'de', '404.html'), '<!doctype html><html lang="de"><p>nicht hier</p>')
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      for (const [path, words] of [
        ['de/pw-check-no-such-page', 'nicht hier'],
        ['de/a/b/', 'nicht hier'],
        ['pw-check-no-such-page', 'not here'],
        ['fr/nothing', 'not here'],
      ] as const) {
        const res = await fetch(new URL(path, server.url))
        expect(res.status, path).toBe(404)
        expect(await res.text(), path).toContain(words)
      }
      // The locale's 404 document itself is a file like any other.
      expect((await fetch(new URL('de/404.html', server.url))).status).toBe(200)
    } finally {
      await server.close()
    }
  })

  it('compresses as a production host does (br, else gzip) and keeps the build’s cache rules', async () => {
    const dir = await builtApp()
    const big = `export const text = ${JSON.stringify('x'.repeat(4000))}\n`
    await writeFile(join(dir, 'assets', 'big.js'), big)
    await writeFile(join(dir, '_headers'), '/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n')
    const server = await startStaticServer({ source: { dir }, port: 0 })
    const { request } = await import('node:http')
    const { brotliDecompressSync, gunzipSync } = await import('node:zlib')
    const get = (path: string, acceptEncoding: string) =>
      new Promise<{ headers: Record<string, unknown>; body: Buffer }>((done, fail) => {
        const req = request(new URL(path, server.url), { headers: { 'accept-encoding': acceptEncoding } }, (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => done({ headers: res.headers, body: Buffer.concat(chunks) }))
        })
        req.on('error', fail)
        req.end()
      })
    try {
      const br = await get('assets/big.js', 'gzip, deflate, br')
      expect(br.headers['content-encoding']).toBe('br')
      expect(br.headers['vary']).toBe('Accept-Encoding')
      expect(br.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(brotliDecompressSync(br.body).toString()).toBe(big)
      const gz = await get('assets/big.js', 'gzip')
      expect(gz.headers['content-encoding']).toBe('gzip')
      expect(gunzipSync(gz.body).toString()).toBe(big)
      const plain = await get('assets/big.js', 'identity')
      expect(plain.headers['content-encoding']).toBeUndefined()
      expect(plain.body.toString()).toBe(big)
      // A tiny file goes as it is; a page without a rule keeps no-cache.
      expect((await get('assets/runner.js', 'br')).headers['content-encoding']).toBeUndefined()
      expect((await get('', 'br')).headers['cache-control']).toBe('no-cache')
    } finally {
      await server.close()
    }
  })

  it('answers a nested page path with the shell and a base, so its relative assets resolve', async () => {
    const dir = await builtApp()
    await writeFile(
      join(dir, 'index.html'),
      '<!doctype html><html><head><title>t</title><script src="./assets/runner.js"></script></head><body><div id="root"></div></body></html>'
    )
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      const pageUrl = new URL('team/members/ada', server.url)
      const html = await (await fetch(pageUrl)).text()
      expect(html).toContain('<base href="/" />')
      // Resolve the script the way a browser does: against <base>, else the page.
      const base = /<base href="([^"]+)"/.exec(html)?.[1]
      const scriptSrc = /<script src="([^"]+)"/.exec(html)?.[1] ?? ''
      const scriptUrl = new URL(scriptSrc, new URL(base ?? '.', pageUrl))
      expect(scriptUrl.pathname).toBe('/assets/runner.js')
      expect((await fetch(scriptUrl)).status).toBe(200)
      // The root keeps the shell as built: no base where none is needed.
      expect(await (await fetch(server.url)).text()).not.toContain('<base')
    } finally {
      await server.close()
    }
  })

  it('adds the headers a built app declares in _headers, and does not serve the file', async () => {
    const dir = await builtApp()
    await writeFile(
      join(dir, '_headers'),
      "# the app's policy\n/*\n  Content-Security-Policy: default-src 'none'\n/assets/*\n  Cache-Control-Hint: long\n"
    )
    expect(parseHeadersFile("/*\n  A: 1\n  B: x: y\n/x\n  C: 2\n")).toEqual([
      { pattern: '/*', headers: [['A', '1'], ['B', 'x: y']] },
      { pattern: '/x', headers: [['C', '2']] },
    ])
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      const index = await fetch(server.url)
      expect(index.headers.get('content-security-policy')).toBe("default-src 'none'")
      expect(index.headers.get('cache-control-hint')).toBeNull()
      const page = await fetch(new URL('menu/today', server.url))
      expect(page.headers.get('content-security-policy')).toBe("default-src 'none'")
      const js = await fetch(new URL('assets/runner.js', server.url))
      expect(js.headers.get('cache-control-hint')).toBe('long')
      expect((await fetch(new URL('_headers', server.url))).status).toBe(404)
    } finally {
      await server.close()
    }
  })

  it("E-1: serves the app's own media with the media policy of _headers, the pages with the page's", async () => {
    const dir = await builtApp()
    await mkdir(join(dir, 'pwpack', 'media'), { recursive: true })
    await writeFile(join(dir, 'pwpack', 'media', 'print.pdf'), '%PDF-1.4')
    await writeFile(join(dir, '_headers'), headersFile("default-src 'none'; frame-ancestors 'none'", "default-src 'none'; frame-ancestors 'self'"))
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      const pdf = await fetch(new URL('pwpack/media/print.pdf', server.url))
      expect(pdf.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'self'")
      expect(pdf.headers.get('cache-control')).toBe('public, max-age=3600')
      const page = await fetch(server.url)
      expect(page.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
    } finally {
      await server.close()
    }
  })

  it('serves files held in memory', async () => {
    const files = new Map([['index.html', new TextEncoder().encode('<p>mem</p>')]])
    const server = await startStaticServer({ source: { files }, port: 0, hostname: '127.0.0.1' })
    try {
      expect(await (await fetch(new URL('any/page', server.url))).text()).toBe('<p>mem</p>')
      expect((await fetch(new URL('x.css', server.url))).status).toBe(404)
    } finally {
      await server.close()
    }
  })

  it('rejects when the port is taken', async () => {
    const dir = await builtApp()
    const first = await startStaticServer({ source: { dir }, port: 0 })
    try {
      await expect(startStaticServer({ source: { dir }, port: first.port })).rejects.toThrow()
    } finally {
      await first.close()
    }
  })

  it('maps extensions and request paths', () => {
    expect(contentTypeOf('a/b.mjs')).toBe('text/javascript; charset=utf-8')
    expect(contentTypeOf('a.JSON')).toBe('application/json; charset=utf-8')
    expect(contentTypeOf('a.css')).toBe('text/css; charset=utf-8')
    expect(contentTypeOf('a.svg')).toBe('image/svg+xml')
    expect(contentTypeOf('a.bin')).toBe('application/octet-stream')
    expect(isPagePath('menu/today')).toBe(true)
    expect(isPagePath('layout.two-pane')).toBe(true)
    expect(isPagePath('assets/runner.js')).toBe(false)
    expect(isPagePath('logo.PNG')).toBe(false)
    expect(contentTypeOf('pwpack/media/export.CSV')).toBe('text/csv; charset=utf-8')
    expect(contentTypeOf('pwpack/media/receipt.pdf')).toBe('application/pdf')
    expect(isPagePath('pwpack/media/receipt.pdf')).toBe(false)
    expect(requestPath('/a/./b/?q=1#x')).toBe('a/b')
    expect(requestPath('/a/../b')).toBe('b')
    expect(requestPath('/a%2F..%2Fb')).toBeNull()
    expect(requestPath('/a%5Cb')).toBeNull()
    expect(requestPath('/a%00b')).toBeNull()
  })

  /** A build with an `about/` page and `_redirects`; `at` fetches without following redirects. */
  async function redirecting(rules: string, body: (at: (p: string) => Promise<Response>) => Promise<void>): Promise<void> {
    const dir = await builtApp()
    await mkdir(join(dir, 'about'), { recursive: true })
    await writeFile(join(dir, 'about', 'index.html'), '<p>about</p>')
    await writeFile(join(dir, '_redirects'), rules)
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      await body((p) => fetch(new URL(p, server.url), { redirect: 'manual' }))
    } finally {
      await server.close()
    }
  }

  it('serves the slashed page a `/about /about/` rule sends the slash-less address to, instead of redirecting it to itself', async () => {
    await redirecting('/about /about/ 301\n', async (at) => {
      const page = await at('about/')
      expect(page.status).toBe(200)
      expect(await page.text()).toBe('<p>about</p>')
      const bare = await at('about')
      expect(bare.status).toBe(301)
      expect(bare.headers.get('location')).toBe('/about/')
    })
  })

  it('matches a rule from a slashed path on that path only', async () => {
    await redirecting('/a/ /b/ 301\n', async (at) => {
      const slashed = await at('a/')
      expect(slashed.status).toBe(301)
      expect(slashed.headers.get('location')).toBe('/b/')
      expect((await at('a')).status).toBe(200)
    })
  })

  it('fills a splat with the rest of the path as requested, never off the site', async () => {
    await redirecting('/blog/* /news/:splat 302\n/go/* /:splat 301\n', async (at) => {
      expect((await at('blog/2026/hello')).headers.get('location')).toBe('/news/2026/hello')
      expect((await at('blog/2026/hello/')).headers.get('location')).toBe('/news/2026/hello/')
      expect((await at('go//evil.com/')).headers.get('location')).toBe('/evil.com/')
      expect((await at('go/%5Cevil.com/')).status).toBe(404)
    })
  })

  it('gives the redirect path: the safe path with the trailing slash it was sent with', () => {
    expect(redirectPath('/')).toBe('/')
    expect(redirectPath('/about')).toBe('/about')
    expect(redirectPath('/about/')).toBe('/about/')
    expect(redirectPath('/about/?q=1#x')).toBe('/about/')
    expect(redirectPath('/a//b//')).toBe('/a/b/')
    expect(redirectPath('/a/./b/.')).toBe('/a/b/')
    expect(redirectPath('/a%2F..%2Fb/')).toBeNull()
    expect(redirectPath('/a%5Cb/')).toBeNull()
    expect(redirectPath('/a%00b/')).toBeNull()
  })
})

describe('pwf run', () => {
  it('serves a built folder until told to stop', async () => {
    const dir = await builtApp()
    const c = capture(dir)
    let seen: StaticServer | undefined
    const code = await runRun({ positionals: ['.'], flags: { port: '0' } }, c.io, {
      until: async (server) => {
        seen = server
        const res = await fetch(new URL('assets/runner.js', server.url))
        expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
      },
    })
    expect(code).toBe(0)
    expect(c.out[0]).toBe(`Serving . at ${seen?.url}`)
  })

  it('serves a .pwapp archive from memory', async () => {
    const dir = await tempDir()
    const file = join(dir, 'app.pwapp')
    await writeFile(file, await writePwpack(packFromRecord({ 'index.html': '<p>packed</p>', 'assets/runner.js': '' })))
    const code = await runRun({ positionals: ['app.pwapp'], flags: { port: '0' } }, capture(dir).io, {
      until: async (server) => {
        expect(await (await fetch(new URL('page', server.url))).text()).toBe('<p>packed</p>')
      },
    })
    expect(code).toBe(0)
  })

  it('stops on SIGINT by default', async () => {
    const dir = await builtApp()
    const c = capture(dir)
    const running = main(['run', '.', '--port', '0'], c.io)
    for (let i = 0; i < 100 && c.out.length === 0; i++) await new Promise((r) => setTimeout(r, 20))
    process.emit('SIGINT')
    expect(await running).toBe(0)
  })

  it('untilSignal resolves on SIGTERM and removes its listeners', async () => {
    const before = process.listenerCount('SIGTERM')
    const waiting = untilSignal()
    process.emit('SIGTERM')
    await waiting
    expect(process.listenerCount('SIGTERM')).toBe(before)
  })

  it('refuses what it cannot serve', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'x.pwapp'), await writePwpack(packFromRecord({ 'a.js': '' })))
    const c = capture(dir)
    expect(await main(['run'], c.io)).toBe(2)
    expect(await main(['run', '.', '--port', 'abc'], c.io)).toBe(2)
    expect(await main(['run', '.', '--port', '70000'], c.io)).toBe(2)
    expect(await main(['run', '.', '--port', '0'], c.io)).toBe(1)
    expect(c.err.join('\n')).toContain('has no index.html; build the app first')
    expect(await main(['run', 'x.pwapp', '--port', '0'], c.io)).toBe(1)
    expect(c.err.join('\n')).toContain('it is not a built pwapp')
    expect(await main(['run', 'nope', '--port', '0'], c.io)).toBe(1)
    expect(c.err.join('\n')).toContain('no such file or folder')
  })

  it('defaults the port', () => {
    expect(parsePort(undefined)).toBe(DEFAULT_RUN_PORT)
    expect(parsePort('0')).toBe(0)
  })
})

/**
 * `pwf run` and the app's records. A static serve has no record host, so every
 * entity source bound its fallback: no filter, no pager, the same row behind
 * every `?id=`. For an app folder (or its default build output) the records
 * are served read-only, through the same store and query path as `pwf dev`.
 */
describe('pwf run serves the app records read-only', () => {
  const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '__fixtures__')

  async function builtShop(): Promise<string> {
    const app = join(await tempDir(), 'shop')
    await cp(join(FIXTURES, 'l-shop'), app, { recursive: true })
    const out = join(app, '.pwf', 'out')
    await mkdir(join(out, 'pwpack', 'surfaces'), { recursive: true })
    await writeFile(join(out, 'index.html'), '<!doctype html><div id="root"></div>')
    await writeFile(
      join(out, 'pwpack', 'surfaces', 'home.receipt.json'),
      JSON.stringify({
        blocks: [],
        capabilities: [
          { capability: 'platform/persistence', config: { dataSources: [{ id: 'products', kind: 'entity', entityType: 'Product', fallback: [{ name: 'Sample' }] }] } },
        ],
      })
    )
    return app
  }

  it('finds the app folder of an app and of its default build output, and nothing else', async () => {
    const app = await builtShop()
    expect(await appFolderOf(app)).toBe(app)
    expect(await appFolderOf(join(app, '.pwf', 'out'))).toBe(app)
    expect(await appFolderOf(await builtApp())).toBeNull()
  })

  it("serves the local identity provider, though the build writes no auth.json", async () => {
    // `pwf build` leaves `pwpack/auth.json` to the publisher, so a static serve
    // of the build had no door: a sign-in app could not be run signed in.
    const app = await builtShop()
    // What `pwf build` writes for an app whose door it cannot ship.
    await writeFile(
      join(app, '.pwf', 'out', 'pwpack', 'project.json'),
      JSON.stringify({ entrySurfaceId: 'home', surfaceOrder: ['home'], identity: { required: false, topology: 'app', methods: ['password', 'alpha'], door: false } })
    )
    const c = capture(dirname(app))
    const code = await runRun({ positionals: [app], flags: { port: '0' } }, c.io, {
      until: async (server) => {
        const res = await fetch(new URL('pwpack/auth.json', server.url))
        expect(res.status).toBe(200)
        const door = (await res.json()) as { loginUrl?: string; sessionUrl?: string }
        expect(door.loginUrl).toBe('/_host/login')
        // The same development user as under pwf dev.
        const login = await fetch(new URL(door.loginUrl!.slice(1), server.url), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'dev@example.test', password: 'x' }),
        })
        expect(login.status).toBe(200)
        const session = (await login.json()) as { data: { token: string; principal: { email: string } } }
        expect(session.data.principal.email).toBe('dev@example.test')
        const who = await fetch(new URL('_host/session', server.url), { headers: { 'x-app-session': session.data.token } })
        expect(((await who.json()) as { data: { principal: { email: string } } }).data.principal.email).toBe('dev@example.test')
        // The build's "no door" is taken back, or the runner would never ask.
        const project = (await (await fetch(new URL('pwpack/project.json', server.url))).json()) as { identity: Record<string, unknown> }
        expect(project.identity).toEqual({ required: false, topology: 'app', methods: ['password', 'alpha'] })
        // A file neither built nor the host's is still a 404.
        expect((await fetch(new URL('pwpack/nothing.json', server.url))).status).toBe(404)
      },
    })
    expect(code).toBe(0)
  })

  it('answers a record address of a copied build with a JSON 404 that says why, never with index.html', async () => {
    const app = await builtShop()
    // The build output copied away from its app folder: no record host beside it.
    const copy = join(await tempDir(), 'site')
    await cp(join(app, '.pwf', 'out'), copy, { recursive: true })
    const c = capture(dirname(copy))
    const code = await runRun({ positionals: [copy], flags: { port: '0' } }, c.io, {
      until: async (server) => {
        for (const path of ['_host/records/Product', '_host/records/Product/p1', '_host']) {
          const res = await fetch(new URL(path, server.url))
          expect(res.status, path).toBe(404)
          expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
          const body = (await res.json()) as { error: { code: string; message: string } }
          expect(body.error.code).toBe('NO_RECORD_HOST')
          expect(body.error.message).toContain('pwf dev')
          expect(body.error.message).toContain('pwf run <app>')
        }
        // A write too: 404, not 405.
        expect((await fetch(new URL('_host/records/Product', server.url), { method: 'POST', body: '{}' })).status).toBe(404)
        // Page paths still get the shell.
        expect((await fetch(new URL('menu', server.url))).headers.get('content-type')).toBe('text/html; charset=utf-8')
      },
    })
    expect(code).toBe(0)
    expect(c.text()).not.toMatch(/records are served read-only/)
  })

  it('answers a host address its host does not serve with a JSON 404 too', async () => {
    const app = await builtShop()
    const code = await runRun({ positionals: [app], flags: { port: '0' } }, capture(dirname(app)).io, {
      until: async (server) => {
        const res = await fetch(new URL('_host/no/such/route', server.url))
        expect(res.status).toBe(404)
        expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      },
    })
    expect(code).toBe(0)
  })

  for (const served of ['app', 'build output']) {
    it(`reads through the dev query path and refuses writes — serving the ${served}`, async () => {
      const app = await builtShop()
      const target = served === 'app' ? app : join(app, '.pwf', 'out')
      const c = capture(dirname(app))
      const code = await runRun({ positionals: [target], flags: { port: '0' } }, c.io, {
        until: async (server) => {
          // The built receipt reads from the host instead of drawing its fallback.
          const receipt = (await (await fetch(new URL('pwpack/surfaces/home.receipt.json', server.url))).json()) as {
            capabilities: { config: { dataSources: { kind: string; endpoint: string }[] } }[]
          }
          expect(receipt.capabilities[0]!.config.dataSources[0]).toMatchObject({ kind: 'rest', endpoint: '/_host/records/Product' })

          // File order, filter and limit — the same answers as pwf dev.
          const all = (await (await fetch(new URL('_host/records/Product', server.url))).json()) as { data: { name: string }[] }
          expect(all.data.map((r) => r.name)).toEqual(['Tea', 'Coffee', 'Cocoa'])
          const q = new URLSearchParams({ filter: JSON.stringify({ field: 'price', operator: 'gte', value: 5 }), limit: '1' })
          const page = (await (await fetch(new URL(`_host/records/Product?${q}`, server.url))).json()) as { data: { name: string }[]; meta: { total: number } }
          expect(page.data.map((r) => r.name)).toEqual(['Coffee'])
          expect(page.meta.total).toBe(2)
          expect((await (await fetch(new URL('_host/records/Product/p1', server.url))).json())).toMatchObject({ id: 'p1' })

          // A write is refused in words.
          const post = await fetch(new URL('_host/records/Product', server.url), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Mate' }),
          })
          expect(post.status).toBe(403)
          const refusal = (await post.json()) as { error: { code: string; message: string } }
          expect(refusal.error.code).toBe('READ_ONLY')
          expect(refusal.error.message).toMatch(/read-only/)
          expect((await fetch(new URL('_host/records/Product/p1', server.url), { method: 'DELETE' })).status).toBe(403)
          const after = (await (await fetch(new URL('_host/records/Product', server.url))).json()) as { data: unknown[] }
          expect(after.data).toHaveLength(3)

          // E-2: SIGN-IN BEFORE READ-ONLY. Who may write is answered first,
          // exactly as under pwf dev: a signed-out write a member may make is
          // 401 (the app shows its sign-in prompt), not READ_ONLY.
          const order = (headers: Record<string, string> = {}): Promise<Response> =>
            fetch(new URL('_host/records/Order', server.url), {
              method: 'POST',
              headers: { 'content-type': 'application/json', ...headers },
              body: JSON.stringify({ item: 'Tea' }),
            })
          const signedOut = await order()
          expect(signedOut.status).toBe(401)
          expect(((await signedOut.json()) as { error: { code: string } }).error.code).toBe('SIGN_IN_REQUIRED')
          const login = await fetch(new URL('_host/login', server.url), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'member@example.com', password: 'x' }),
          })
          const token = ((await login.json()) as { data: { token: string } }).data.token
          const signedIn = await order({ 'x-app-session': token })
          expect(signedIn.status).toBe(403)
          expect(((await signedIn.json()) as { error: { code: string } }).error.code).toBe('READ_ONLY')
          // A write the member may not make at all is refused as under pwf dev.
          const review = await fetch(new URL('_host/records/Review', server.url), {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-app-session': token },
            body: JSON.stringify({}),
          })
          expect(((await review.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN')
        },
      })
      expect(code).toBe(0)
      expect(c.text()).toMatch(/records are served read-only/)
    })
  }
})
