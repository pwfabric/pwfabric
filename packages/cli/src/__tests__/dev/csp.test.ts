import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { deriveCsp, engineHostOrigin, headersFile, originOf, scriptHash, serializeCsp } from '../../dev/csp.js'
import { robotsTxt } from '../../dev/documents.js'
import { headerPatternMatches, parseHeadersFile } from '../../commands/lib/static-server.js'

const base = { importMapText: '{"imports":{}}', receipts: new Map<string, unknown>(), engines: [], media: [] }

describe('content security policy', () => {
  it('hashes the inline import map exactly', () => {
    const digest = createHash('sha256').update('{"imports":{}}').digest('base64')
    expect(scriptHash('{"imports":{}}')).toBe(`'sha256-${digest}'`)
  })

  it('allows only the app itself when it declares nothing that leaves it', () => {
    const csp = deriveCsp(base)
    expect(csp.header).toBe(
      [
        "default-src 'none'",
        `script-src 'self' blob: ${scriptHash('{"imports":{}}')}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
      ].join('; ')
    )
    expect(csp.meta).not.toContain('frame-ancestors')
    expect(csp.unresolved).toEqual([])
  })

  it('collects the origins the app declares: data, engines, sign-in and media; fonts are its own', () => {
    const receipts = new Map<string, unknown>([
      [
        'home',
        {
          blocks: [
            { type: 'image', props: { src: 'https://img.example.com/a.png', href: 'https://elsewhere.example/x' } },
            { type: 'card', props: { ctaHref: 'https://link.example/' }, children: [{ type: 'video', props: { src: 'https://cdn.example.org/v.mp4' } }] },
          ],
          capabilities: [
            {
              capability: 'platform/persistence',
              config: {
                dataSources: [
                  { id: 'a', kind: 'rest', endpoint: 'https://api.example.com/v1/items?x=1' },
                  { id: 'b', kind: 'rest', endpoint: '/relative/path', upload: { path: 'uploads', origins: ['https://files.example.org'] } },
                  { id: 'c', kind: 'rest', endpoint: 'https://{{state.tenant}}.example.net/items' },
                  { id: 'd', kind: 'entity', entityType: 'Thing' },
                ],
              },
            },
          ],
        },
      ],
    ])
    const csp = deriveCsp({
      ...base,
      receipts,
      connections: { connections: [{ name: 'shop', config: { baseUrl: 'shop.example.com/api' } }, { name: 'tenant', config: {} }, { name: 'dev', config: { baseUrl: 'http://localhost:8787' } }] },
      engines: [
        { connection: 'shop', atomId: 'Shop', engine: { host: '{baseUrl}' } },
        { connection: 'tenant', atomId: 'Tenant', engine: { host: '{tenant}.example.org' } },
        { connection: 'dev', atomId: 'Dev', engine: { host: '{baseUrl}' } },
        { connection: 'acme', atomId: 'Acme', moduleUrl: 'engines/Acme.12345678.mjs' },
      ],
      envelopeAuth: { provider: 'password', loginUrl: 'https://session.example.com/app/w/p/login', startUrl: '/_auth/start' },
      authDefinition: { required: false, topology: 'external', issuer: { issuer: 'https://login.example.com/tenant/v2.0', clientId: 'x' } },
      media: [{ url: 'https://media.example.com/hero.webp' }, { url: 'pwpack/media/logo.png' }],
    })
    expect(csp.directives['connect-src']).toEqual([
      "'self'",
      'http://localhost:8787',
      'https://api.example.com',
      'https://files.example.org',
      'https://login.example.com',
      'https://session.example.com',
      'https://shop.example.com',
    ])
    expect(csp.directives['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://cdn.example.org', 'https://img.example.com', 'https://media.example.com'])
    expect(csp.directives['frame-src']).toEqual(['https://cdn.example.org', 'https://img.example.com', 'https://media.example.com'])
    expect(csp.directives['style-src']).toEqual(["'self'", "'unsafe-inline'"])
    expect(csp.directives['font-src']).toEqual(["'self'"])
    expect(csp.header).not.toMatch(/elsewhere\.example|link\.example/)
    expect(csp.unresolved.map((u) => [u.source, u.value])).toEqual([
      ['page:home', 'https://{{state.tenant}}.example.net/items'],
      ['connection:tenant', '{tenant}.example.org'],
      ['engine:Acme', 'engines/Acme.12345678.mjs'],
      ['auth', 'https://login.example.com/tenant/v2.0'],
    ])
  })

  it("signing out at the issuer opens nothing: the browser goes to that address, the page asks only the issuer's document", () => {
    const issuer = { issuer: 'https://id.example.com', clientId: 'x', authorizeUrl: 'https://id.example.com/a', tokenUrl: 'https://id.example.com/t' }
    const policy = (more: object): string => deriveCsp({ ...base, envelopeAuth: { provider: 'oauth2-pkce', ...issuer, ...more }, authDefinition: { topology: 'external', issuer: { ...issuer, ...more } } }).header
    expect(policy({ endSession: true })).toBe(policy({}))
    expect(policy({ endSession: 'https://out.example.com/logout' })).toBe(policy({}))
    expect(policy({})).toContain("connect-src 'self' https://id.example.com;")
  })

  it("a connection's origins open the directive each names, and only that one", () => {
    const csp = deriveCsp({
      ...base,
      connections: { connections: [{ name: 'market', origins: { img: ['https://media.example.com'], media: ['https://video.example.com'], frame: ['https://embed.example.com'] } }] },
    })
    expect(csp.directives['img-src']).toContain('https://media.example.com')
    expect(csp.directives['img-src']).not.toContain('https://video.example.com')
    expect(csp.directives['media-src']).toContain('https://video.example.com')
    expect(csp.directives['frame-src']).toEqual(['https://embed.example.com'])
    expect(csp.directives['connect-src']).toEqual(["'self'"])
  })

  it('adds the hosts authenticated media may be redirected to (media.hosts), filled from config', () => {
    const csp = deriveCsp({
      ...base,
      connections: { connections: [{ name: 'sp', config: { storeHost: 'files.example.com' } }] },
      engines: [{ connection: 'sp', atomId: 'Sp', engine: { host: 'api.example.com/v1.0', media: { fields: ['Image'], hosts: ['{storeHost}', '{missing}'] } } }],
    })
    expect(csp.directives['connect-src']).toContain('https://files.example.com')
    expect(csp.directives['connect-src']).toContain('https://api.example.com')
    expect(csp.unresolved.some((u) => u.value === '{missing}')).toBe(true)
  })
  it('a placeholder, a label or a sentence that looks like an address opens nothing; an address prop does', () => {
    const page = (props: Record<string, unknown>): Map<string, unknown> =>
      new Map([['p', { blocks: [{ type: 'form.input', props }] }]])
    const words = deriveCsp({
      ...base,
      receipts: page({ placeholder: 'https://api.provider.example/v1', label: 'https://label.example', helpText: 'https://help.example', alt: 'https://alt.example', note: 'see https://sentence.example/x for more' }),
    })
    // The same policy as an app with no such props: nothing but the app's own origin.
    expect(words.header).toBe(deriveCsp(base).header)
    expect(words.header).not.toMatch(/provider\.example|label\.example|alt\.example|sentence\.example/)
    const addresses = deriveCsp({ ...base, receipts: page({ src: 'https://cdn.example.com/a.png', poster: 'https://poster.example.com/p.jpg', embedUrl: 'https://embed.example.com/x' }) })
    expect(addresses.directives['img-src']).toEqual(expect.arrayContaining(['https://cdn.example.com', 'https://poster.example.com', 'https://embed.example.com']))
    expect(addresses.directives['frame-src']).toEqual(expect.arrayContaining(['https://embed.example.com']))
  })
  it('a field pattern or any text that only starts like an address opens nothing; a real image address still does (5.3)', () => {
    const page = (props: Record<string, unknown>): Map<string, unknown> => new Map([['p', { blocks: [{ type: 'form.input', props }] }]])
    for (const props of [{ pattern: 'https://.+' }, { pattern: 'https://example\\.com/.+' }, { mask: 'https://.+' }, { src: 'https://example\\.com/a.png' }]) {
      expect(deriveCsp({ ...base, receipts: page(props) }).header).toBe(deriveCsp(base).header)
    }
    const ok = deriveCsp({ ...base, receipts: page({ src: 'https://cdn.example.com:8443/a.png' }) })
    expect(ok.directives['img-src']).toEqual(expect.arrayContaining(['https://cdn.example.com:8443']))
  })

  it('an address whose origin is an expression is listed as unresolved with the directives a host extends', () => {
    const csp = deriveCsp({ ...base, receipts: new Map([['p', { blocks: [{ type: 'embed', props: { src: 'https://{{state.tenant}}.example.net/x' } }] }]]) })
    expect(csp.unresolved).toEqual([
      { source: 'page:p', value: 'https://{{state.tenant}}.example.net/x', reason: expect.any(String), directives: ['img-src', 'media-src', 'frame-src'] },
    ])
    // Not allowed until the host extends it: the policy has no frame-src at all.
    expect(csp.directives['frame-src']).toBeUndefined()
  })
  it('an expression written with spaces inside its braces is read as the same address', () => {
    const page = (src: string): Map<string, unknown> => new Map([['p', { blocks: [{ type: 'embed', props: { src } }] }]])
    for (const src of ['https://www.example.com/embed/{{ state.id }}', 'https://www.example.com/embed/{{  item.video.id  }}?autoplay=0']) {
      expect(deriveCsp({ ...base, receipts: page(src) }).directives['frame-src']).toEqual(['https://www.example.com'])
    }
    // The same in the origin: not guessed, listed as the spaceless one is.
    expect(deriveCsp({ ...base, receipts: page('https://{{ state.tenant }}.example.net/x') }).unresolved).toEqual([
      { source: 'page:p', value: 'https://{{ state.tenant }}.example.net/x', reason: expect.any(String), directives: ['img-src', 'media-src', 'frame-src'] },
    ])
  })
  it("allows framing the app's own media document, and only that", () => {
    // An embed showing the app's own PDF was refused: there was no frame-src at all.
    const page = (props: Record<string, unknown>): Map<string, unknown> =>
      new Map([['report', { blocks: [{ type: 'container', props: {}, children: [{ type: 'embed', props }] }] }]])
    expect(deriveCsp({ ...base, receipts: page({ src: 'pwpack/media/sprint-25.pdf' }) }).directives['frame-src']).toEqual(["'self'"])
    expect(deriveCsp({ ...base, receipts: page({ src: '/pwpack/media/terms.txt' }) }).directives['frame-src']).toEqual(["'self'"])
    // Same-origin HTML in a frame runs as the app: it never opens frame-src 'self'.
    expect(deriveCsp({ ...base, receipts: page({ src: '/pwpack/media/terms.html' }) }).directives['frame-src']).toBeUndefined()
    expect(deriveCsp({ ...base, receipts: page({ src: 'pwpack/media/terms.htm' }) }).directives['frame-src']).toBeUndefined()
    // An image of its own is not a frame; a link to the PDF is navigation, not a frame.
    expect(deriveCsp({ ...base, receipts: page({ src: 'pwpack/media/logo.svg' }) }).directives['frame-src']).toBeUndefined()
    expect(deriveCsp({ ...base, receipts: page({ href: 'pwpack/media/sprint-25.pdf' }) }).directives['frame-src']).toBeUndefined()
    // Nothing outside the media folder.
    expect(deriveCsp({ ...base, receipts: page({ src: 'pwpack/media/../project.html' }) }).directives['frame-src']).toBeUndefined()
  })

  it('adds the origins a placed block declares to their directives', () => {
    const csp = deriveCsp({
      ...base,
      blocks: [
        { atomId: 'media.interactive-map', origins: { frame: ['https://www.openstreetmap.org'], img: ['https://tile.openstreetmap.org'] } },
        { atomId: 'data.feed', origins: { connect: ['https://api.example.com'], media: ['https://cdn.example.com'], font: ['https://f.example.com'], style: ['https://s.example.com'] } as never },
        { atomId: 'text.title' },
      ],
    })
    expect(csp.directives['frame-src']).toEqual(['https://www.openstreetmap.org'])
    expect(csp.directives['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'])
    expect(csp.directives['media-src']).toEqual(["'self'", 'data:', 'blob:', 'https://cdn.example.com'])
    expect(csp.directives['connect-src']).toEqual(["'self'", 'https://api.example.com'])
    // A font origin opens nothing: font-src is 'self' only.
    expect(csp.directives['font-src']).toEqual(["'self'"])
    expect(csp.directives['style-src']).toEqual(["'self'", "'unsafe-inline'", 'https://s.example.com'])
  })

  it('adds the script origin a placed block declares to script-src, after the build’s own sources', () => {
    const csp = deriveCsp({ ...base, blocks: [{ atomId: 'embed.widget', origins: { script: ['https://widget.example.com'] } }] })
    const scripts = csp.directives['script-src'] as string[]
    expect(scripts.slice(0, 2)).toEqual(["'self'", 'blob:'])
    expect(scripts[scripts.length - 1]).toBe('https://widget.example.com')
    expect(deriveCsp(base).directives['script-src']).not.toContain('https://widget.example.com')
  })

  it('adds the origin of an absolute app icon to img-src, and none for an app file', () => {
    expect(deriveCsp({ ...base, favicon: 'https://cdn.example.com/i.png' }).directives['img-src']).toContain('https://cdn.example.com')
    expect(deriveCsp({ ...base, favicon: 'pwpack/media/i.png' }).directives['img-src']).toEqual(["'self'", 'data:', 'blob:'])
  })

  it('resolves engine hosts the way a reader does: https, except explicit http on loopback', () => {
    expect(engineHostOrigin('{baseUrl}', { baseUrl: 'api.example.com/v1' })).toBe('https://api.example.com')
    expect(engineHostOrigin('http://api.example.com', {})).toBe('https://api.example.com')
    expect(engineHostOrigin('http://127.0.0.1:9000/x', {})).toBe('http://127.0.0.1:9000')
    expect(engineHostOrigin('http://dev.localhost', {})).toBe('http://dev.localhost')
    expect(engineHostOrigin('{missing}.example.com', {})).toBeUndefined()
  })

  it('reads origins of absolute addresses only', () => {
    expect(originOf('https://a.example.com:8443/x?y#z')).toBe('https://a.example.com:8443')
    expect(originOf('/relative')).toBeNull()
    expect(originOf('https://{{x}}.example.com')).toBeUndefined()
  })

  it('writes the header file and leaves header-only directives out of a meta policy', () => {
    const headers = headersFile("default-src 'none'", "default-src 'none'; frame-ancestors 'self'")
    expect(headers.startsWith("/*\n  Content-Security-Policy: default-src 'none'\n")).toBe(true)
    expect(serializeCsp({ 'default-src': ["'none'"], 'frame-ancestors': ["'none'"], sandbox: ['allow-scripts'] }, { meta: true })).toBe(
      "default-src 'none'"
    )
  })

  it('writes one block per path: an app rule on /* joins the engine’s /* block, two app rules on one path join each other', () => {
    const file = headersFile("default-src 'none'", "default-src 'none'", [
      { path: '/*', headers: [['Permissions-Policy', 'camera=()']] },
      { path: '/docs/*', headers: [['X-Robots-Tag', 'noindex']] },
      { path: '/*', headers: [['X-Frame-Options', 'DENY'], ['Permissions-Policy', 'geolocation=()']] },
    ])
    const rules = parseHeadersFile(file)
    const paths = rules.map((r) => r.pattern)
    expect(paths.filter((p) => p === '/*')).toHaveLength(1)
    expect(new Set(paths).size).toBe(paths.length)
    expect(rules.find((r) => r.pattern === '/*')!.headers).toEqual([
      ['Content-Security-Policy', "default-src 'none'"],
      ['Cache-Control', 'no-cache'],
      ['Permissions-Policy', 'camera=()'],
      ['X-Frame-Options', 'DENY'],
    ])
    expect(rules.find((r) => r.pattern === '/docs/*')!.headers).toEqual([['X-Robots-Tag', 'noindex']])
  })

  it("E-1: the app's own media may be framed by the app, the page by nobody — one policy per path", () => {
    const csp = deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [] })
    expect(csp.header).toContain("frame-ancestors 'none'")
    expect(csp.mediaHeader).toBe(csp.header.replace("frame-ancestors 'none'", "frame-ancestors 'self'"))
    const rules = parseHeadersFile(headersFile(csp.header, csp.mediaHeader))
    // As a static host applies them: every matching rule in order, `! Name` detaching.
    const policiesOf = (path: string): string[] => {
      let values: string[] = []
      for (const r of rules) {
        if (!headerPatternMatches(r.pattern, path)) continue
        for (const [name, value] of r.headers) {
          if (name === '! Content-Security-Policy') values = []
          else if (name === 'Content-Security-Policy') values.push(value)
        }
      }
      return values
    }
    expect(policiesOf('/pwpack/media/print-issue-12.pdf')).toEqual([csp.mediaHeader])
    for (const p of ['/', '/index.html', '/menu', '/pwpack/project.json', '/assets/runner.js']) expect(policiesOf(p), p).toEqual([csp.header])
  })

  it('says how long each part of the folder may be kept, one Cache-Control per path', () => {
    const rules = parseHeadersFile(headersFile("default-src 'none'", "default-src 'none'"))
    // A static host applies every matching rule and joins a header two set,
    // honouring `! Name` (detach) in file order.
    const cacheOf = (path: string): string[] => {
      let values: string[] = []
      for (const r of rules) {
        if (!headerPatternMatches(r.pattern, path)) continue
        for (const [name, value] of r.headers) {
          if (name === '! Cache-Control') values = []
          else if (name === 'Cache-Control') values.push(value)
        }
      }
      return values
    }
    const immutable = ['public, max-age=31536000, immutable']
    expect(cacheOf('/assets/embed.1a2b3c4d.js')).toEqual(immutable)
    expect(cacheOf('/blocks/card.1a2b3c4d.mjs')).toEqual(immutable)
    expect(cacheOf('/engines/Acme.1a2b3c4d.mjs')).toEqual(immutable)
    expect(cacheOf('/capabilities/iban.1a2b3c4d.mjs')).toEqual(immutable)
    for (const p of ['/', '/index.html', '/blocks/manifest.json', '/engines/manifest.json', '/capabilities/manifest.json', '/shims/react.mjs', '/pwpack/project.json']) {
      expect(cacheOf(p), p).toEqual(['no-cache'])
    }
    expect(cacheOf('/pwpack/media/logo.svg')).toEqual(['public, max-age=3600'])
    // Every page of a path-routed app, and its file, without a rule of its own.
    for (const p of ['/hakkimizda/', '/hakkimizda/index.html', '/en/about/', '/404.html']) expect(cacheOf(p), p).toEqual(['no-cache'])
    // One rule per kind: the count does not grow with the pages.
    expect(rules).toHaveLength(6)
    expect(robotsTxt()).toBe('User-agent: *\nAllow: /\n')
  })
})
