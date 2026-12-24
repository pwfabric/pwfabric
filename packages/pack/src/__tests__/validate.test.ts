import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { isPackContentPath, packFromRecord, validatePack, type PackFolder, type PackValidation } from '../index.js'
import { CANONICAL_APP, CANONICAL_PACK, mediaPack } from '../__fixtures__/folders.js'

const codes = (v: PackValidation, severity?: string): string[] =>
  v.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code)

const withIdentity = (identity: unknown, extra: Record<string, string> = {}): PackValidation =>
  validatePack(packFromRecord({ 'pwpack.json': JSON.stringify(identity && typeof identity === 'object' && !Array.isArray(identity) ? {runtime:'5',formatVersion:'1.3',...identity} : identity), ...extra }))

describe('validatePack — valid folders', () => {
  it('accepts the canonical app with no issues', () => {
    const v = validatePack(packFromRecord(CANONICAL_APP))
    expect(v.issues).toEqual([])
    expect(v.ok).toBe(true)
    expect(v.layout).toBe('canonical')
    expect(v.identity?.app?.entry).toBe('home')
    expect(v.atoms).toHaveLength(9)
  })

  it('accepts a plain canonical pack', () => {
    const v = validatePack(packFromRecord(CANONICAL_PACK))
    expect(v.ok).toBe(true)
    expect(v.issues).toEqual([])
  })

  it('reports an identity-only folder as empty layout', () => {
    expect(withIdentity({ id: 'x', version: '1' }).layout).toBe('empty')
  })
})

describe('validatePack — identity', () => {
  it('requires pwpack.json', () => {
    const v = validatePack(packFromRecord({ 'atoms/icons/icons.json': '{}' }))
    expect(v.ok).toBe(false)
    expect(codes(v, 'error')).toEqual(['IDENTITY_MISSING'])
    expect(v.identity).toBeNull()
  })

  it('reports pwpack.json that is not JSON', () => {
    const v = validatePack(packFromRecord({ 'pwpack.json': '{ nope' }))
    expect(codes(v, 'error')).toEqual(['IDENTITY_INVALID'])
  })

  it('reports each schema issue', () => {
    const v = withIdentity({ id: '', version: 1, requires: [{ id: '@pwpack/a', range: 'not a range' }] })
    expect(codes(v, 'error').every((c) => c === 'IDENTITY_INVALID')).toBe(true)
    expect(v.issues.length).toBeGreaterThanOrEqual(3)
    expect(v.issues.some((i) => i.message.includes('requires'))).toBe(true)
  })

  it('rejects a newer major or a malformed format version, and reads any later 1.x', () => {
    expect(codes(withIdentity({ id: 'x', version: '1', formatVersion: '2.0' }))).toEqual(['FORMAT_VERSION_UNSUPPORTED'])
    expect(codes(withIdentity({ id: 'x', version: '1', formatVersion: '1.03' }))).toEqual(['FORMAT_VERSION_UNSUPPORTED'])
    // A 1.x minor only adds: a 5.x reader takes 1.4 and later.
    expect(codes(withIdentity({ id: 'x', version: '1', formatVersion: '1.7' }))).not.toContain('FORMAT_VERSION_UNSUPPORTED')
    expect(codes(withIdentity({ id: 'x', version: '1', formatVersion: '1.3' }))).not.toContain('FORMAT_VERSION_UNSUPPORTED')
  })

  it('parses listing fields but rejects older formats', () => {
    const listed = { name: 'Shop', description: 'Blocks for a shop.', category: 'solutions', tokens: ['--pw-color-primary-ink'] }
    for (const formatVersion of ['1.1', '1.0']) {
      const v = withIdentity({ id: 'x', version: '1', formatVersion, ...listed })
      expect(codes(v,'error'), formatVersion).toEqual(['FORMAT_VERSION_UNSUPPORTED'])
      expect(v.identity).toMatchObject(listed)
    }
  })

  it('reports a malformed listing member or token as IDENTITY_INVALID, naming the member', () => {
    const v = withIdentity({ id: 'x', version: '1', name: '', category: 'E-Commerce', tokens: ['pw-color'] })
    expect(codes(v, 'error')).toEqual(['IDENTITY_INVALID', 'IDENTITY_INVALID', 'IDENTITY_INVALID'])
    expect(v.issues.map((i) => i.message)).toEqual([
      'pwpack.json name: name must be a non-empty string',
      'pwpack.json category: category must be one of foundation, widgets, themes, patterns, connectors, capabilities, solutions',
      'pwpack.json tokens.0: each token must be a CSS custom property name, e.g. "--pw-color-primary-ink"',
    ])
  })

  it('ignores tooling package.json', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'package.json': '{}' })
    expect(v.ok).toBe(true)
    expect(codes(v, 'info')).toEqual([])
  })
})

describe('validatePack — app', () => {
  const app = (entry: string, surfaceOrder: string[], surfaces: string[]): PackValidation =>
    withIdentity(
      { id: 'x', version: '1', app: { entry, surfaceOrder } },
      Object.fromEntries(surfaces.map((s) => [`app/surfaces/${s}.receipt.json`, '{}']))
    )

  it('requires a receipt for the entry and for every ordered surface', () => {
    const v = app('home', ['home', 'about'], ['about'])
    expect(codes(v, 'error')).toEqual(['APP_SURFACE_MISSING'])
    expect(v.issues[0]?.path).toBe('app/surfaces/home.receipt.json')
    expect(codes(app('home', ['home', 'about', 'gone'], ['home', 'about']), 'error')).toEqual(['APP_SURFACE_MISSING'])
  })

  it('warns when the entry is not in the order, or a key repeats', () => {
    expect(codes(app('home', ['about'], ['home', 'about']))).toEqual(['APP_ENTRY_NOT_IN_ORDER'])
    expect(codes(app('home', ['home', 'home'], ['home']))).toEqual(['APP_SURFACE_DUPLICATE'])
  })

  it('refuses a block folder whose entry is not component.tsx, naming the file it has', () => {
    const identity = { id: 'x', version: '1' }
    const manifest = JSON.stringify({ id: 'content.price', kind: 'block', definition: { props: [] } })
    const v = withIdentity(identity, { 'atoms/blocks/content/price/manifest.json': manifest, 'atoms/blocks/content/price/component.ts': 'export default 1' })
    expect(codes(v, 'error')).toEqual(['BLOCK_ENTRY_MISSING'])
    expect(v.issues.find((i) => i.code === 'BLOCK_ENTRY_MISSING')?.message).toContain('it has component.ts')
    expect(codes(withIdentity(identity, { 'atoms/blocks/content/price/manifest.json': manifest, 'atoms/blocks/content/price/component.tsx': 'export default 1' }), 'error')).toEqual([])
  })

  it('refuses a behavior listening to a dotted 4.x event name, which never fires', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }
    const page = (event: string): PackValidation =>
      withIdentity(identity, {
        'app/surfaces/home.receipt.json': JSON.stringify({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { behaviors: [{ id: 'b', event, action: { type: 'setState', key: 'x', value: 1 } }] } }] }),
      })
    expect(codes(page('block.click'), 'error')).toEqual(['BEHAVIOR_EVENT_INVALID'])
    expect(codes(page('click'), 'error')).toEqual(['BEHAVIOR_EVENT_INVALID'])
    expect(codes(page('block:click'))).toEqual([])
  })

  it('warns on wiring written at a receipt\'s top level, where a pattern keeps it and a runner does not read it', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }
    const page = (receipt: unknown): PackValidation => withIdentity(identity, { 'app/surfaces/home.receipt.json': JSON.stringify(receipt) })
    const v = page({ blocks: [], dataSources: [{ id: 'list', kind: 'entity', entityType: 'X' }], formBindings: [] })
    expect(codes(v)).toEqual(['RECEIPT_WIRING_MISPLACED', 'RECEIPT_WIRING_MISPLACED'])
    expect(v.issues[0]?.message).toContain('"platform/persistence"')
    expect(v.issues[1]?.message).toContain('"platform/entities"')
    // In its capabilities, and other catalogue metadata at the top, it is quiet (receipt §1).
    expect(codes(page({ blocks: [], tags: ['x'], capabilities: [{ capability: 'platform/persistence', config: { dataSources: [] } }] }))).toEqual([])
    // The layout is a receipt too.
    expect(codes(withIdentity(identity, { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/layout.receipt.json': JSON.stringify({ blocks: [{ type: 'pw:page' }], behaviors: [] }) }))).toEqual(['RECEIPT_WIRING_MISPLACED'])
  })

  it('warns on a receipt the app does not serve (its key is not in the order)', () => {
    const v = app('home', ['home'], ['home', 'menu'])
    expect(v.ok).toBe(true)
    expect(codes(v)).toEqual(['APP_SURFACE_NOT_SERVED'])
    expect(v.issues[0]?.path).toBe('app/surfaces/menu.receipt.json')
    // The entry is served even when the order forgot it (that has its own warning).
    expect(codes(app('home', ['about'], ['home', 'about']))).toEqual(['APP_ENTRY_NOT_IN_ORDER'])
  })

  it('an app.notFound surface is served without being a route', () => {
    const declared = (notFound: string, order: string[], surfaces: string[]): PackValidation =>
      withIdentity(
        { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: order, notFound } },
        Object.fromEntries(surfaces.map((s) => [`app/surfaces/${s}.receipt.json`, '{}']))
      )
    // Its receipt is not "not served".
    expect(codes(declared('missing', ['home'], ['home', 'missing']))).toEqual([])
    // It must exist…
    expect(codes(declared('missing', ['home'], ['home']), 'error')).toEqual(['APP_SURFACE_MISSING'])
    // …and must not also be a route, or its address answers "found".
    expect(codes(declared('home', ['home'], ['home']))).toEqual(['APP_NOT_FOUND_IS_A_ROUTE'])
  })

  it('an app.signIn surface is served without being a route', () => {
    const declared = (signIn: string, order: string[], surfaces: string[]): PackValidation =>
      withIdentity(
        { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: order, signIn } },
        Object.fromEntries(surfaces.map((s) => [`app/surfaces/${s}.receipt.json`, '{}']))
      )
    expect(codes(declared('sign-in', ['home'], ['home', 'sign-in']))).toEqual([])
    expect(codes(declared('sign-in', ['home'], ['home']), 'error')).toEqual(['APP_SURFACE_MISSING'])
    expect(codes(declared('home', ['home'], ['home']))).toEqual(['APP_SIGN_IN_IS_A_ROUTE'])
  })

  it('accepts app/content for a shared entity with UUID ids', () => {
    const v = withIdentity({ id: 'x', version: '1' }, {
      'app/definitions/entities.json': JSON.stringify({ entities: [{ typeId: 'Product', fields: [] }] }),
      'app/content/Product.json': JSON.stringify({ data: [{ id: '0b7d1c56-3f7e-4a52-9a0c-1f2e3d4c5b6a', name: 'Tea' }] }),
    })
    expect(v.issues).toEqual([])
  })

  it('refuses app/content that is undeclared, misshaped, or without stable ids', () => {
    const entities = JSON.stringify({ entities: [{ typeId: 'Product', fields: [] }, { typeId: 'Order', fields: [] }] })
    const id = '0b7d1c56-3f7e-4a52-9a0c-1f2e3d4c5b6a'
    const v = withIdentity({ id: 'x', version: '1' }, {
      'app/definitions/entities.json': entities,
      'app/content/Ghost.json': JSON.stringify({ data: [] }),
      'app/content/Product.json': JSON.stringify({ data: [{ id: 'p1' }, { name: 'no id' }, { id }, { id: id.toUpperCase() }] }),
      'app/content/notes.md': 'x',
    })
    expect(v.issues.map((i) => `${i.severity}:${i.code}:${i.path}`)).toEqual([
      'error:APP_CONTENT_UNDECLARED:app/content/Ghost.json',
      'error:APP_CONTENT_ID:app/content/Product.json',
      'error:APP_CONTENT_ID:app/content/Product.json',
      'error:APP_CONTENT_ID:app/content/Product.json',
      'warning:APP_UNEXPECTED_FILE:app/content/notes.md',
    ])
    expect(withIdentity({ id: 'x', version: '1' }, {
      'app/definitions/entities.json': entities,
      'app/content/Product.json': JSON.stringify([{ id }]),
    }).issues.map((i) => i.code)).toEqual(['APP_CONTENT_INVALID'])
  })

  it('checks access rules: entity, subject and verbs (definitions, `access`)', () => {
    const entities = JSON.stringify({ entities: [{ typeId: 'Booking', displayName: 'Booking request', fields: [] }, { typeId: 'Product', fields: [] }] })
    const auth = (rules: unknown[]): string => JSON.stringify({ topology: 'app', methods: ['password'], access: { roles: ['staff'], rules } })
    const codes = (rules: unknown[]): string[] =>
      withIdentity({ id: 'x', version: '1' }, { 'app/definitions/entities.json': entities, 'app/definitions/auth.json': auth(rules) })
        .issues.map((i) => i.message)
    expect(codes([
      { subject: 'public', model: 'Booking', rule: 'create, count' },
      { subject: 'member', model: 'booking request', rule: 'read own' },
      { subject: 'staff', model: 'Booking', rule: 'read update' },
    ])).toEqual([])
    const bad = codes([
      { subject: 'customer', model: 'Order', rule: 'sees their own orders' },
      { subject: 'anyone', model: 'Product', rule: 'read' },
    ])
    expect(bad).toEqual([
      expect.stringContaining('names "Order"'),
      expect.stringContaining('is for "customer"'),
      expect.stringContaining('not verbs (sees, their, orders)'),
      expect.stringContaining('has no verb'),
      expect.stringContaining('is for "anyone"'),
    ])
  })

  it('warns when content fills a collection only `own` readers reach', () => {
    const id = '0b7d1c56-3f7e-4a52-9a0c-1f2e3d4c5b6a'
    const files = (rules: unknown[]): Record<string, string> => ({
      'app/definitions/entities.json': JSON.stringify({ entities: [{ typeId: 'Note', fields: [] }] }),
      'app/definitions/auth.json': JSON.stringify({ topology: 'app', methods: ['password'], access: { rules } }),
      'app/content/Note.json': JSON.stringify({ data: [{ id }] }),
    })
    const issues = (rules: unknown[]): string[] => withIdentity({ id: 'x', version: '1' }, files(rules)).issues.map((i) => `${i.severity}:${i.code}`)
    expect(issues([{ subject: 'member', model: 'Note', rule: 'read own' }])).toEqual(['warning:APP_CONTENT_UNREADABLE'])
    expect(issues([{ subject: 'member', model: 'Note', rule: 'read own' }, { subject: 'public', model: 'Note', rule: 'list' }])).toEqual([])
    expect(issues([])).toEqual([])
  })

  it('reports an address that would receive a token over plain http, as an error; loopback is fine', () => {
    const files = (auth: unknown, connections?: unknown): Record<string, string> => ({
      'app/definitions/auth.json': JSON.stringify(auth),
      ...(connections ? { 'app/definitions/connections.json': JSON.stringify(connections) } : {}),
    })
    const codes = (auth: unknown, connections?: unknown): string[] => withIdentity({ id: 'x', version: '1' }, files(auth, connections)).issues.filter((i) => i.code === 'INSECURE_TOKEN_URL').map((i) => `${i.severity}:${i.message.split(' must')[0]}`)
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', apiBase: 'https://api.example' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'http://localhost:4600', clientId: 'c', apiBase: 'http://127.0.0.1:4000' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'http://id.example', clientId: 'c', tokenUrl: 'http://id.example/t', apiBase: 'http://api.example' } })).toEqual([
      'error:app/definitions/auth.json issuer.issuer', 'error:app/definitions/auth.json issuer.tokenUrl', 'error:app/definitions/auth.json issuer.apiBase',
    ])
    // The end-session address receives an ID token; `true` is no address, and a word is none either.
    for (const [endSession, found] of [[true, 0], [false, 0], ['https://id.example/logout', 0], ['http://localhost:4600/logout', 0], ['http://id.example/logout', 1], ['true', 1]] as const) {
      expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', endSession } })).toEqual(found ? ['error:app/definitions/auth.json issuer.endSession'] : [])
    }
    // A resource (RFC 8707) may be any absolute URI: a URN is not an address a token is sent to.
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', resource: 'urn:example:platform', doorScope: 'urn:example:platform/.default' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', resource: 'api://example' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', resource: 'https://api.example' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', resource: 'http://localhost:4000' } })).toEqual([])
    expect(codes({ topology: 'external', issuer: { issuer: 'https://id.example', clientId: 'c', resource: 'http://api.example' } })).toEqual(['error:app/definitions/auth.json issuer.resource'])
    expect(codes({ providers: [{ id: 'a', label: 'A', kind: 'oauth2', clientId: 'c', authorizeUrl: 'https://i.example/a', tokenUrl: 'http://i.example/t', userinfoUrl: 'https://i.example/u', emailLookup: { url: 'http://i.example/e' } }] })).toEqual([
      'error:app/definitions/auth.json providers[0].tokenUrl', 'error:app/definitions/auth.json providers[0].emailLookup.url',
    ])
    expect(codes({ methods: ['password'] }, { connections: [{ name: 'shop', resource: 'http://shop.example/api' }, { name: 'dev', resource: 'http://localhost:5000' }] })).toEqual(['error:app/definitions/connections.json connections[0].resource'])
  })

  it("checks an aggregate rule's fields: declared, and never an identity field", () => {
    const files = (rules: unknown[]): Record<string, string> => ({
      'app/definitions/entities.json': JSON.stringify({
        entities: [{ typeId: 'Vote', fields: [{ name: 'option', type: 'text' }, { name: 'voter', type: 'text' }, { name: 'by', type: 'text', server: 'owner' }] }],
      }),
      'app/definitions/auth.json': JSON.stringify({ topology: 'app', methods: ['password'], access: { rules } }),
    })
    const issues = (aggregate: unknown, rule = 'aggregate'): string[] =>
      withIdentity({ id: 'x', version: '1' }, files([{ subject: 'public', model: 'Vote', rule, aggregate }])).issues.map((i) => `${i.severity}:${i.code}`)
    expect(issues({ fields: ['option'], minGroup: 3 })).toEqual([])
    expect(issues({ fields: ['voter'] })).toEqual(['error:APP_ACCESS_AGGREGATE'])
    expect(issues({ fields: ['by'] })).toEqual(['error:APP_ACCESS_AGGREGATE'])
    expect(issues({ fields: ['nope'] })).toEqual(['error:APP_ACCESS_AGGREGATE'])
    expect(issues({ fields: ['option'], minGroup: 0 })).toEqual(['error:APP_ACCESS_AGGREGATE'])
    expect(issues({ fields: ['option'] }, 'count')).toEqual(['warning:APP_ACCESS_AGGREGATE'])
  })

  it("checks an access rule's match, and counts content it assigns as readable", () => {
    const id = '0b7d1c56-3f7e-4a52-9a0c-1f2e3d4c5b6a'
    const files = (rules: unknown[]): Record<string, string> => ({
      'app/definitions/entities.json': JSON.stringify({
        entities: [{ typeId: 'Invoice', fields: [{ name: 'customerEmail', type: 'email' }, { name: 'by', type: 'text', server: 'owner' }] }],
      }),
      'app/definitions/auth.json': JSON.stringify({ topology: 'app', methods: ['password'], access: { rules } }),
      'app/content/Invoice.json': JSON.stringify({ data: [{ id, customerEmail: 'ali@example.com' }] }),
    })
    const issues = (rules: unknown[]): string[] =>
      withIdentity({ id: 'x', version: '1' }, files(rules)).issues.map((i) => `${i.severity}:${i.code}:${i.message.replace(/^.*?match/, 'match')}`)
    const rule = (match: unknown) => [{ subject: 'member', model: 'Invoice', rule: 'read', match }]
    expect(issues(rule({ field: 'customerEmail', equals: '$caller.email' }))).toEqual([])
    // A broken match grants nothing, so the shipped invoice is readable by nobody.
    expect(issues(rule({ field: 'customerEmail', equals: '$caller.name' }))).toEqual([
      expect.stringMatching(/^error:APP_ACCESS_MATCH:match\.equals is "\$caller\.name"/),
      expect.stringContaining('warning:APP_CONTENT_UNREADABLE'),
    ])
    expect(issues(rule({ field: 'nope', equals: '$caller.id' }))[0]).toMatch(/APP_ACCESS_MATCH:match\.field "nope" is not a field/)
    expect(issues(rule({ field: 'by', equals: '$caller.id' }))[0]).toMatch(/APP_ACCESS_MATCH:match\.field "by" is set by the server/)
    expect(issues(rule('customerEmail'))[0]).toMatch(/^error:APP_ACCESS_MATCH/)
  })

  it('warns when a unique key on the owner cannot hold for visitors who may create', () => {
    const files = (rules: unknown[]): Record<string, string> => ({
      'app/definitions/entities.json': JSON.stringify({
        entities: [{ typeId: 'Vote', unique: [['voter', 'entry']], fields: [{ name: 'entry', type: 'text' }, { name: 'voter', type: 'text', server: 'owner' }] }],
      }),
      'app/definitions/auth.json': JSON.stringify({ topology: 'app', methods: ['password'], access: { rules } }),
    })
    const issues = (rules: unknown[]): string[] => withIdentity({ id: 'x', version: '1' }, files(rules)).issues.map((i) => `${i.severity}:${i.code}`)
    expect(issues([{ subject: 'public', model: 'Vote', rule: 'create' }])).toEqual(['warning:APP_UNIQUE_UNENFORCED'])
    expect(issues([{ subject: 'member', model: 'Vote', rule: 'create, read own' }])).toEqual([])
  })

  it('warns on files under app/surfaces that are not receipts', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'app/surfaces/notes.md': 'x', 'app/surfaces/a/notes.json': '{}', 'app/surfaces/a/.b.receipt.json': '{}' })
    expect(codes(v)).toEqual(['APP_UNEXPECTED_FILE', 'APP_UNEXPECTED_FILE', 'APP_UNEXPECTED_FILE'])
  })

  it('reads a receipt in a folder of app/surfaces as page folder/key', () => {
    const files = { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/surfaces/docs/intro.receipt.json': '{"blocks":[]}' }
    expect(codes(withIdentity({ id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'docs/intro'] } }, files))).toEqual([])
    // Not in the order: the same warning as a page at the top.
    const v = withIdentity({ id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }, files)
    expect(codes(v)).toEqual(['APP_SURFACE_NOT_SERVED'])
    expect(v.issues[0]?.message).toContain('"docs/intro"')
    // Named in the order without its receipt.
    expect(codes(withIdentity({ id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'docs/gone'] } }, files), 'error')).toEqual(['APP_SURFACE_MISSING'])
  })

  it('accepts a public/ folder: files copied, as they are, to the served app', () => {
    const v = validatePack(packFromRecord({ ...CANONICAL_APP, 'public/google123.html': 'x', 'public/.well-known/security.txt': 'x' }))
    expect(v.issues).toEqual([])
  })

  describe('public files', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'docs'] } }
    const receipts = { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/surfaces/docs.receipt.json': '{"blocks":[]}' }
    const withPublic = (files: Record<string, string>, severity = 'error'): string[] => codes(withIdentity(identity, { ...receipts, ...files }), severity)

    it('refuses a path the build writes: a fixed file, a runtime folder, a page document', () => {
      for (const path of ['index.html', '404.html', '_headers', '_redirects', 'robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt', 'assets/a.css', 'pwpack/x.json', 'shims/y.json', 'docs/index.html']) {
        expect(withPublic({ [`public/${path}`]: 'x' }), path).toEqual(['APP_PUBLIC_RESERVED'])
      }
    })

    it('accepts a file beside a page document, and paths that only look alike', () => {
      expect(withPublic({ 'public/docs/diagram.png': 'x', 'public/Index.html': 'x', 'public/about/index.html': 'x' })).toEqual([])
    })

    it('refuses script: a script file, or markup with a script element, an on attribute or a javascript: URL', () => {
      for (const [path, body] of [
        ['public/widget.js', 'x'],
        ['public/a.MJS', 'x'],
        ['public/calc.wasm', 'x'],
        ['public/page.html', '<p>hi</p><SCRIPT>alert(1)</SCRIPT>'],
        ['public/logo.svg', '<svg onLoad="x()"></svg>'],
        ['public/link.htm', '<a href="JavaScript:alert(1)">x</a>'],
        ['public/feed.xml', '<x><script/></x>'],
      ]) {
        expect(withPublic({ [path as string]: body as string }), path).toEqual(['APP_PUBLIC_SCRIPT'])
      }
      expect(withPublic({ 'public/verify.html': '<html><body>google-site-verification: verify.html</body></html>' })).toEqual([])
    })
  })

  describe('the layout (app/layout.receipt.json)', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }
    const receipts = { 'app/surfaces/home.receipt.json': '{"blocks":[]}' }
    const withLayout = (layout: unknown): string[] => codes(withIdentity(identity, { ...receipts, 'app/layout.receipt.json': JSON.stringify(layout) }))

    it('accepts one page slot at any depth, and an app without a layout', () => {
      expect(withLayout({ blocks: [{ id: 'nav', type: 'navbar' }, { id: 'main', type: 'section', children: [{ type: 'pw:page', id: 'slot' }] }] })).toEqual([])
      expect(codes(withIdentity(identity, receipts))).toEqual([])
    })

    it('refuses no slot, two slots, a slot with more than type and id, and a slot inside a repeat (APP_LAYOUT_SLOT)', () => {
      expect(withLayout({ blocks: [{ id: 'nav', type: 'navbar' }] })).toEqual(['APP_LAYOUT_SLOT'])
      expect(withLayout({ blocks: [{ type: 'pw:page' }, { type: 'pw:page' }] })).toEqual(['APP_LAYOUT_SLOT'])
      expect(withLayout({ blocks: [{ type: 'pw:page', props: { x: 1 } }] })).toEqual(['APP_LAYOUT_SLOT'])
      expect(withLayout({ blocks: [{ id: 'r', type: 'repeater', repeat: '{{state.tabs}}', children: [{ type: 'pw:page' }] }] })).toEqual(['APP_LAYOUT_SLOT'])
    })

    it('reports a layout that is not JSON once, as JSON_INVALID', () => {
      expect(codes(withIdentity(identity, { ...receipts, 'app/layout.receipt.json': '{' }))).toEqual(['JSON_INVALID'])
    })
  })

  describe('locales (envelope §2.3)', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'pricing'] } }
    const plan = { title: 'x', locales: ['en', 'de'], defaultLocale: 'en' }
    const base = {
      'app/plan.json': JSON.stringify(plan),
      'app/surfaces/home.receipt.json': '{"blocks":[]}',
      'app/surfaces/pricing.receipt.json': JSON.stringify({ path: { de: 'preise' }, blocks: [] }),
      'app/messages/en.json': JSON.stringify({ a: 'A', b: 'B' }),
      'app/messages/de.json': JSON.stringify({ a: 'Ä', b: 'Bé' }),
    }
    const all = (extra: Record<string, string> = {}): PackValidation => withIdentity(identity, { ...base, ...extra })

    it('accepts catalogues and a per-locale receipt of a declared locale', () => {
      expect(codes(all({ 'app/surfaces/home.de.receipt.json': '{"blocks":[]}' }))).toEqual([])
    })

    it('refuses incoherent locales (APP_LOCALES_INVALID)', () => {
      expect(codes(all({ 'app/plan.json': JSON.stringify({ ...plan, defaultLocale: 'fr' }) }), 'error')).toContain('APP_LOCALES_INVALID')
      expect(codes(all({ 'app/plan.json': JSON.stringify({ ...plan, messages: { a: 'x' } }) }), 'error')).toContain('APP_LOCALES_INVALID')
    })

    it('refuses an address conflict (APP_ADDRESS_CONFLICT)', () => {
      expect(codes(all({ 'app/surfaces/pricing.receipt.json': JSON.stringify({ path: { de: 'home' }, blocks: [] }) }), 'error')).toEqual(['APP_ADDRESS_CONFLICT'])
    })

    it('warns about each id a locale lacks (MESSAGES_LOCALE_MISSING), and about a catalogue of no declared locale', () => {
      const v = all({ 'app/messages/de.json': JSON.stringify({ a: 'Ä' }), 'app/messages/fr.json': '{}' })
      expect(codes(v, 'warning').sort()).toEqual(['APP_UNEXPECTED_FILE', 'MESSAGES_LOCALE_MISSING'])
      expect(v.issues.find((i) => i.code === 'MESSAGES_LOCALE_MISSING')?.message).toContain('"b"')
    })

    it("reserves a non-default locale's prefix for its site: no public file under it (APP_PUBLIC_RESERVED)", () => {
      expect(codes(all({ 'public/de/guide.pdf': 'x' }), 'error')).toEqual(['APP_PUBLIC_RESERVED'])
      expect(codes(all({ 'public/en/guide.pdf': 'x', 'public/de.txt': 'x' }), 'error')).toEqual([])
    })

    it('reads nothing of this for a single-language app', () => {
      const single = withIdentity(identity, { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/surfaces/pricing.receipt.json': '{"blocks":[]}' })
      expect(codes(single)).toEqual([])
    })
  })

  describe('the layout members (receipt §4)', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }
    it('refuses a title, description, appearance, titleTemplate, layout, path or noindex on the layout', () => {
      for (const member of ['title', 'titleTemplate', 'description', 'appearance', 'layout', 'path', 'noindex']) {
        const v = withIdentity(identity, { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/layout.receipt.json': JSON.stringify({ blocks: [{ type: 'pw:page' }], [member]: 'x' }) })
        expect(codes(v), member).toEqual(['APP_LAYOUT_INVALID'])
      }
    })
  })

  describe('fonts (appearance §3.3)', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home'] } }
    const WOFF2 = 'wOF2' + 'x'.repeat(60)
    const theme = (typography: Record<string, string>, fonts?: unknown) => JSON.stringify({ theme: { typography, ...(fonts ? { fonts } : {}) } })
    const app = (extra: Record<string, string>) =>
      withIdentity(identity, { 'app/surfaces/home.receipt.json': '{"blocks":[]}', ...extra })
    const inter = [{ family: 'Inter', fallback: 'sans-serif', files: [{ src: 'media/fonts/inter.woff2', weight: 400 }] }]

    it('accepts a family with its woff2 files, and generic and system families with none', () => {
      expect(codes(app({ 'app/definitions/appearance.json': theme({ fontFamily: 'Inter, sans-serif', monoFontFamily: 'ui-monospace, monospace' }, inter), 'media/fonts/inter.woff2': WOFF2 }), 'error')).toEqual([])
      expect(codes(app({ 'app/definitions/appearance.json': theme({ fontFamily: 'system-ui, sans-serif' }) }))).toEqual([])
    })

    it('warns about a family the typography names first without files (FONT_FILES_MISSING)', () => {
      const v = app({ 'app/definitions/appearance.json': theme({ fontFamily: 'Inter, sans-serif', headingFontFamily: '"Fraunces", serif' }, inter), 'media/fonts/inter.woff2': WOFF2 })
      expect(codes(v, 'warning').filter((c) => c === 'FONT_FILES_MISSING')).toEqual(['FONT_FILES_MISSING'])
      expect(v.issues.find((i) => i.code === 'FONT_FILES_MISSING')?.message).toContain('Fraunces')
    })

    it('refuses a missing file, one that is not woff2 by its bytes, and one over 500 KB (FONT_FILE_INVALID)', () => {
      const doc = theme({ fontFamily: 'Inter' }, inter)
      expect(codes(app({ 'app/definitions/appearance.json': doc }), 'error')).toEqual(['FONT_FILE_INVALID'])
      expect(codes(app({ 'app/definitions/appearance.json': doc, 'media/fonts/inter.woff2': 'not a font' }), 'error')).toEqual(['FONT_FILE_INVALID'])
      expect(codes(app({ 'app/definitions/appearance.json': doc, 'media/fonts/inter.woff2': 'wOF2' + 'x'.repeat(512_001) }), 'error')).toEqual(['FONT_FILE_INVALID'])
    })

    describe('of the app’s own theme atom its appearance uses', () => {
      const atom = (themeTokens: unknown, darkTheme?: unknown) =>
        JSON.stringify({ id: 'theme-brand', kind: 'ui-appearance', theme: themeTokens, ...(darkTheme ? { darkTheme } : {}) })
      const missing = (v: PackValidation) => v.issues.filter((i) => i.code === 'FONT_FILES_MISSING')

      it('warns about a family the atom names without files, at the atom', () => {
        for (const use of ['brand', 'theme-brand']) {
          const v = app({ 'app/definitions/appearance.json': JSON.stringify({ use }), 'atoms/appearance/brand/manifest.json': atom({ typography: { fontFamily: 'Fraunces, serif' } }) })
          expect(missing(v).map((i) => [i.path, i.message.includes('"Fraunces"')]), use).toEqual([['atoms/appearance/brand/manifest.json', true]])
        }
        // The reference shape too, and the atom's dark variant.
        const dark = app({ 'app/definitions/appearance.json': JSON.stringify({ config: { use: 'brand' } }), 'atoms/appearance/brand/manifest.json': atom({}, { typography: { headingFontFamily: 'Lora' } }) })
        expect(missing(dark).map((i) => i.message.includes('"Lora"'))).toEqual([true])
      })

      it('takes the atom’s own fonts as shipped, and the override’s over it', () => {
        const ships = app({
          'app/definitions/appearance.json': JSON.stringify({ use: 'brand' }),
          'atoms/appearance/brand/manifest.json': atom({ typography: { fontFamily: 'Inter, sans-serif' }, fonts: inter }),
          'media/fonts/inter.woff2': WOFF2,
        })
        expect(missing(ships)).toEqual([])
        expect(codes(ships, 'error').filter((c) => c === 'FONT_FILE_INVALID')).toEqual([])
        // The document's typography overrides the atom's: its family is the one judged, at appearance.json.
        const over = app({
          'app/definitions/appearance.json': JSON.stringify({ use: 'brand', theme: { typography: { fontFamily: 'Fraunces' } } }),
          'atoms/appearance/brand/manifest.json': atom({ typography: { fontFamily: 'Inter, sans-serif' }, fonts: inter }),
          'media/fonts/inter.woff2': WOFF2,
        })
        expect(missing(over).map((i) => [i.path, i.message.includes('"Fraunces"')])).toEqual([['app/definitions/appearance.json', true]])
        // A file the atom names that is not there is refused, at the atom.
        const broken = app({ 'app/definitions/appearance.json': JSON.stringify({ use: 'brand' }), 'atoms/appearance/brand/manifest.json': atom({ typography: { fontFamily: 'Inter' }, fonts: inter }) })
        expect(broken.issues.filter((i) => i.code === 'FONT_FILE_INVALID').map((i) => i.message)).toEqual([expect.stringContaining('atoms/appearance/brand/manifest.json names the font file media/fonts/inter.woff2')])
      })

      it('judges only the document when the theme it uses is none of the app’s own (a pack’s: the build judges it)', () => {
        const v = app({ 'app/definitions/appearance.json': JSON.stringify({ use: 'elsewhere' }), 'atoms/appearance/brand/manifest.json': atom({ typography: { fontFamily: 'Fraunces' } }) })
        expect(missing(v)).toEqual([])
      })
    })
  })

  describe('the plan pages (app/plan.json surfaces)', () => {
    const identity = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'about'] } }
    const receipts = { 'app/surfaces/home.receipt.json': '{"blocks":[]}', 'app/surfaces/about.receipt.json': '{"blocks":[]}' }
    const withPlan = (plan: unknown): string[] => codes(withIdentity(identity, { ...receipts, 'app/plan.json': JSON.stringify(plan) }))

    it('need not list the not-found or sign-in screen, and may (they are pages, never addresses)', () => {
      const id = { id: 'x', version: '1', app: { entry: 'home', surfaceOrder: ['home', 'about'], notFound: 'missing', signIn: 'login' } }
      const files = { ...receipts, 'app/surfaces/missing.receipt.json': '{"blocks":[]}', 'app/surfaces/login.receipt.json': '{"blocks":[]}' }
      const plan = (surfaces: unknown[]): string[] => codes(withIdentity(id, { ...files, 'app/plan.json': JSON.stringify({ surfaces }) }))
      expect(plan([{ key: 'home', isEntry: true }, { key: 'about' }])).toEqual([])
      expect(plan([{ key: 'home', isEntry: true }, { key: 'about' }, { key: 'missing', status: 'applied' }, { key: 'login', status: 'applied' }])).toEqual([])
    })

    it('are optional: absent, they are app.surfaceOrder', () => {
      expect(withPlan({ title: 'x' })).toEqual([])
    })

    it('agree with app when they list every served page and mark the entry; a page not built yet may be planned', () => {
      expect(withPlan({ surfaces: [{ key: 'home', isEntry: true, status: 'applied' }, { key: 'about', status: 'applied' }, { key: 'pricing', status: 'pending' }] })).toEqual([])
    })

    it('are an error when a served page is missing, an applied page is not served, or the entry is another page', () => {
      expect(withPlan({ surfaces: [{ key: 'home' }] })).toEqual(['APP_PLAN_SURFACE_MISMATCH'])
      expect(withPlan({ surfaces: [{ key: 'home' }, { key: 'about' }, { key: 'pricing', status: 'applied' }] })).toEqual(['APP_PLAN_SURFACE_MISMATCH'])
      expect(withPlan({ surfaces: [{ key: 'home' }, { key: 'about', isEntry: true }] })).toEqual(['APP_PLAN_SURFACE_MISMATCH'])
      expect(withPlan({ surfaces: 'home' })).toEqual(['APP_PLAN_SURFACE_MISMATCH'])
    })
  })

  it('errors on app JSON that does not parse, warns elsewhere', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'app/plan.json': '{', 'atoms/patterns/p.json': '{' })
    expect(v.issues.map((i) => `${i.severity}:${i.code}:${i.path}`)).toEqual([
      'error:JSON_INVALID:app/plan.json',
      'warning:JSON_INVALID:atoms/patterns/p.json',
    ])
  })
})

describe('validatePack — layout and paths', () => {
  it('notes an app folder\'s own tooling as left out, and warns on a name one letter from a pack folder', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'scripts/a.mjs': 'x', 'config/b.json': '{}', 'vendor/c.js': 'x', 'atom/blocks/x.tsx': 'x', 'Media/a.png': 'x' })
    const top = v.issues.filter((i) => i.code === 'UNKNOWN_TOP_LEVEL')
    expect(top.filter((i) => i.severity === 'info').map((i) => i.path).sort()).toEqual(['config/', 'vendor/'])
    expect(top.filter((i) => i.severity === 'warning').map((i) => i.path).sort()).toEqual(['Media/', 'atom/'])
    expect(top.find((i) => i.path === 'atom/')?.message).toContain('did you mean atoms/?')
  })

  it('keeps quiet on the authoring files beside an app, which are never packed', () => {
    const files = {
      'prompt.md': 'x', 'NOTES.md': 'x', 'samples.mjs': 'x', 'seed.cjs': 'x', 'tsconfig.json': '{}',
      'server/index.ts': 'x', 'scripts/a.mjs': 'x', 'test/a.ts': 'x', 'tests/a.ts': 'x',
      'app/surfaces/home.receipt.json': '{"blocks":[]}',
    }
    const v = withIdentity({ id: 'x', version: '1' }, files)
    expect(v.issues.filter((i) => i.code === 'UNKNOWN_TOP_LEVEL')).toEqual([])
    // Quiet is not shipped: none of them is pack content.
    for (const path of Object.keys(files)) {
      if (!path.startsWith('app/')) expect(isPackContentPath(path)).toBe(false)
    }
    // A root script that is not Node tooling, a data file and an unknown folder are still noted.
    const noted = withIdentity({ id: 'x', version: '1' }, { 'Button.tsx': 'x', 'data.json': '{}', 'docs/a.json': '{}' })
    expect(noted.issues.filter((i) => i.code === 'UNKNOWN_TOP_LEVEL').map((i) => i.path).sort()).toEqual(['Button.tsx', 'data.json', 'docs/'])
  })

  it('flags unknown top-level entries once per name', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'README.md': 'x', 'docs/a.md': 'x', 'docs/b.md': 'x', 'pwfabric.manifest.json': '{}' })
    expect(v.issues.filter((i) => i.code === 'UNKNOWN_TOP_LEVEL').map((i) => i.path)).toEqual([
      'docs/',
      'pwfabric.manifest.json',
    ])
  })

  it('flags unknown families and stray files under atoms/', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'atoms/widgets/a.ts': 'x', 'atoms/stray.txt': 'x', 'atoms/test/a.ts': 'x' })
    expect(v.issues.filter((i) => i.code === 'UNKNOWN_ATOM_FAMILY').map((i) => i.path)).toEqual(['atoms/stray.txt', 'atoms/widgets'])
  })

  it('detects the rootless and mixed layouts', () => {
    const rootless = withIdentity({ id: 'x', version: '1' }, { 'blocks/a/b/component.tsx': 'x', 'lib/u.ts': 'x', 'surfaces/home.receipt.json': '{}' })
    expect(rootless.layout).toBe('rootless')
    expect(codes(rootless)).toEqual(['LAYOUT_ROOTLESS'])
    expect(rootless.ok).toBe(false)
    const mixed = withIdentity({ id: 'x', version: '1' }, { 'blocks/a/b/manifest.json': '{}', 'atoms/icons/icons.json': '{}' })
    expect(mixed.layout).toBe('mixed')
    expect(codes(mixed)).toEqual(['LAYOUT_MIXED'])
  })

  it('rejects root lib/ alongside canonical content', () => {
    const v = validatePack(packFromRecord({ ...CANONICAL_PACK, 'test/pack.test.ts': 'x', 'lib/old.ts': 'x' }))
    expect(v.layout).toBe('mixed')
    expect(codes(v,'error')).toEqual(['LAYOUT_MIXED'])
  })

  it('reports unsafe paths in a hand-built folder', () => {
    const pack: PackFolder = { files: new Map([['../x', new Uint8Array(0)], ['pwpack.json', new TextEncoder().encode('{"id":"x","version":"1","runtime":"5","formatVersion":"1.3"}')]]) }
    expect(codes(validatePack(pack), 'error')).toEqual(['UNSAFE_PATH'])
  })
})

describe('validatePack — atoms', () => {
  it('errors when two atom directories yield the same kind:id', () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      { 'atoms/blocks/a/b/component.tsx': 'x', 'atoms/blocks/a.b/component.tsx': 'y', 'atoms/surfaces/m/l.receipt.json': '{}', 'atoms/surfaces/m.l.receipt.json': '{}' }
    )
    expect(codes(v, 'error')).toEqual(['DUPLICATE_ATOM', 'DUPLICATE_ATOM'])
  })

  it('does not count two files of one atom directory as duplicates', () => {
    const v = withIdentity({ id: 'x', version: '1' }, { 'atoms/blocks/a/b/component.tsx': 'x', 'atoms/blocks/a/b/bundle.mjs': 'y' })
    expect(v.ok).toBe(true)
    expect(v.atoms).toHaveLength(1)
  })
})

describe('validatePack — block origins', () => {
  const manifest = (origins: unknown): string =>
    JSON.stringify({ id: 'media.map', kind: 'block', definition: { props: [], defaultProps: {}, canHaveChildren: false, origins } })

  it('accepts a block that declares exact origins', () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      { 'atoms/blocks/media/map/component.tsx': 'x', 'atoms/blocks/media/map/manifest.json': manifest({ frame: ['https://www.openstreetmap.org'] }) }
    )
    expect(v.issues).toEqual([])
  })

  it('reports a malformed declaration as BLOCK_ORIGIN_INVALID on the manifest', () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/media/map/component.tsx': 'x',
        'atoms/blocks/media/map/manifest.json': manifest({ frame: ['https://www.openstreetmap.org/export/embed.html'], script: ['https://*.com'] }),
      }
    )
    expect(codes(v, 'error')).toEqual(['BLOCK_ORIGIN_INVALID', 'BLOCK_ORIGIN_INVALID'])
    expect(v.issues[0]?.path).toBe('atoms/blocks/media/map/manifest.json')
    expect(v.issues.map((i) => i.message).join(' ')).toMatch(/definition\.origins — frame\.0:.*"https:\/\/www\.openstreetmap\.org"/)
  })
})

describe('validatePack — the block contract (3.0: the manifest declares the props, no zod)', () => {
  const blockManifest = (props: unknown[]): string =>
    JSON.stringify({ id: 'control.badge', kind: 'block', definition: { props, defaultProps: {}, canHaveChildren: false } })

  it('refuses a source that imports zod (BLOCK_IMPORTS_ZOD), naming the file, the line and the migration', () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/control/badge/component.tsx': "import * as React from 'react'\nimport { z } from 'zod'\nexport const s = z.object({})\n",
        'atoms/blocks/control/badge/manifest.json': blockManifest([]),
        'atoms/lib/_shared-schemas.ts': "export { z } from 'zod/mini'\n",
      }
    )
    expect(codes(v, 'error')).toEqual(['BLOCK_IMPORTS_ZOD', 'BLOCK_IMPORTS_ZOD'])
    const messages = v.issues.map((i) => i.message).join('\n')
    expect(messages).toContain('atoms/blocks/control/badge/component.tsx:2 imports zod')
    expect(messages).toContain('pwf migrate blocks')
  })

  it('warns when an @container rule styles the element that declares the container (CONTAINER_QUERY_ON_SELF)', () => {
    const sheet = (css: string): string => 'export const css = `' + css + '`\n'
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/control/badge/component.tsx': sheet('.pw-files{container-type:inline-size}\n@container (max-width:30rem){\n .pw-files{display:block}\n}'),
        'atoms/blocks/control/badge/manifest.json': blockManifest([]),
        'atoms/blocks/control/badge/style.css': '.a{container:card / inline-size}@container card (min-width:20em){.a:hover{color:red}}',
      }
    )
    expect(codes(v, 'warning').filter((c) => c === 'CONTAINER_QUERY_ON_SELF')).toEqual(['CONTAINER_QUERY_ON_SELF', 'CONTAINER_QUERY_ON_SELF'])
    const messages = v.issues.map((i) => i.message).join('\n')
    expect(messages).toContain('atoms/blocks/control/badge/component.tsx:3 an @container rule styles `.pw-files`')
  })

  it('does not warn for a rule on an inner element, a different element, or no container query', () => {
    const sheet = (css: string): string => 'export const css = `' + css + '`\n'
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/control/badge/component.tsx': sheet('.pw-files{container-type:inline-size}\n.pw-files-in{display:flex}\n@container (max-width:30rem){.pw-files-in{display:block}.pw-files .row{gap:0}.other{color:red}}\n.pw-files{color:red}'),
        'atoms/blocks/control/badge/manifest.json': blockManifest([]),
      }
    )
    expect(codes(v, 'warning')).not.toContain('CONTAINER_QUERY_ON_SELF')
  })

  it("allows a type-only zod import, a comment that mentions zod, and the pack's own tests", () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/control/badge/component.tsx': "import type { z } from 'zod'\n// import { z } from 'zod'\nexport type T = z.infer<never>\n",
        'atoms/blocks/control/badge/manifest.json': blockManifest([]),
        'test/badge.test.ts': "import { z } from 'zod'\n",
        'atoms/blocks/control/badge/__tests__/x.test.tsx': "import { z } from 'zod'\n",
      }
    )
    expect(codes(v, 'error')).toEqual([])
  })

  it('warns on a prop declaration the runtime cannot read, or whose default does not fit (BLOCK_PROP_DECLARATION)', () => {
    const v = withIdentity(
      { id: 'x', version: '1' },
      {
        'atoms/blocks/control/badge/component.tsx': 'x',
        'atoms/blocks/control/badge/manifest.json': blockManifest([
          { name: 'size', default: 'xl', jsonSchema: { type: 'string', enum: ['sm', 'md'] } },
          { name: 'gap', jsonSchema: { type: 'number', minimumValue: 0 } },
          { name: 'ok', default: 'md', jsonSchema: { type: 'string', enum: ['sm', 'md'] } },
        ]),
      }
    )
    expect(codes(v)).toEqual(['BLOCK_PROP_DECLARATION', 'BLOCK_PROP_DECLARATION'])
    expect(v.issues.map((i) => i.message).join('\n')).toMatch(/size default: "xl" is not one of[\s\S]*"minimumValue" is not a keyword/)
  })
})

describe('validatePack — media', () => {
  const hero = 'RIFF....WEBP'
  const heroHash = `sha256:${createHash('sha256').update(hero).digest('hex')}`

  it('accepts media whose provenance lists and hashes it', () => {
    const v = validatePack(packFromRecord(mediaPack(hero, heroHash)))
    expect(v.issues).toEqual([])
  })

  it('warns on a hash mismatch and on undeclared media', () => {
    const record = { ...mediaPack(hero, 'sha256:00'), 'media/extra.png': 'x' }
    expect(codes(validatePack(packFromRecord(record)))).toEqual(['MEDIA_HASH_MISMATCH', 'MEDIA_UNDECLARED'])
  })

  it('ignores a hash in another notation', () => {
    expect(codes(validatePack(packFromRecord(mediaPack(hero, 'blake3:zz'))))).toEqual([])
  })

  it('errors when provenance names a missing file', () => {
    const record = mediaPack(hero, heroHash)
    delete record['media/hero.webp']
    expect(codes(validatePack(packFromRecord(record)), 'error')).toEqual(['MEDIA_PROVENANCE_PATH_MISSING'])
  })

  it('errors on provenance that is not JSON or not valid', () => {
    const bad = (text: string): string[] =>
      codes(validatePack(packFromRecord({ 'pwpack.json': '{"id":"x","version":"1","runtime":"5","formatVersion":"1.3"}', 'media/provenance.json': text })), 'error')
    expect(bad('{')).toEqual(['MEDIA_PROVENANCE_INVALID'])
    expect(bad('{"items":[{"path":"media/a"}]}')).toContain('MEDIA_PROVENANCE_INVALID')
  })
})
