import { parseRule } from '../../host/index.js'
import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checkPageData } from '../../commands/lib/page-data.js'
import { checkAccess, checkAssignRights, checkSignIn, checkSignedOutSources, checkEntities, checkMessages, checkReservedSources, checkSourceLimits, checkStaticData, checkSeeds, checkFontMetrics, checkThemeValues, checkPlanScripts, checkStatusKeys, checkTitleTemplate, injectedProps, reachableMessageIds } from '../../commands/lib/report.js'
import { tempDir } from './helpers.js'

async function project(files: Record<string, unknown>): Promise<string> {
  const root = await tempDir()
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), typeof body === 'string' ? body : JSON.stringify(body))
  }
  return root
}

const codes = (issues: { code: string }[]) => issues.map((i) => i.code)
/** The pwpack.json member that makes a folder an app. */
const APP = { app: {} }

describe('checkSeeds', () => {
  it('passes a project without app/data and seeds in either accepted form', async () => {
    expect(checkSeeds(await project({}))).toEqual([])
    const root = await project({
      'app/data/Booking.json': { data: [{ name: 'a' }] },
      'app/data/Note.jsonl': '{"text":"x"}\n\n{"text":"y"}\n',
    })
    expect(checkSeeds(root)).toEqual([])
  })

  it('flags a seed the dev host would reject', async () => {
    const root = await project({
      'app/data/Booking.json': [],
      'app/data/Event.json': '{ not json',
    })
    const issues = checkSeeds(root)
    expect(codes(issues)).toEqual(['SEED_INVALID', 'SEED_INVALID'])
    expect(issues.map((i) => i.path).sort()).toEqual(['app/data/Booking.json', 'app/data/Event.json'])
    // The file's place in the app, never its place on this computer.
    expect(issues.find((i) => i.path === 'app/data/Booking.json')?.message).toBe('app/data/Booking.json must be { "data": [ ...records ] }')
    expect(issues.some((i) => i.message.includes(root))).toBe(false)
    expect(issues.every((i) => i.severity === 'error')).toBe(true)
  })
})

describe('checkEntities', () => {
  const receipt = (entityType: string) => ({ blocks: [{ props: { form: { submit: { entityType } } } }] })

  it('passes declared entities that the pages use', async () => {
    const root = await project({
      'app/definitions/entities.json': { entities: [{ typeId: 'Booking', fields: [{ name: 'email', type: 'text', required: true }] }] },
      'app/surfaces/home.receipt.json': receipt('Booking'),
    })
    expect(checkEntities(root)).toEqual([])
    expect(checkEntities(await project({}))).toEqual([])
  })

  it('flags entries and fields the dev host would drop', async () => {
    const root = await project({
      'app/definitions/entities.json': { entities: [{ id: 'Booking', fields: [{ key: 'email' }] }, { typeId: 'Note', fields: [{ name: 'text' }] }] },
    })
    const issues = checkEntities(root)
    expect(codes(issues)).toEqual(['ENTITY_INVALID', 'ENTITY_INVALID'])
    expect(issues[0].message).toContain('entities[0] has no "typeId" (it has: id, fields)')
    expect(issues[1].message).toContain('entities[0].fields[0] has no "name" (it has: key)')
  })

  it('warns on a field rule the server cannot keep (ENTITY_FIELD_RULE); a good one passes', async () => {
    const root = await project({
      'app/definitions/entities.json': {
        entities: [{
          typeId: 'Ticket',
          fields: [
            { name: 'code', type: 'text', maxLength: 5, minLength: 1, pattern: '[A-Z]+' },
            { name: 'qty', type: 'number', maxLength: 3 },
            { name: 'note', type: 'text', maxLength: -1, pattern: '([' },
            { name: 'tag', type: 'text', minLength: 9, maxLength: 3 },
            { name: 'label', type: 'text', min: 1 },
          ],
        }],
      },
    })
    const issues = checkEntities(root)
    expect(codes(issues)).toEqual(Array(5).fill('ENTITY_FIELD_RULE'))
    expect(issues.map((i) => i.severity)).toEqual(Array(5).fill('warning'))
    expect(issues[0].message).toContain('("qty") declares maxLength on a number field')
    expect(issues[1].message).toContain('maxLength must be a whole number')
    expect(issues[2].message).toContain('is not a regular expression')
    expect(issues[3].message).toContain('minLength 9 is over maxLength 3')
    expect(issues[4].message).toContain('declares min on a text field')
  })

  it('flags a file that is not JSON or not the entities shape', async () => {
    expect(codes(checkEntities(await project({ 'app/definitions/entities.json': '{ nope' })))).toEqual(['ENTITY_INVALID'])
    const shape = checkEntities(await project({ 'app/definitions/entities.json': [{ typeId: 'Booking' }] }))
    expect(codes(shape)).toEqual(['ENTITY_INVALID'])
    expect(shape[0].message).toContain('"entities"')
  })

  it('flags a page that binds an entity type nobody declares', async () => {
    const root = await project({
      'app/definitions/entities.json': { entities: [{ typeId: 'Booking', fields: [] }] },
      'app/surfaces/home.receipt.json': receipt('Booking'),
      'app/surfaces/register.receipt.json': receipt('AtolyeKaydi'),
    })
    expect(checkEntities(root)).toEqual([
      expect.objectContaining({ code: 'ENTITY_UNDECLARED', path: 'app/surfaces/register.receipt.json', message: expect.stringContaining('"AtolyeKaydi"') }),
    ])
    const none = await project({ 'app/surfaces/home.receipt.json': receipt('Booking') })
    expect(codes(checkEntities(none))).toEqual(['ENTITY_UNDECLARED'])
  })

  it('reads no entity type from what an action sends, nor from an expression', async () => {
    const page = (values: unknown) => ({
      blocks: [{ id: 'f', type: 'form', props: { action: { type: 'write', sourceId: 'profile', op: 'update', id: 'me', values } } }],
      capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'profile', kind: 'entity', entityType: 'Profile' }] } }],
    })
    const declared = { entities: [{ typeId: 'Profile', fields: [] }] }
    expect(checkEntities(await project({ 'app/definitions/entities.json': declared, 'app/surfaces/home.receipt.json': page({ account: { entityType: '{{state.app_entity}}' } }) }))).toEqual([])
    expect(checkEntities(await project({ 'app/definitions/entities.json': declared, 'app/surfaces/home.receipt.json': page({ entityType: 'company' }) }))).toEqual([])
    // The source's own type is still judged.
    expect(codes(checkEntities(await project({ 'app/surfaces/home.receipt.json': page({}) })))).toEqual(['ENTITY_UNDECLARED'])
  })

  it('does not ask entities.json to declare a type a connection serves, but still asks for own records', async () => {
    const sources = (...dataSources: unknown[]) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources } }] })
    const shop = { connections: [{ name: 'shop', connector: 'rest', config: { baseUrl: 'api.shop.test/v1' } }] }
    const served = await project({
      'app/definitions/connections.json': shop,
      'app/surfaces/plans.receipt.json': sources({ id: 'orders', kind: 'entity', entityType: 'orders', connector: 'shop' }),
    })
    expect(checkEntities(served)).toEqual([])
    const own = await project({
      'app/definitions/connections.json': shop,
      'app/surfaces/plans.receipt.json': sources(
        { id: 'orders', kind: 'entity', entityType: 'orders', connector: 'shop' },
        { id: 'notes', kind: 'entity', entityType: 'Note' },
      ),
    })
    expect(checkEntities(own)).toEqual([
      expect.objectContaining({ code: 'ENTITY_UNDECLARED', path: 'app/surfaces/plans.receipt.json', message: expect.stringContaining('"Note"') }),
    ])
  })

  it('a connector no connection carries is CONNECTION_NOT_FOUND, naming it and the ones there are', async () => {
    const sources = (...dataSources: unknown[]) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources } }] })
    const typo = await project({
      'app/definitions/connections.json': { connections: [{ name: 'shop', connector: 'rest', config: {} }] },
      'app/surfaces/plans.receipt.json': sources({ id: 'orders', kind: 'entity', entityType: 'orders', connector: 'shpo' }),
    })
    expect(checkEntities(typo)).toEqual([
      expect.objectContaining({ code: 'CONNECTION_NOT_FOUND', path: 'app/surfaces/plans.receipt.json', message: expect.stringMatching(/"shpo".*"shop"/) }),
    ])
    const none = await project({
      'app/surfaces/plans.receipt.json': sources({ id: 'orders', kind: 'entity', entityType: 'orders', connector: 'shop' }),
    })
    expect(codes(checkEntities(none))).toEqual(['CONNECTION_NOT_FOUND'])
    // An unreadable connections.json is its own finding: names are not judged against it.
    const broken = await project({
      'app/definitions/connections.json': { connections: 'shop' },
      'app/surfaces/plans.receipt.json': sources({ id: 'orders', kind: 'entity', entityType: 'orders', connector: 'shop' }),
    })
    expect(checkEntities(broken)).toEqual([])
  })
})

describe('checkAccess', () => {
  const entities = { entities: [{ typeId: 'Product', fields: [] }, { typeId: 'Order', displayName: 'Customer order', fields: [] }] }

  it('passes an app without models, and one whose every model a rule names', async () => {
    expect(checkAccess(await project({}))).toEqual([])
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': {
        required: false,
        topology: 'app',
        methods: ['password'],
        access: {
          roles: [],
          rules: [
            { subject: 'public', model: 'product', rule: 'read' },
            { subject: 'member', model: 'Customer order', rule: 'create, read own' },
          ],
        },
      },
    })
    expect(checkAccess(root)).toEqual([])
  })

  it('is an error for every model no rule names, saying how to add one', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': {
        required: false,
        topology: 'app',
        methods: ['password'],
        access: { roles: [], rules: [{ subject: 'member', model: 'Order', rule: 'read own' }] },
      },
    })
    const issues = checkAccess(root)
    expect(codes(issues)).toEqual(['ACCESS_RULE_MISSING'])
    expect(issues[0]).toMatchObject({ severity: 'error', path: 'app/definitions/auth.json' })
    expect(issues[0]!.message).toContain('"Product"')
    expect(issues[0]!.message).toContain('{ "subject": "public", "model": "Product", "rule": "read" }')
  })

  it('takes a "none" rule as a model no visitor may touch: named, granting nothing', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': {
        required: false,
        topology: 'app',
        methods: ['password'],
        access: { roles: [], rules: [{ subject: 'member', model: 'Order', rule: 'read own' }, { subject: 'public', model: 'Product', rule: 'none' }] },
      },
    })
    expect(checkAccess(root)).toEqual([])
    expect(parseRule('none')).toEqual({ verbs: [], own: false, unknown: [] })
    expect(checkAccess(await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': { required: false, topology: 'app', methods: ['password'] } }))[0]!.message).toContain('"rule": "none" } for a model no visitor may touch')
  })

  it('is an error for every model when there is no access block or no auth.json at all', async () => {
    const noAccess = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': { required: false, topology: 'app', methods: ['password'] },
    })
    expect(codes(checkAccess(noAccess))).toEqual(['ACCESS_RULE_MISSING', 'ACCESS_RULE_MISSING'])
    expect(checkAccess(noAccess)[0]!.message).toContain('has no access rules')
    const noAuth = await project({ 'app/definitions/entities.json': entities })
    expect(checkAccess(noAuth).map((i) => i.message.match(/model "(\w+)"/)?.[1])).toEqual(['Product', 'Order'])
  })
})

describe('checkAssignRights (ACCESS_CREATE_CANNOT_ASSIGN)', () => {
  const entities = { entities: [{ typeId: 'Invoice', fields: [{ name: 'customerEmail', type: 'text' }, { name: 'total', type: 'number' }] }] }
  const auth = (rules: unknown[], roles = ['clerk']) => ({ required: false, topology: 'app', methods: ['password'], access: { roles, rules } })
  const read = { subject: 'member', model: 'Invoice', rule: 'read', match: { field: 'customerEmail', equals: '$caller.email' } }

  it('warns of a role that may create records of a model with a match but may not assign them', async () => {
    const root = await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': auth([read, { subject: 'clerk', model: 'Invoice', rule: 'create' }]) })
    const issues = checkAssignRights(root)
    expect(codes(issues)).toEqual(['ACCESS_CREATE_CANNOT_ASSIGN'])
    expect(issues[0]).toMatchObject({ severity: 'warning', path: 'app/definitions/auth.json' })
    expect(issues[0]!.message).toMatch(/"clerk".*Invoice.*customerEmail.*403.*"update"/)
  })

  it('is quiet when the role may assign, when no rule has a match, and for public and member', async () => {
    const quiet = [
      auth([read, { subject: 'clerk', model: 'Invoice', rule: 'create' }, { subject: 'clerk', model: 'Invoice', rule: 'read, update' }]),
      auth([read, { subject: 'clerk', model: 'Invoice', rule: 'create, update' }]),
      auth([{ subject: 'member', model: 'Invoice', rule: 'read own' }, { subject: 'clerk', model: 'Invoice', rule: 'create' }]),
      auth([read, { subject: 'member', model: 'Invoice', rule: 'create' }, { subject: 'public', model: 'Invoice', rule: 'create' }]),
    ]
    for (const a of quiet) expect(checkAssignRights(await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': a }))).toEqual([])
    // An update limited by own or match does not assign either.
    const limited = auth([read, { subject: 'clerk', model: 'Invoice', rule: 'create, update own' }])
    expect(codes(checkAssignRights(await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': limited })))).toEqual(['ACCESS_CREATE_CANNOT_ASSIGN'])
  })
})

describe('checkSignedOutSources (SOURCE_NEEDS_SIGN_IN)', () => {
  const entities = { entities: [{ typeId: 'Order', fields: [{ name: 'customer', type: 'text' }] }] }
  const staffOnly = (extra: Record<string, unknown> = {}) => ({
    access: { roles: ['staff'], rules: [{ subject: 'staff', model: 'Order', rule: 'read, update' }] },
    ...extra,
  })
  const page = (blocks: unknown[] = [], source: Record<string, unknown> = {}) => ({
    blocks: [{ id: 'rep', type: 'repeater', repeat: '{{rows}}', props: { items: '{{rows}}' }, children: [{ id: 't', type: 'text', props: { content: '{{item.customer}}' } }] }, ...blocks],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'rows', kind: 'entity', entityType: 'Order', query: { pagination: { limit: 50 } }, ...source }] } }],
  })

  it('warns when a page lists records only a role may read, and nothing tells a signed-out visitor', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': staffOnly(),
      'app/surfaces/home.receipt.json': page(),
    })
    const issues = checkSignedOutSources(root)
    expect(issues.map((i) => [i.severity, i.code, i.path])).toEqual([['warning', 'SOURCE_NEEDS_SIGN_IN', 'app/surfaces/home.receipt.json']])
    expect(issues[0]!.message).toContain('data source "rows" reads Order records and only staff may read them')
    expect(issues[0]!.message).toContain('the app has no way to sign in')
    expect(issues[0]!.message).toContain('"required": true')
    expect(issues[0]!.message).toContain('{{__errorCodes.rows}}')
  })

  it('names the missing control when the app has a way in but the page offers none', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': staffOnly({ methods: ['password'] }),
      'app/surfaces/home.receipt.json': page(),
    })
    expect(checkSignedOutSources(root)[0]!.message).toContain('the page shows no sign-in control')
  })

  it('is silent when the app requires sign-in, the visitor has a way in, or the page reads the refusal', async () => {
    const base = { 'app/definitions/entities.json': entities }
    const silent = [
      { ...base, 'app/definitions/auth.json': staffOnly({ required: true, methods: ['password'] }), 'app/surfaces/home.receipt.json': page() },
      { ...base, 'app/definitions/auth.json': staffOnly({ methods: ['password'] }), 'app/definitions/navigation.json': { account: { placement: 'navbar' } }, 'app/surfaces/home.receipt.json': page() },
      { ...base, 'app/definitions/auth.json': staffOnly({ methods: ['password'] }), 'app/surfaces/home.receipt.json': page([{ id: 'b', type: 'button', props: { label: 'Sign in', action: { type: 'auth:signIn' } } }]) },
      { ...base, 'app/definitions/auth.json': staffOnly(), 'app/surfaces/home.receipt.json': page([{ id: 'm', type: 'text', visibleWhen: '{{__errorCodes.rows}}', props: { content: 'Staff only' } }]) },
      { ...base, 'app/definitions/auth.json': staffOnly(), 'app/surfaces/home.receipt.json': page([{ id: 'm', type: 'text', visibleWhen: "{{__errors['rows']}}", props: { content: 'Staff only' } }]) },
    ]
    for (const files of silent) expect(checkSignedOutSources(await project(files))).toEqual([])
  })

  it('is silent for sources a signed-out visitor may read, connector sources and apps without models', async () => {
    const pub = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': { access: { roles: [], rules: [{ subject: 'public', model: 'Order', rule: 'read' }] } },
      'app/surfaces/home.receipt.json': page(),
    })
    expect(checkSignedOutSources(pub)).toEqual([])
    const connector = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': staffOnly(),
      'app/surfaces/home.receipt.json': page([], { connector: 'shop' }),
    })
    expect(checkSignedOutSources(connector)).toEqual([])
    expect(checkSignedOutSources(await project({ 'app/surfaces/home.receipt.json': page() }))).toEqual([])
  })

  it('is silent for a source the page only writes through (a public request form), and names only the readers', async () => {
    const formOnly = {
      blocks: [{ id: 'f', type: 'form', props: { formId: 'request-form' } }],
      capabilities: [
        { capability: 'platform/persistence', config: { dataSources: [{ id: 'requests', kind: 'entity', entityType: 'Order', query: { pagination: { limit: 50 } } }] } },
        { capability: 'platform/entities', config: { formBindings: [{ formId: 'request-form', sourceId: 'requests', method: 'POST' }] } },
      ],
    }
    const auth = { methods: ['password'], access: { roles: ['staff'], rules: [{ subject: 'public', model: 'Order', rule: 'create' }, { subject: 'staff', model: 'Order', rule: 'read, update' }] } }
    const root = await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': auth, 'app/surfaces/home.receipt.json': formOnly })
    expect(checkSignedOutSources(root)).toEqual([])
    const listed = await project({ 'app/definitions/entities.json': entities, 'app/definitions/auth.json': auth, 'app/surfaces/home.receipt.json': page() })
    expect(checkSignedOutSources(listed)[0]!.message).toContain('only staff may read them')
  })

  it('is silent where auth.json is not valid JSON (the pack validation reports it)', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': '{ not json',
      'app/surfaces/home.receipt.json': page(),
    })
    expect(checkSignedOutSources(root)).toEqual([])
  })
})

describe('MESSAGES_MISSING', () => {
  const plan = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ title: 'Manav', locale: 'tr-TR', ...extra })

  it('an app with no sign-in reaches only the runner’s not-found page, and none with its own', async () => {
    expect(reachableMessageIds(await project({ 'app/plan.json': plan() }))).toEqual(['notFound.title', 'notFound.body', 'notFound.home'])
    const own = await project({ 'app/plan.json': plan(), 'pwpack.json': { app: { notFound: 'missing' } } })
    expect(reachableMessageIds(own)).toEqual([])
    expect(checkMessages(own)).toEqual([])
  })

  it('a password app with an account slot reaches the gate, the door, the account control and the auth errors', async () => {
    const root = await project({
      'app/plan.json': plan(),
      'app/definitions/auth.json': { required: true, methods: ['password'], providers: [ALPHA] },
      'app/definitions/navigation.json': { account: { placement: 'navbar' } },
    })
    const ids = reachableMessageIds(root)
    for (const id of ['gate.email', 'gate.or', 'session.refused', 'account.greeting', 'auth.error.expired', 'auth.error.unknown']) {
      expect(ids).toContain(id)
    }
    // The plan has a title, the slot replaces the pill, no issuer, no profile link.
    for (const id of ['gate.title', 'pill.signIn', 'bridge.exchangeFailed', 'account.profile']) {
      expect(ids).not.toContain(id)
    }
  })

  it('the runner injects account into the placement’s block types only when the app has a way in', async () => {
    const withDoor = await project({
      'app/plan.json': plan(),
      'app/definitions/auth.json': { providers: [ALPHA] },
      'app/definitions/navigation.json': { account: { placement: ['navbar', 'app-rail'] } },
    })
    expect(injectedProps(withDoor)('navbar')).toEqual(['account'])
    expect(injectedProps(withDoor)('app-rail')).toEqual(['account'])
    expect(injectedProps(withDoor)('bottom-bar')).toEqual([])
    const noDoor = await project({
      'app/plan.json': plan(),
      'app/definitions/auth.json': { access: { rules: [] } },
      'app/definitions/navigation.json': { account: { placement: 'navbar' } },
    })
    expect(injectedProps(noDoor)('navbar')).toEqual([])
    expect(injectedProps(await project({ 'app/plan.json': plan() }))('navbar')).toEqual([])
  })

  it('the app’s own sign-in screen (app.signIn) takes the gate’s words and the pill with it', async () => {
    const root = await project({
      'app/plan.json': plan({ title: '' }),
      'pwpack.json': { app: { signIn: 'sign-in' } },
      'app/definitions/auth.json': { topology: 'external', methods: [], issuer: { issuer: 'https://login.example', clientId: 'c' } },
    })
    const ids = reachableMessageIds(root)
    expect(ids.some((id) => id.startsWith('gate.'))).toBe(false)
    // The screen is the app's own way in: the fallback pill is not drawn.
    expect(ids.some((id) => id.startsWith('pill.'))).toBe(false)
    expect(ids).toContain('bridge.invalidCallback')
    expect(ids).toContain('auth.error.access_denied')
  })

  it('E-4: the app’s own sign-in screen still reaches the password door’s session.* words', async () => {
    const root = await project({
      'app/plan.json': plan(),
      'pwpack.json': { app: { signIn: 'sign-in' } },
      'app/definitions/auth.json': { required: true, methods: ['password'] },
    })
    const ids = reachableMessageIds(root)
    expect(ids.filter((id) => id.startsWith('session.'))).toEqual(['session.unreachable', 'session.unexpected', 'session.failed', 'session.refused'])
    expect(ids.some((id) => id.startsWith('gate.'))).toBe(false)
  })

  it('sign-up words only for a door that takes anyone; the wall sentence only for a required app', async () => {
    const at = async (auth: Record<string, unknown>) =>
      reachableMessageIds(await project({ 'app/plan.json': plan(), 'app/definitions/auth.json': { topology: 'app', methods: ['password'], ...auth } }))
    const closed = await at({ required: true })
    expect(closed).toContain('gate.body')
    expect(closed).not.toContain('gate.register')
    expect(closed).not.toContain('gate.close')
    const open = await at({ required: false })
    expect(open).toContain('gate.register')
    expect(open).toContain('gate.close')
    expect(open).not.toContain('gate.body')
    // A password-only door is never sent back with `?auth_error=` (E18).
    expect(open.some((id) => id.startsWith('auth.error.'))).toBe(false)
  })

  it('SOURCE_ID_RESERVED: a source may not be called me or __anything', async () => {
    const receipt = (id: string) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id, kind: 'state' }] } }] })
    const root = await project({ 'app/surfaces/a.receipt.json': receipt('me'), 'app/surfaces/b.receipt.json': receipt('__auth'), 'app/surfaces/c.receipt.json': receipt('profile') })
    expect(checkReservedSources(root).map((i) => [i.code, i.path])).toEqual([
      ['SOURCE_ID_RESERVED', 'app/surfaces/a.receipt.json'],
      ['SOURCE_ID_RESERVED', 'app/surfaces/b.receipt.json'],
    ])
  })

  it('STATIC_DATA_EXPRESSION: a {{…}} in a static source\'s data is bound as written (warning)', async () => {
    const receipt = (staticData: unknown) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'menu', kind: 'static', staticData }] } }] })
    const root = await project({
      'app/surfaces/a.receipt.json': receipt([{ label: "{{t('menu.home')}}", href: '/' }]),
      'app/surfaces/b.receipt.json': receipt({ deep: [{ text: 'Today is {{today()}}' }] }),
      'app/surfaces/c.receipt.json': receipt([{ label: 'Home', href: '/' }]),
      'app/surfaces/d.receipt.json': receipt("{{t('x')}}"),
    })
    const issues = checkStaticData(root)
    expect(issues.map((i) => [i.code, i.severity, i.path])).toEqual([
      ['STATIC_DATA_EXPRESSION', 'warning', 'app/surfaces/a.receipt.json'],
      ['STATIC_DATA_EXPRESSION', 'warning', 'app/surfaces/b.receipt.json'],
      ['STATIC_DATA_EXPRESSION', 'warning', 'app/surfaces/d.receipt.json'],
    ])
    expect(issues[0]!.message).toContain('staticData[0].label')
    expect(issues[1]!.message).toContain('staticData.deep[0].text')
  })

  it('SOURCE_LIMIT_DEFAULT: an own-records list with no limit reads the default page only (info)', async () => {
    const source = (extra: Record<string, unknown>) => ({ id: 'logs', kind: 'entity', entityType: 'Log', ...extra })
    const receipt = (s: unknown) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources: [s] } }] })
    const root = await project({
      'app/definitions/entities.json': { entities: [{ typeId: 'Log', fields: [{ name: 'n', type: 'number' }] }] },
      'app/surfaces/a.receipt.json': receipt(source({})),
      'app/surfaces/b.receipt.json': receipt(source({ query: { pagination: { limit: 50, page: '{{state.page}}' } } })),
      'app/surfaces/c.receipt.json': receipt(source({ aggregate: { fn: 'count' } })),
      'app/surfaces/d.receipt.json': receipt(source({ connector: 'shop' })),
      'app/surfaces/e.receipt.json': receipt(source({ entityType: 'Undeclared' })),
    })
    expect(checkSourceLimits(root).map((i) => [i.severity, i.code, i.path])).toEqual([['info', 'SOURCE_LIMIT_DEFAULT', 'app/surfaces/a.receipt.json']])
  })

  it('SOURCE_LIMIT_DEFAULT is not reported for a source the page only writes to (5.3)', async () => {
    const receipt = {
      blocks: [{ id: 'f', type: 'form', props: {} }],
      capabilities: [
        { capability: 'platform/persistence', config: { dataSources: [{ id: 'logs', kind: 'entity', entityType: 'Log' }] } },
        { capability: 'platform/entities', config: { formBindings: [{ formId: 'f', sourceId: 'logs', method: 'POST' }] } },
      ],
    }
    const root = await project({ 'app/definitions/entities.json': { entities: [{ typeId: 'Log', fields: [{ name: 'n', type: 'number' }] }] }, 'app/surfaces/a.receipt.json': receipt })
    expect(checkSourceLimits(root)).toEqual([])
  })

  it('E-4: an app with a page reaches the renderer’s ui.retry (a block that failed to load), never ui.loading', async () => {
    const root = await project({ 'app/plan.json': plan(), 'pwpack.json': { app: { entry: 'home', surfaceOrder: ['home'], notFound: 'nf' } } })
    expect(reachableMessageIds(root)).toEqual(['ui.retry'])
    expect(checkMessages(root)[0]?.message).toContain('ui.retry')
  })

  it('an auth.json with access rules only is no way in: no sign-in words are reachable', async () => {
    const root = await project({
      'app/plan.json': plan(),
      'app/definitions/auth.json': { access: { rules: [{ subject: 'public', model: 'Dish', rule: 'read' }] } },
    })
    expect(reachableMessageIds(root)).toEqual(['notFound.title', 'notFound.body', 'notFound.home'])
  })

  it('E-4: is an error in every language — the engine writes no word — and quiet when every id is set', async () => {
    const files = { 'pwpack.json': APP, 'app/plan.json': plan() }
    const tr = checkMessages(await project(files))
    expect(tr.map((i) => [i.code, i.severity])).toEqual([['MESSAGES_MISSING', 'error']])
    expect(tr[0]?.message).toContain('notFound.title, notFound.body, notFound.home')
    const en = checkMessages(await project({ 'pwpack.json': APP, 'app/plan.json': plan({ locale: 'en-GB' }) }))
    expect(en.map((i) => i.severity)).toEqual(['error'])
    // An app with no plan has written no word at all.
    expect(checkMessages(await project({ 'pwpack.json': { app: {} } })).map((i) => i.severity)).toEqual(['error'])
    const done = checkMessages(
      await project({
        'pwpack.json': APP,
        'app/plan.json': plan({ messages: { 'notFound.title': 'Sayfa yok', 'notFound.body': 'Böyle bir sayfa yok.', 'notFound.home': 'Ana sayfa' } }),
      })
    )
    expect(done).toEqual([])
  })

  it('asks for each ui.* word a placed block reads that the app does not set, naming the block', async () => {
    const own = { 'pwpack.json': { app: { notFound: 'missing' } } }
    const words = [
      { id: 'ui.menu.open', path: 'app/layout.receipt.json', block: 'blocks[0] (navbar "bar")', atomId: 'layout.navbar' },
      { id: 'ui.menu.close', path: 'app/layout.receipt.json', block: 'blocks[0] (navbar "bar")', atomId: 'layout.navbar' },
      { id: 'ui.menu.open', path: 'app/surfaces/home.receipt.json', block: 'blocks[1] (navbar "n")', atomId: 'layout.navbar' },
    ]
    const issues = checkMessages(await project({ ...own, 'app/plan.json': plan({ messages: { 'ui.menu.close': 'Menüyü kapat' } }) }), words)
    expect(issues.map((i) => [i.code, i.severity, i.path])).toEqual([['MESSAGES_MISSING', 'error', 'app/plan.json']])
    expect(issues[0]?.message).toContain('ui.menu.open (layout.navbar, read by blocks[0] (navbar "bar") in app/layout.receipt.json and 1 more)')
    expect(issues[0]?.message).not.toContain('ui.menu.close')
    // An empty word is no word.
    expect(checkMessages(await project({ ...own, 'app/plan.json': plan({ messages: { 'ui.menu.open': '', 'ui.menu.close': 'x' } }) }), words)).toHaveLength(1)
    expect(checkMessages(await project({ ...own, 'app/plan.json': plan({ messages: { 'ui.menu.open': 'Menü', 'ui.menu.close': 'Kapat' } }) }), words)).toEqual([])
  })

  it('asks a pack (no app member) for no messages: it is not opened as an app', async () => {
    expect(checkMessages(await project({ 'pwpack.json': { id: '@pwpack/cards', version: '0.1.0' } }))).toEqual([])
    expect(checkMessages(await project({ 'pwpack.json': { id: '@pwpack/cards', version: '0.1.0' }, 'app/plan.json': plan() }))).toEqual([])
  })
})

describe('STATUS_KEY_UNKNOWN (E6)', () => {
  it('flags a statusKeys member the runtime never writes — 2.2’s message — on a form binding and a write action', async () => {
    const root = await project({
      'app/surfaces/a.receipt.json': {
        blocks: [{ id: 'b', type: 'button', props: { action: { type: 'write', sourceId: 's', op: 'delete', statusKeys: { error: 'failed', mesage: 'm' } } } }],
        capabilities: [
          {
            capability: 'platform/entities',
            config: { formBindings: [{ formId: 'f', sourceId: 's', statusKeys: { loading: 'l', success: 'ok', reason: 'why', fields: 'which', detail: 'd', message: 'msg' } }] },
          },
        ],
      },
    })
    const issues = checkStatusKeys(root)
    expect(issues.map((i) => [i.code, i.severity])).toEqual([
      ['STATUS_KEY_UNKNOWN', 'warning'],
      ['STATUS_KEY_UNKNOWN', 'warning'],
    ])
    expect(issues[0]!.message).toContain('blocks[0].props.action.statusKeys.mesage')
    expect(issues[1]!.message).toContain('statusKeys.message')
    expect(issues[1]!.message).toContain('bind reason')
  })
})

describe('PLAN_TITLE_TEMPLATE_INVALID', () => {
  it('accepts exactly one %s with %% for a %, and no template at all', async () => {
    expect(checkTitleTemplate(await project({ 'app/plan.json': { titleTemplate: '%s · 100%% Acme' } }))).toEqual([])
    expect(checkTitleTemplate(await project({ 'app/plan.json': { title: 'Acme' } }))).toEqual([])
  })

  it('refuses any other', async () => {
    for (const bad of ['Acme', '%s %s', '%s at 5%', 7, "%s · {{t('app.name')}}", '{{state.x}} %s']) {
      expect(codes(checkTitleTemplate(await project({ 'app/plan.json': { titleTemplate: bad } }))), String(bad)).toEqual(['PLAN_TITLE_TEMPLATE_INVALID'])
    }
  })
})

describe('PLAN_SCRIPT_INVALID', () => {
  const script = { key: 'visits', src: 'https://cdn.example.com/tag.js', consent: 'analytics' }

  it('reports what the build refuses in plan.json scripts, with the build’s code and message', async () => {
    const bad = checkPlanScripts(await project({ 'app/plan.json': { scripts: [{ ...script, origins: { bogus: ['https://x.example.com'] } }, { ...script, key: 'b', origins: { connect: ['https://*'] } }] } }))
    expect(codes(bad)).toEqual(['PLAN_SCRIPT_INVALID', 'PLAN_SCRIPT_INVALID'])
    expect(bad[0]!.message).toMatch(/^scripts\[0\]\.origins names only script, connect, img and frame \(not bogus\)/)
    expect(bad[1]!.message).toMatch(/^scripts\[1\]\.origins — connect\.0: BLOCK_ORIGIN_INVALID/)
    expect(bad[0]!.path).toBe('app/plan.json')
  })

  it('accepts well-formed scripts and a plan without any', async () => {
    expect(checkPlanScripts(await project({ 'app/plan.json': { scripts: [{ ...script, origins: { frame: ['https://td.doubleclick.net'] } }] } }))).toEqual([])
    expect(checkPlanScripts(await project({ 'app/plan.json': { title: 'Acme' } }))).toEqual([])
  })
})

describe('the words of an app with locales (envelope §2.3)', () => {
  const app = { 'pwpack.json': { app: {} } }
  const plan = { title: 'Acme', locales: ['en', 'de'], defaultLocale: 'en' }

  it("reads the default locale's catalogue for the ids the app can reach", async () => {
    const root = await project({ ...app, 'app/plan.json': plan, 'app/messages/en.json': { 'notFound.title': 'x', 'notFound.body': 'y' } })
    const issues = checkMessages(root)
    expect(codes(issues)).toEqual(['MESSAGES_MISSING'])
    expect(issues[0]?.path).toBe('app/messages/en.json')
    expect(issues[0]?.message).toContain('notFound.home')
  })
})

describe('FONT_METRICS_UNREADABLE', () => {
  it("warns for a font file whose metrics cannot be read, as pwf build does", async () => {
    const { packFromRecord } = await import('@pwfabric/pack')
    const theme = { theme: { typography: { fontFamily: 'X, sans-serif' }, fonts: [{ family: 'X', files: [{ src: 'media/fonts/x.woff2', weight: 400 }] }] } }
    const root = await project({ 'app/definitions/appearance.json': theme })
    const bad = packFromRecord({ 'media/fonts/x.woff2': 'wOF2' + 'x'.repeat(60) })
    expect(codes(checkFontMetrics(root, bad))).toEqual(['FONT_METRICS_UNREADABLE'])
    expect(checkFontMetrics(root, packFromRecord({}))).toEqual([])
  })
})

describe('THEME_VALUE_UNSAFE', () => {
  it('warns for a theme value the build leaves out of its stylesheet', async () => {
    const issues = checkThemeValues(await project({ 'app/definitions/appearance.json': { styleVariables: { gap: '1px}body{display:none', ok: 'calc(1px + 2px)' } } }))
    expect(codes(issues)).toEqual(['THEME_VALUE_UNSAFE'])
    expect(issues[0]?.message).toContain('--gap')
    expect(checkThemeValues(await project({}))).toEqual([])
  })
})

const ALPHA = { id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c', issuer: 'https://id.example' }

describe('checkSignIn', () => {
  const auth = async (body: Record<string, unknown>) => checkSignIn(await project({ 'app/definitions/auth.json': body }))
  const member = { subject: 'member', model: 'Chore', rule: 'read' }

  it('says nothing about an app with no auth.json, a public app, or one with a way in', async () => {
    expect(checkSignIn(await project({}))).toEqual([])
    expect(await auth({ access: { rules: [{ subject: 'public', model: 'Menu', rule: 'read' }] } })).toEqual([])
    expect(await auth({ methods: ['password'], registration: 'invite', access: { rules: [member] } })).toEqual([])
    expect(await auth({ providers: [ALPHA], access: { rules: [member] } })).toEqual([])
    expect(
      await auth({ topology: 'external', issuer: { issuer: 'https://login.example', clientId: 'c' }, access: { rules: [member] } })
    ).toEqual([])
  })

  it('AUTH_NO_WAY_IN: a member, role, own or match rule (or required) with no methods', async () => {
    for (const rule of [
      member,
      { subject: 'parent', model: 'Completion', rule: 'create' },
      { subject: 'public', model: 'Note', rule: 'create, read own' },
      { subject: 'public', model: 'Task', rule: 'read', match: { field: 'assignee', equals: '$caller.email' } },
    ]) {
      const issues = await auth({ access: { rules: [rule] } })
      expect(issues.map((i) => [i.code, i.severity, i.path])).toEqual([['AUTH_NO_WAY_IN', 'warning', 'app/definitions/auth.json']])
      expect(issues[0]?.message).toContain(`"${rule.subject}" ${rule.model}`)
      expect(issues[0]?.message).toContain('"methods": ["password"]')
    }
    expect(codes(await auth({ required: true, methods: [] }))).toEqual(['AUTH_NO_WAY_IN'])
    expect((await auth({ required: true }))[0]?.message).toContain('sign-in is required')
  })

  it('AUTH_NO_WAY_IN is not judged for an external topology (its issuer is its way in)', async () => {
    expect(await auth({ topology: 'external', required: true, access: { rules: [member] } })).toEqual([])
  })

  it('REGISTRATION_UNSTATED: a password door that leaves registration to the default, which it names', async () => {
    const optional = await auth({ methods: ['password'], access: { rules: [member] } })
    expect(optional.map((i) => [i.code, i.severity])).toEqual([['REGISTRATION_UNSTATED', 'warning']])
    expect(optional[0]?.message).toContain('"open" by default')
    expect(optional[0]?.message).toContain('every "member" rule is open')
    const required = await auth({ required: true, methods: ['password'] })
    expect(required[0]?.message).toContain('"closed" by default')
    for (const registration of ['open', 'invite', 'closed']) expect(await auth({ methods: ['password'], registration })).toEqual([])
    // No password door, no account form: registration is not asked for.
    expect(await auth({ providers: [ALPHA] })).toEqual([])
  })
})

describe('PROVIDER_INVALID', () => {
  const auth = async (body: Record<string, unknown>) => checkSignIn(await project({ 'app/definitions/auth.json': body }))

  it('accepts a valid oidc provider and a valid oauth2 one', async () => {
    const oauth2 = { id: 'beta', label: 'Beta', kind: 'oauth2', clientId: 'c', authorizeUrl: 'https://id.example/a', tokenUrl: 'https://id.example/t', userinfoUrl: 'https://id.example/u' }
    expect(await auth({ providers: [ALPHA, oauth2] })).toEqual([])
  })

  it('names what is wrong: a secret in the file, a public client without PKCE, a missing address, a duplicate id', async () => {
    const issues = await auth({
      providers: [
        { ...ALPHA, clientSecret: 'x' },
        { ...ALPHA, id: 'b', pkce: false },
        { id: 'c', label: 'C', kind: 'oauth2', clientId: 'c' },
        ALPHA,
      ],
    })
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['PROVIDER_INVALID', 'error'], ['PROVIDER_INVALID', 'error'], ['PROVIDER_INVALID', 'error'], ['PROVIDER_INVALID', 'error']])
    expect(issues[0]?.message).toContain('providers[0]')
    expect(issues[1]?.message).toContain('must use PKCE')
    expect(issues[2]?.message).toContain('authorizeUrl')
    expect(issues[3]?.message).toContain('declared twice')
  })
})

describe('AUTH_METHOD_INVALID', () => {
  const auth = async (body: Record<string, unknown>) => checkSignIn(await project({ 'app/definitions/auth.json': body }))

  it('refuses each method that is not a built-in one, and points a third-party sign-in to providers', async () => {
    const issues = await auth({ methods: ['acme', 'password', 'nonsense', 7], registration: 'open' })
    expect(issues.map((i) => [i.code, i.severity, i.path])).toEqual([['AUTH_METHOD_INVALID', 'error', 'app/definitions/auth.json']])
    expect(issues[0]?.message).toContain('"acme", "nonsense", 7')
    expect(issues[0]?.message).toContain('"password"')
    expect(issues[0]?.message).toContain('"providers"')
  })

  it('refuses methods that is not a list, and judges an external topology too', async () => {
    expect(codes(await auth({ methods: 'password' }))).toEqual(['AUTH_METHOD_INVALID'])
    const external = { topology: 'external', issuer: { issuer: 'https://login.example', clientId: 'c' } }
    expect(codes(await auth({ ...external, methods: ['acme'] }))).toEqual(['AUTH_METHOD_INVALID'])
    expect(await auth({ ...external, methods: [] })).toEqual([])
  })

  it('accepts password, an empty list and none', async () => {
    expect(await auth({ methods: ['password'], registration: 'open' })).toEqual([])
    expect(await auth({ methods: [] })).toEqual([])
    expect(await auth({ providers: [ALPHA] })).toEqual([])
  })
})

describe('MESSAGES_MISSING: gate.noProvider', () => {
  const ids = async (body: Record<string, unknown>) =>
    reachableMessageIds(await project({ 'app/plan.json': { title: 'Ev', locale: 'tr-TR' }, 'app/definitions/auth.json': body }))

  it('a door of providers alone reaches the gate’s "no way in yet" line; a password door does not', async () => {
    expect(await ids({ providers: [ALPHA] })).toContain('gate.noProvider')
    expect(await ids({ methods: ['password'], providers: [ALPHA], registration: 'open' })).not.toContain('gate.noProvider')
    expect(await ids({ topology: 'external', issuer: { issuer: 'https://login.example', clientId: 'c' } })).not.toContain('gate.noProvider')
  })

  it('is reported when the app does not set it', async () => {
    const root = await project({
      'pwpack.json': APP,
      'app/plan.json': { title: 'Ev', locale: 'tr-TR', messages: {} },
      'app/definitions/auth.json': { providers: [ALPHA] },
    })
    const [issue] = checkMessages(root).filter((i) => i.code === 'MESSAGES_MISSING')
    expect(issue?.message).toContain('gate.noProvider')
  })
})

describe('ENDPOINT_NAMES_SOURCE and FORM_FIELD_DUPLICATE (4.5)', () => {
  const persistence = (dataSources: unknown[]) => ({ capability: 'platform/persistence', config: { dataSources } })
  const page = (receipt: unknown) => [{ path: 'app/surfaces/home.receipt.json', drawn: receipt }]

  it('flags an endpoint expression that names another data source', () => {
    const issues = checkPageData(
      page({
        blocks: [],
        capabilities: [
          persistence([
            { id: 'files', kind: 'rest', endpoint: '/api/files' },
            { id: 'file', kind: 'rest', endpoint: '/api/files/{{ includes(files, state.pick) ? state.pick : "" }}' },
            { id: 'ok', kind: 'rest', endpoint: '/api/x/{{state.files}}?q={{state.q}}' },
            { id: 'member', kind: 'rest', endpoint: '/api/x/{{state.pick.files}}' },
            { id: 'quoted', kind: 'rest', endpoint: '/api/x/{{"files"}}' },
            { id: 'entity', kind: 'entity', endpoint: '/api/{{files}}' },
          ]),
        ],
      })
    )
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['ENDPOINT_NAMES_SOURCE', 'warning']])
    expect(issues[0]!.message).toContain('"file"')
    expect(issues[0]!.message).toContain('"files"')
    expect(issues[0]!.path).toBe('app/surfaces/home.receipt.json')
  })

  it('flags two fields of one name in a form, and says when a hidden required one blocks it', () => {
    const issues = checkPageData(
      page({
        blocks: [
          {
            id: 'signup',
            type: 'form.form',
            children: [
              { id: 'a', type: 'form.input', props: { name: 'email' } },
              { id: 'b', type: 'form.input', props: { name: 'email', required: true }, visibleWhen: '{{state.other}}' },
              { id: 'c', type: 'form.input', props: { name: 'city' } },
              { id: 'i1', type: 'icon', props: { name: 'check' } },
              { id: 'i2', type: 'icon', props: { name: 'check' } },
              { id: 'r1', type: 'form.radio', props: { name: 'plan' } },
              { id: 'r2', type: 'form.radio', props: { name: 'plan' } },
            ],
          },
          { id: 'search', type: 'form.input', props: { name: 'email' } },
        ],
      })
    )
    expect(issues.map((i) => i.code)).toEqual(['FORM_FIELD_DUPLICATE'])
    expect(issues[0]!.message).toContain('"email"')
    expect(issues[0]!.message).toContain('hidden by visibleWhen')
  })

  it('judges a form named by a binding, and a plain pair without the hidden note', () => {
    const issues = checkPageData(
      page({
        blocks: [{ id: 'f', type: 'section', children: [{ type: 'text-input', props: { name: 'x' } }, { type: 'text-input', props: { name: 'x' } }] }],
        capabilities: [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', sourceId: 's' }] } }],
      })
    )
    expect(issues.map((i) => i.code)).toEqual(['FORM_FIELD_DUPLICATE'])
    expect(issues[0]!.message).not.toContain('hidden')
  })

  it('reports what the layout gives every page once', () => {
    const drawn = { blocks: [{ id: 'f', type: 'form.form', children: [{ type: 'form.input', props: { name: 'q' } }, { type: 'form.input', props: { name: 'q' } }] }] }
    const issues = checkPageData([
      { path: 'app/surfaces/a.receipt.json', drawn },
      { path: 'app/surfaces/b.receipt.json', drawn },
    ])
    expect(issues).toHaveLength(1)
    expect(issues[0]!.path).toBe('app/surfaces/a.receipt.json')
  })

  it('accepts statusKeys.progress', async () => {
    const root = await project({ 'app/surfaces/a.receipt.json': { blocks: [], capabilities: [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', sourceId: 's', statusKeys: { progress: 'pct' } }] } }] } })
    expect(checkStatusKeys(root)).toEqual([])
  })
})
