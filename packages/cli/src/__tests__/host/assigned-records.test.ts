/**
 * Records owned by someone else (definitions, `access` `match`), and pages
 * of a collection larger than the default page (data-protocol §3.1, §5.1).
 *
 * `read own` is who CREATED a record, so staff could not make an invoice a
 * customer then reads: a client portal, a per-customer invoice, "each
 * student sees their own grade" were impossible. A rule's `match` limits it
 * to the records whose field holds the caller's value; only a role that may
 * update every record assigns that field.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authDeclarationOf } from '../../host/definitions.js'
import { HostError, readEntities, RecordStore, accessOf, type EntityDeclaration } from '../../host/index.js'

function app(): string {
  const root = mkdtempSync(join(tmpdir(), 'pwf-assigned-'))
  mkdirSync(join(root, 'app', 'definitions'), { recursive: true })
  writeFileSync(
    join(root, 'app', 'definitions', 'entities.json'),
    JSON.stringify({
      entities: [
        {
          typeId: 'Invoice',
          fields: [
            { name: 'title', type: 'text' },
            { name: 'amount', type: 'number' },
            { name: 'customerEmail', type: 'email' },
            { name: 'createdBy', type: 'text', server: 'owner' },
          ],
        },
        {
          typeId: 'Grade',
          fields: [{ name: 'student', type: 'text' }, { name: 'score', type: 'number' }],
        },
        { typeId: 'Log', fields: [{ name: 'n', type: 'number' }] },
      ],
    })
  )
  return root
}

const auth = authDeclarationOf({
  required: true,
  methods: ['password'],
  access: {
    roles: ['staff', 'helper'],
    rules: [
      { subject: 'staff', model: 'Invoice', rule: 'read, write' },
      { subject: 'member', model: 'Invoice', rule: 'read', match: { field: 'customerEmail', equals: '$caller.email' } },
      { subject: 'member', model: 'Invoice', rule: 'create' },
      { subject: 'helper', model: 'Invoice', rule: 'create, read own, update own' },
      { subject: 'staff', model: 'Grade', rule: 'read, write' },
      { subject: 'member', model: 'Grade', rule: 'read', match: { field: 'student', equals: '$caller.id' } },
      { subject: 'member', model: 'Grade', rule: 'read', match: { field: 'nope', equals: '$caller.id' } },
      { subject: 'public', model: 'Log', rule: 'read, create' },
    ],
  },
})

const staffUser = { id: 'dev-user', email: 'dev@example.test', displayName: 'Developer' }
const staff = { principal: staffUser }
const ali = { principal: { id: 'dev-ali@example.com', email: 'ali@example.com', displayName: 'Ali' } }
const bob = { principal: { id: 'dev-bob@example.com', email: 'bob@example.com', displayName: 'Bob' } }

function setup(devRoles: readonly string[] = ['staff']) {
  const root = app()
  const entities = readEntities(root)
  const entity = (id: string): EntityDeclaration => entities.find((e) => e.typeId === id)!
  const store = new RecordStore(root, staffUser, { devRoles })
  const t = (type: string, caller: { principal: typeof staffUser | undefined }) => ({ entity: entity(type), auth, caller })
  return { store, entity, t }
}

const refusal = (fn: () => unknown): { status: number; code: string; message: string } => {
  try {
    fn()
  } catch (err) {
    if (err instanceof HostError) return { status: err.status, code: err.code, message: err.message }
    throw err
  }
  throw new Error('not refused')
}

describe('access match — records assigned to the caller', () => {
  it('staff create an invoice for a customer; only that customer reads it', () => {
    const { store, t } = setup()
    const forAli = store.create(t('Invoice', staff), { title: 'Kasım', amount: 1200, customerEmail: 'Ali@Example.com ' })
    store.create(t('Invoice', staff), { title: 'Aralık', amount: 900, customerEmail: 'bob@example.com' })

    const alis = store.list(t('Invoice', ali), new URLSearchParams())
    expect(alis.data.map((r) => r.title)).toEqual(['Kasım'])
    expect(alis.meta.scope).toBe('owner')
    expect(store.read(t('Invoice', ali), String(forAli.id))).toMatchObject({ title: 'Kasım' })
    expect(refusal(() => store.read(t('Invoice', bob), String(forAli.id)))).toMatchObject({ status: 404 })
    expect(store.list(t('Invoice', staff), new URLSearchParams()).meta).toMatchObject({ total: 2, scope: 'project' })
  })

  it('a customer cannot assign a record to someone else, nor forge another address', () => {
    const { store, t } = setup()
    expect(refusal(() => store.create(t('Invoice', bob), { title: 'x', customerEmail: 'ali@example.com' }))).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: 'customerEmail: only staff may assign a Invoice record to someone else',
    })
    // Their own address, or none, is theirs to write.
    expect(store.create(t('Invoice', bob), { title: 'mine', customerEmail: 'BOB@example.com' })).toMatchObject({ title: 'mine' })
    expect(store.create(t('Invoice', bob), { title: 'none' })).toMatchObject({ title: 'none' })
    expect(store.list(t('Invoice', bob), new URLSearchParams()).data.map((r) => r.title)).toEqual(['mine'])
  })

  it('a role with only own access cannot assign either; a signed-out visitor matches nothing', () => {
    const { store, t } = setup(['helper'])
    expect(refusal(() => store.create(t('Invoice', staff), { title: 'x', customerEmail: 'ali@example.com' }))).toMatchObject({ status: 403 })
    expect(refusal(() => store.list(t('Invoice', { principal: undefined }), new URLSearchParams()))).toMatchObject({ status: 401 })
  })

  it('a member updating their own record cannot move the matched field away', () => {
    const { store, t } = setup(['helper'])
    const mine = store.create(t('Invoice', staff), { title: 'h' })
    expect(refusal(() => store.update(t('Invoice', staff), String(mine.id), { customerEmail: 'ali@example.com' }))).toMatchObject({
      status: 403,
      message: expect.stringContaining('customerEmail:'),
    })
    expect(store.update(t('Invoice', staff), String(mine.id), { title: 'renamed' })).toMatchObject({ title: 'renamed' })
  })

  it('$caller.id matches an account id; a match on an undeclared field grants nothing', () => {
    const { store, t } = setup()
    store.create(t('Grade', staff), { student: 'dev-ali@example.com', score: 88 })
    store.create(t('Grade', staff), { student: 'dev-bob@example.com', score: 71 })
    expect(store.list(t('Grade', ali), new URLSearchParams()).data.map((r) => r.score)).toEqual([88])
    expect(accessOf(t('Grade', ali).entity, auth, { principal: ali.principal, roles: [] }).list).toBe('own')
    expect(accessOf(t('Grade', ali).entity, auth, { principal: undefined, roles: [] }).list).toBe('none')
  })
})

describe('list pages — the default page is stated, the query is applied by the host', () => {
  it('without a limit the answer is the first 100 and says truncated; with one it pages', () => {
    const { store, t } = setup()
    for (let n = 0; n < 230; n++) store.create(t('Log', staff), { n })
    const first = store.list(t('Log', staff), new URLSearchParams())
    expect(first.data).toHaveLength(100)
    expect(first.meta).toMatchObject({ total: 230, limit: 100, offset: 0, truncated: true })

    const page3 = store.list(t('Log', staff), new URLSearchParams({ limit: '100', offset: '200', sort: 'n:desc' }))
    expect(page3.data.map((r) => r.n)).toEqual(Array.from({ length: 30 }, (_, i) => 29 - i))
    expect(page3.meta).toMatchObject({ total: 230, limit: 100, offset: 200 })
    expect(page3.meta.truncated).toBeUndefined()

    const filtered = store.list(
      t('Log', staff),
      new URLSearchParams({ limit: '1000', filter: JSON.stringify({ field: 'n', operator: 'gte', value: 10 }) })
    )
    expect(filtered.meta).toMatchObject({ total: 220, limit: 500 })
    expect(filtered.data).toHaveLength(220)
  })
})
