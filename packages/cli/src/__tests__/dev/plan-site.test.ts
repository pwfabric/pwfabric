import { describe, expect, it } from 'vitest'
import type { AssembleDiagnostic } from '../../dev/diagnostics.js'
import { deriveCsp, engineCachePaths, headersFile } from '../../dev/csp.js'
import { pathsOverlap, planFrameAncestorsOf, planHeadersOf, planRedirectsOf, planScriptOrigins, planScriptsOf, redirectsFile } from '../../dev/plan-site.js'
import { parseRedirectsFile, redirectFor } from '../../commands/lib/static-server.js'

const check = <T>(read: (plan: unknown, d: AssembleDiagnostic[]) => T, plan: unknown): { value: T; codes: string[]; messages: string[] } => {
  const d: AssembleDiagnostic[] = []
  const value = read(plan, d)
  return { value, codes: d.map((x) => x.code), messages: d.map((x) => x.message) }
}

/** Characters that must never reach a line-and-field file a host reads. */
const UNSAFE = ['\u0000', '\u0085', '\u2028', '\n', ' ']

const script = { key: 'visits', src: 'https://cdn.example.com/tag.js', origins: { connect: ['https://collect.example.com'] }, consent: 'analytics' }

describe('plan scripts', () => {
  it('reads a well-formed script; origins and integrity are optional', () => {
    const r = check(planScriptsOf, { scripts: [{ ...script, integrity: 'sha384-abcd' }, { key: 'chat', src: 'https://chat.example.com:8443/c.js', consent: 'support' }] })
    expect(r.codes).toEqual([])
    expect(r.value).toEqual([{ ...script, integrity: 'sha384-abcd' }, { key: 'chat', src: 'https://chat.example.com:8443/c.js', consent: 'support' }])
  })

  it('reads none when the plan has none', () => {
    expect(check(planScriptsOf, {}).value).toEqual([])
    expect(check(planScriptsOf, undefined).value).toEqual([])
  })

  it.each([
    ['http:', { ...script, src: 'http://cdn.example.com/tag.js' }],
    ['a wildcard host', { ...script, src: 'https://*.example.com/tag.js' }],
    ['a user name and password', { ...script, src: 'https://user:pw@cdn.example.com/tag.js' }],
    ['an explicit default port (the parsed origin is not the written one)', { ...script, src: 'https://cdn.example.com:443/tag.js' }],
    ['an upper-case host', { ...script, src: 'https://CDN.example.com/tag.js' }],
    ['no path', { ...script, src: 'https://cdn.example.com' }],
    ['a wildcard declared origin', { ...script, origins: { script: ['*'] } }],
    ['a wildcard on a top-level domain', { ...script, origins: { connect: ['https://www.google.*'] } }],
    ['a wildcard that is a whole host', { ...script, origins: { connect: ['https://*'] } }],
    ['a wildcard script origin (script origins are exact)', { ...script, origins: { script: ['https://*.example.com'] } }],
    ['a declared origin with a path', { ...script, origins: { connect: ['https://collect.example.com/x'] } }],
    ['a directive a script does not take', { ...script, origins: { media: ['https://cdn.example.com'] } }],
    ['a relative src', { ...script, src: '/tag.js' }],
    ['a javascript: src', { ...script, src: 'javascript:alert(1)' }],
    ['an unknown member', { ...script, defer: true }],
    ['no key', { src: script.src, consent: 'analytics' }],
    ['no consent category', { key: 'visits', src: script.src }],
    ['a consent category that is not a name', { ...script, consent: 'Analytics Cookies' }],
    ['an integrity that is not SRI', { ...script, integrity: 'md5-abc' }],
  ])('refuses %s', (_why, entry) => {
    const r = check(planScriptsOf, { scripts: [entry] })
    expect(r.codes).toEqual(['PLAN_SCRIPT_INVALID'])
    expect(r.value).toEqual([])
  })

  it('refuses a key used twice', () => {
    expect(check(planScriptsOf, { scripts: [script, { ...script, src: 'https://cdn.example.com/b.js' }] }).codes).toEqual(['PLAN_SCRIPT_INVALID'])
  })

  it.each(UNSAFE)('refuses %j in a src or a declared origin', (c) => {
    expect(check(planScriptsOf, { scripts: [{ ...script, src: `https://cdn.example.com/t${c}ag.js` }] }).codes).toEqual(['PLAN_SCRIPT_INVALID'])
    expect(check(planScriptsOf, { scripts: [{ ...script, origins: { connect: [`https://collect.example.com${c}`] } }] }).codes).toEqual(['PLAN_SCRIPT_INVALID'])
  })

  it('names the field it refuses', () => {
    expect(check(planScriptsOf, { scripts: [script, { ...script, key: 'b', src: 'http://x.example.com/a.js' }] }).messages[0]).toMatch(/^scripts\[1\]\.src/)
  })

  it('puts src’s origin and the declared ones in the policy, exact, and nothing for a refused script', () => {
    const scripts = check(planScriptsOf, {
      scripts: [{ ...script, origins: { script: ['https://more.example.com'], connect: ['https://collect.example.com'], img: ['https://pixel.example.com'] } }, { key: 'evil', src: 'https://*.evil.example.com/a.js', consent: 'x' }],
    }).value
    const csp = deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [], scripts: planScriptOrigins(scripts) })
    expect(csp.directives['script-src']).toEqual(expect.arrayContaining(['https://cdn.example.com', 'https://more.example.com']))
    expect(csp.directives['connect-src']).toContain('https://collect.example.com')
    expect(csp.directives['img-src']).toContain('https://pixel.example.com')
    expect(csp.header).not.toContain('evil')
    expect(csp.header).not.toMatch(/\*/)
  })

  it('takes a leading *. host wildcard in a declared origin, into the policy as written', () => {
    const r = check(planScriptsOf, { scripts: [{ ...script, origins: { connect: ['https://*.google-analytics.com'], img: ['https://*.g.doubleclick.net'] } }] })
    expect(r.codes).toEqual([])
    const csp = deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [], scripts: planScriptOrigins(r.value) })
    expect(csp.directives['connect-src']).toContain('https://*.google-analytics.com')
    expect(csp.directives['img-src']).toContain('https://*.g.doubleclick.net')
  })

  it('puts a declared frame origin in frame-src (an iframe the script adds)', () => {
    const r = check(planScriptsOf, { scripts: [{ ...script, origins: { frame: ['https://td.doubleclick.net'] } }] })
    expect(r.codes).toEqual([])
    const csp = deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [], scripts: planScriptOrigins(r.value) })
    expect(csp.directives['frame-src']).toEqual(['https://td.doubleclick.net'])
  })
})

describe('plan frameAncestors', () => {
  const policies = (plan: unknown) => deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [], frameAncestors: check(planFrameAncestorsOf, plan).value })
  const ancestors = (policy: string): string | undefined => policy.split('; ').find((d) => d.startsWith('frame-ancestors'))

  it('names the listed sites and no other; the app’s own media keeps ’self’ beside them', () => {
    const plan = { frameAncestors: ['https://portal.example.org:8443', 'https://hub.example.com'] }
    expect(check(planFrameAncestorsOf, plan).codes).toEqual([])
    const csp = policies(plan)
    expect(ancestors(csp.header)).toBe('frame-ancestors https://hub.example.com https://portal.example.org:8443')
    expect(ancestors(csp.mediaHeader)).toBe("frame-ancestors 'self' https://hub.example.com https://portal.example.org:8443")
    expect(csp.meta).not.toContain('frame-ancestors')
  })

  it.each([['no plan', undefined], ['no list', {}], ['an empty list', { frameAncestors: [] }]])('%s: the policy is as before, closed to everyone', (_what, plan) => {
    expect(check(planFrameAncestorsOf, plan).codes).toEqual([])
    expect(policies(plan)).toEqual(deriveCsp({ importMapText: '{}', receipts: new Map(), engines: [], media: [] }))
    expect(ancestors(policies(plan).header)).toBe("frame-ancestors 'none'")
  })

  it.each([
    ['any site', '*'],
    ['any https site', 'https:'],
    ['a wildcard host', 'https://*.example.com'],
    ['a keyword', "'self'"],
    ['http', 'http://hub.example.com'],
    ['http on this computer', 'http://localhost:3000'],
    ['a host without its scheme', 'hub.example.com'],
    ['a path', 'https://hub.example.com/news'],
    ['a slash at the end', 'https://hub.example.com/'],
    ['an upper-case host', 'https://Hub.example.com'],
    ['the default port written out', 'https://hub.example.com:443'],
    ['a port that is none', 'https://hub.example.com:99999'],
    ['a number a browser reads as an address', 'https://1'],
    ['a user name', 'https://me@hub.example.com'],
    ['a second directive', 'https://hub.example.com; script-src *'],
    ['a second source', 'https://hub.example.com *'],
    ['a second header', 'https://hub.example.com\n  X-A: b'],
    ['a line break at the end', 'https://hub.example.com\n'],
    ['a value that is not a string', 7],
  ])('refuses %s, and then opens the app to nobody', (_what, entry) => {
    const plan = { frameAncestors: ['https://portal.example.org', entry] }
    const r = check(planFrameAncestorsOf, plan)
    expect(r.codes).toEqual(['PLAN_FRAME_ANCESTORS_INVALID'])
    expect(r.messages[0]).toMatch(/^frameAncestors\[1\]/)
    expect(ancestors(policies(plan).header)).toBe("frame-ancestors 'none'")
  })

  it('refuses a site listed twice, and a list that is not one', () => {
    expect(check(planFrameAncestorsOf, { frameAncestors: ['https://a.example.com', 'https://a.example.com'] }).codes).toEqual(['PLAN_FRAME_ANCESTORS_INVALID'])
    expect(check(planFrameAncestorsOf, { frameAncestors: 'https://a.example.com' }).codes).toEqual(['PLAN_FRAME_ANCESTORS_INVALID'])
  })
})

describe('plan headers', () => {
  const engine = [
    { path: '/*', headers: ['Content-Security-Policy'] },
    ...engineCachePaths(['index.html', 'about/index.html', '404.html']).map((path) => ({ path, headers: ['Cache-Control'] })),
  ]
  it('lets the app keep its own files longer, taking the default back first', () => {
    const d: AssembleDiagnostic[] = []
    const rules = planHeadersOf({ headers: [{ path: '/downloads/*', headers: { 'Cache-Control': 'public, max-age=86400' } }] }, d, engine)
    expect(d).toEqual([])
    expect(headersFile('x', 'y', rules).endsWith('/downloads/*\n  ! Cache-Control\n  Cache-Control: public, max-age=86400\n')).toBe(true)
  })
  it('still refuses a Cache-Control on a page or a runtime file: those stay the engine’s', () => {
    for (const path of ['/about/', '/', '/assets/*', '/*']) {
      const d: AssembleDiagnostic[] = []
      planHeadersOf({ headers: [{ path, headers: { 'Cache-Control': 'max-age=60' } }] }, d, engine)
      expect(d.map((x) => x.code), path).toEqual(['PLAN_HEADER_INVALID'])
    }
  })

  it('reads rules and writes them into the build’s own block for the same path, after its headers', () => {
    const r = check(planHeadersOf, { headers: [{ path: '/*', headers: { 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=()' } }] })
    expect(r.codes).toEqual([])
    const file = headersFile("default-src 'none'", "default-src 'none'", r.value)
    expect(file.startsWith("/*\n  Content-Security-Policy: default-src 'none'\n  Cache-Control: no-cache\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=()\n/assets/*\n")).toBe(true)
    expect(file.match(/^\/\*$/gm)).toHaveLength(1)
  })

  it.each([
    ['the policy', { 'Content-Security-Policy': "default-src *" }],
    ['the policy in another case', { 'content-security-policy': "default-src *" }],
    ['a take-back of the policy', { '!Content-Security-Policy': 'x' }],
    ['a name that is not a token', { 'X Bad': 'x' }],
    ['an empty value', { 'X-A': '' }],
    ['a value that is not a string', { 'X-A': 1 }],
  ])('refuses %s', (_why, headers) => {
    expect(check(planHeadersOf, { headers: [{ path: '/*', headers }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
  })

  it.each(UNSAFE.filter((c) => c !== ' '))('refuses %j in a header value, name or path', (c) => {
    expect(check(planHeadersOf, { headers: [{ path: '/*', headers: { 'X-A': `a${c}b` } }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
    expect(check(planHeadersOf, { headers: [{ path: '/*', headers: { [`X-A${c}`]: 'a' } }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
    expect(check(planHeadersOf, { headers: [{ path: `/a${c}b`, headers: { 'X-A': 'a' } }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
  })

  it('refuses a header the build sets on a path the rule matches too, and takes it elsewhere', () => {
    const engine = [{ path: '/assets/*', headers: ['Cache-Control'] }, { path: '/*', headers: ['Content-Security-Policy'] }]
    const read = (path: string, name: string) => {
      const d: AssembleDiagnostic[] = []
      planHeadersOf({ headers: [{ path, headers: { [name]: 'x' } }] }, d, engine)
      return d.map((x) => x.code)
    }
    expect(read('/*', 'Cache-Control')).toEqual(['PLAN_HEADER_INVALID'])
    expect(read('/assets/app.js', 'cache-control')).toEqual(['PLAN_HEADER_INVALID'])
    expect(read('/docs/*', 'Cache-Control')).toEqual([])
    expect(read('/*', 'Referrer-Policy')).toEqual([])
    expect(pathsOverlap('/blocks/*.mjs', '/*.json')).toBe(false)
    expect(pathsOverlap('/blocks/*.mjs', '/blocks/*')).toBe(true)
  })

  it('takes a space or a tab inside a value, never in a name or a path', () => {
    expect(check(planHeadersOf, { headers: [{ path: '/*', headers: { 'X-A': 'a b\tc' } }] }).codes).toEqual([])
    expect(check(planHeadersOf, { headers: [{ path: '/*', headers: { 'X A': 'a' } }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
    expect(check(planHeadersOf, { headers: [{ path: '/a b', headers: { 'X-A': 'a' } }] }).codes).toEqual(['PLAN_HEADER_INVALID'])
  })
})

describe('plan redirects', () => {
  it('reads redirects to a path or an address, 301 by default', () => {
    const r = check(planRedirectsOf, { redirects: [{ from: '/old', to: '/new/' }, { from: '/x/*', to: 'https://example.com/:splat', status: 308 }] })
    expect(r.codes).toEqual([])
    expect(redirectsFile(r.value)).toBe('/old /new/ 301\n/x/* https://example.com/:splat 308\n')
  })

  it.each([
    ['a from that is not a path', { from: 'old', to: '/' }],
    ['a protocol-relative target', { from: '/old', to: '//evil.example.com' }],
    ['a javascript: target', { from: '/old', to: 'javascript:alert(1)' }],
    ['a status that is not a redirect', { from: '/old', to: '/', status: 200 }],
    ['a 303', { from: '/old', to: '/', status: 303 }],
    ['a splat inside the path', { from: '/a/*/b', to: '/' }],
    ['a target that is its own from', { from: '/old', to: '/old' }],
  ])('refuses %s', (_why, entry) => {
    expect(check(planRedirectsOf, { redirects: [entry] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
  })

  it('refuses one from an address the app serves, and writes the rest under the app’s base', () => {
    const d: AssembleDiagnostic[] = []
    const r = planRedirectsOf({ redirects: [{ from: '/menu/', to: '/#/menu' }, { from: '/old', to: '/new/' }] }, d, (p) => p === '/menu/')
    expect(d.map((x) => x.code)).toEqual(['PLAN_REDIRECT_INVALID'])
    expect(redirectsFile(r, '/shop/')).toBe('/shop/old /shop/new/ 301\n')
  })

  it('refuses one from redirected twice', () => {
    expect(check(planRedirectsOf, { redirects: [{ from: '/a', to: '/b' }, { from: '/a', to: '/c' }] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
  })

  it.each(UNSAFE)('refuses %j in from or to', (c) => {
    expect(check(planRedirectsOf, { redirects: [{ from: `/a${c}b`, to: '/' }] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
    expect(check(planRedirectsOf, { redirects: [{ from: '/a', to: `/b${c}c` }] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
    expect(check(planRedirectsOf, { redirects: [{ from: '/a', to: `https://example.com/b${c}` }] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
  })

  it('is followed by pwf run as a static host follows _redirects', () => {
    const rules = parseRedirectsFile('# comment\n/old /new/ 301\n/blog/* https://blog.example.com/:splat 302\nbroken\n')
    expect(rules).toHaveLength(2)
    expect(redirectFor(rules, '/old')).toEqual({ location: '/new/', status: 301 })
    expect(redirectFor(rules, '/blog/2026/hello')).toEqual({ location: 'https://blog.example.com/2026/hello', status: 302 })
    expect(redirectFor(rules, '/other')).toBeUndefined()
  })

  it('never sends a visitor off the site through the splat', () => {
    const rules = parseRedirectsFile('/go/* /:splat 301\n/docs/* /docs/:splat 302\n/away/* https://blog.example.com/:splat 302\n')
    // A splat that begins like another host is read as a path of this one.
    expect(redirectFor(rules, '/go//evil.com')).toEqual({ location: '/evil.com', status: 301 })
    expect(redirectFor(rules, '/go/\\evil.com')).toEqual({ location: '/evil.com', status: 301 })
    expect(redirectFor(rules, '/go/\\/\\evil.com/x')).toEqual({ location: '/evil.com/x', status: 301 })
    expect(redirectFor(rules, '/go/%2F%2Fevil.com')).toEqual({ location: '/%2F%2Fevil.com', status: 301 })
    expect(redirectFor(rules, '/docs//evil.com')).toEqual({ location: '/docs/evil.com', status: 302 })
    // A control character in the splat: no redirect.
    for (const c of ['\n', '\r', '\t', '\u0000', '\u007f']) expect(redirectFor(rules, `/go/a${c}b`), JSON.stringify(c)).toBeUndefined()
    // An absolute target keeps its own host.
    expect(redirectFor(rules, '/away//evil.com')).toEqual({ location: 'https://blog.example.com/evil.com', status: 302 })
    // A hand-written target that is not this site's, root-relative in name only: no redirect.
    for (const to of ['/\\evil.com', '//evil.com/:splat', '/\\:splat']) expect(redirectFor(parseRedirectsFile(`/x/* ${to} 301\n`), '/x/y'), to).toBeUndefined()
    expect(redirectFor(parseRedirectsFile('/x /\\evil.com 301\n'), '/x')).toBeUndefined()
  })

  it('refuses a plan redirect whose site path a browser reads as another host', () => {
    for (const to of ['/\\evil.com', '/\\/evil.com', '/:splat']) {
      expect(check(planRedirectsOf, { redirects: [{ from: '/go/*', to }] }).codes, to).toEqual(['PLAN_REDIRECT_INVALID'])
    }
    expect(check(planRedirectsOf, { redirects: [{ from: '/a\\b', to: '/' }] }).codes).toEqual(['PLAN_REDIRECT_INVALID'])
    expect(check(planRedirectsOf, { redirects: [{ from: '/old/*', to: '/new/:splat' }] }).codes).toEqual([])
  })
})
