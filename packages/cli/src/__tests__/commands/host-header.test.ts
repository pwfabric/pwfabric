import { describe, expect, it } from 'vitest'
import { request } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { allowedHostName, hostHeaderAllowed } from '../../commands/lib/host-header.js'
import { startStaticServer } from '../../commands/lib/static-server.js'
import { safeReturnTo } from '../../host/http.js'
import { tempDir } from './helpers.js'

describe('hostHeaderAllowed', () => {
  it('takes this machine, any port, and the configured host', () => {
    for (const h of ['localhost', 'localhost:4600', '127.0.0.1:4600', '[::1]:4600', 'LOCALHOST:1']) expect(hostHeaderAllowed(h, '127.0.0.1'), h).toBe(true)
    expect(hostHeaderAllowed('dev.lan:4600', 'dev.lan')).toBe(true)
  })
  it('refuses any other name, a missing header and an address with userinfo', () => {
    for (const h of ['evil.example', 'evil.example:4600', 'localhost.evil.example', '127.0.0.1.evil.example', 'a@localhost', undefined, '']) expect(hostHeaderAllowed(h, '127.0.0.1'), String(h)).toBe(false)
  })
  it('on a wildcard bind takes IP literals but no DNS name', () => {
    expect(hostHeaderAllowed('192.168.1.5:4600', '0.0.0.0')).toBe(true)
    expect(hostHeaderAllowed('rebind.evil.example:4600', '0.0.0.0')).toBe(false)
  })
})

describe('extra allowed names (--allow-host)', () => {
  it('adds exactly the names given, with any port, and nothing else', () => {
    expect(hostHeaderAllowed('preview.test:4600', '127.0.0.1', ['preview.test'])).toBe(true)
    expect(hostHeaderAllowed('PREVIEW.test', '127.0.0.1', ['preview.test'])).toBe(true)
    for (const h of ['evil.example', 'xpreview.test', 'preview.test.evil.example', 'a.preview.test', 'a@preview.test']) {
      expect(hostHeaderAllowed(h, '127.0.0.1', ['preview.test']), h).toBe(false)
    }
    // On a wildcard bind a DNS name is still refused unless named.
    expect(hostHeaderAllowed('rebind.evil.example', '0.0.0.0', ['preview.test'])).toBe(false)
    expect(hostHeaderAllowed('preview.test', '0.0.0.0', ['preview.test'])).toBe(true)
  })
  it('the default list is empty: 4.4.0 behaviour', () => {
    expect(hostHeaderAllowed('preview.test', '127.0.0.1')).toBe(false)
  })
  it('takes only bare names', () => {
    expect(allowedHostName(' Preview.Test ')).toBe('preview.test')
    expect(allowedHostName('[::1]')).toBe('[::1]')
    for (const bad of ['', '*', '*.test', 'a.test:4600', 'a.test/x', 'http://a.test', 'a@b.test', 'null', 'a b']) expect(allowedHostName(bad), bad).toBeUndefined()
  })
})

describe('a local server and a foreign Host', () => {
  it('answers 403 to a Host that is not this machine and 200 to one that is', async () => {
    const dir = await tempDir()
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'index.html'), '<p>hi</p>')
    const server = await startStaticServer({ source: { dir }, port: 0 })
    try {
      const get = (host: string): Promise<number> =>
        new Promise((done, fail) => {
          const req = request({ host: '127.0.0.1', port: server.port, path: '/', headers: { host } }, (res) => {
            res.resume()
            res.on('end', () => done(res.statusCode ?? 0))
          })
          req.on('error', fail)
          req.end()
        })
      expect(await get('evil.example')).toBe(403)
      expect(await get(`localhost:${server.port}`)).toBe(200)
    } finally {
      await server.close()
    }
  })
})

describe('safeReturnTo', () => {
  it('keeps a path and refuses what a browser reads as another site', () => {
    expect(safeReturnTo('/a/b?c=1')).toBe('/a/b?c=1')
    for (const bad of ['//evil.com', '/\\evil.com', '/\t/evil.com', '/\n/evil.com', '/ /evil.com', '/\u0000x', 'https://evil.com', null]) expect(safeReturnTo(bad), String(bad)).toBe('/')
  })
})
