/**
 * `pwf validate` on sources that read one record by id (`recordId`,
 * data-protocol §2.2):
 *
 *  - SOURCE_RECORD_ID_INVALID (error): `recordId` with a list member (`query`,
 *    `aggregate`, `serverQuery`) or on a source kind that reads no records;
 *  - ACCESS_VIEW_MISSING (error): an own-records type a `recordId` source
 *    reads that no access rule lets anyone view;
 *  - SOURCE_RECORD_ID_SUGGESTED (info): a list filtered `id eq …` for one row,
 *    which `recordId` reads by the `view` grant instead of `list`.
 */
import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { findingNumber } from '@pwfabric/contracts/findings'
import { checkRecordSources } from '../../commands/lib/record-sources.js'
import { tempDir } from './helpers.js'

async function project(files: Record<string, unknown>): Promise<string> {
  const root = await tempDir()
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), typeof body === 'string' ? body : JSON.stringify(body))
  }
  return root
}

const receipt = (...dataSources: unknown[]) => ({ blocks: [], capabilities: [{ capability: 'platform/persistence', config: { dataSources } }] })
const entities = { entities: [{ typeId: 'Booking', fields: [{ name: 'name', type: 'text' }] }, { typeId: 'Note', fields: [{ name: 'n', type: 'text' }] }] }
const rules = (...r: unknown[]) => ({ methods: ['password'], access: { rules: r } })
const booking = (extra: Record<string, unknown> = {}) => ({ id: 'booking', kind: 'entity', entityType: 'Booking', recordId: '{{state.id}}', ...extra })
const found = (issues: { severity: string; code: string; path: string }[]) => issues.map((i) => [i.severity, i.code, i.path])

describe('checkRecordSources', () => {
  it('passes a recordId source the rules let someone view', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': rules({ subject: 'public', model: 'Booking', rule: 'create, view' }, { subject: 'member', model: 'Note', rule: 'read own' }),
      'app/surfaces/a.receipt.json': receipt(booking(), { id: 'note', kind: 'entity', entityType: 'Note', recordId: '{{state.n}}' }),
    })
    expect(checkRecordSources(root)).toEqual([])
  })

  it('SOURCE_RECORD_ID_INVALID: recordId with a list member, or on a kind that reads no records', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': rules({ subject: 'public', model: 'Booking', rule: 'read' }),
      'app/surfaces/a.receipt.json': receipt(booking({ query: { pagination: { limit: 1 } } })),
      'app/surfaces/b.receipt.json': receipt(booking({ aggregate: { fn: 'count' } })),
      'app/surfaces/c.receipt.json': receipt({ id: 's', kind: 'static', staticData: [], recordId: 'x' }),
      'app/surfaces/d.receipt.json': receipt({ id: 'r', kind: 'rest', endpoint: '/api/items', recordId: '{{state.id}}', serverQuery: true }),
      'app/surfaces/e.receipt.json': receipt({ id: 'r', kind: 'rest', endpoint: '/api/items', recordId: '{{state.id}}' }),
    })
    expect(found(checkRecordSources(root))).toEqual([
      ['error', 'SOURCE_RECORD_ID_INVALID', 'app/surfaces/a.receipt.json'],
      ['error', 'SOURCE_RECORD_ID_INVALID', 'app/surfaces/b.receipt.json'],
      ['error', 'SOURCE_RECORD_ID_INVALID', 'app/surfaces/c.receipt.json'],
      ['error', 'SOURCE_RECORD_ID_INVALID', 'app/surfaces/d.receipt.json'],
    ])
    expect(checkRecordSources(root)[0]!.message).toContain('"query"')
  })

  it('ACCESS_VIEW_MISSING: rules name the type but grant nobody view; a type no rule names is ACCESS_RULE_MISSING’s', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': rules({ subject: 'public', model: 'Booking', rule: 'create, list' }),
      'app/surfaces/a.receipt.json': receipt(booking(), { id: 'note', kind: 'entity', entityType: 'Note', recordId: '{{state.n}}' }),
    })
    expect(found(checkRecordSources(root))).toEqual([['error', 'ACCESS_VIEW_MISSING', 'app/surfaces/a.receipt.json']])
    expect(checkRecordSources(root)[0]!.message).toContain('Booking')
  })

  it('ACCESS_VIEW_MISSING is not raised for an app with no access rule (open in pwf dev; ACCESS_RULE_MISSING reports it) nor for a connector source', async () => {
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/surfaces/a.receipt.json': receipt(booking(), booking({ id: 'b2', connector: 'crm' })),
    })
    expect(checkRecordSources(root)).toEqual([])
  })

  it('SOURCE_RECORD_ID_SUGGESTED: an own-records list that filters id eq for one row (info)', async () => {
    const byId = { filter: { field: 'id', operator: 'eq', value: '{{state.id}}' } }
    const root = await project({
      'app/definitions/entities.json': entities,
      'app/definitions/auth.json': rules({ subject: 'public', model: 'Booking', rule: 'read' }),
      'app/surfaces/a.receipt.json': receipt({ id: 'one', kind: 'entity', entityType: 'Booking', notFoundWhenEmpty: true, query: byId }),
      'app/surfaces/b.receipt.json': receipt({ id: 'one', kind: 'entity', entityType: 'Booking', query: { ...byId, pagination: { limit: 1 } } }),
      // Not one row: a list by another field, or by id with more rows asked.
      'app/surfaces/c.receipt.json': receipt({ id: 'l', kind: 'entity', entityType: 'Booking', query: { filter: { field: 'name', operator: 'eq', value: 'x' }, pagination: { limit: 1 } } }),
      'app/surfaces/d.receipt.json': receipt({ id: 'l', kind: 'entity', entityType: 'Booking', query: { ...byId, pagination: { limit: 20 } } }),
      'app/surfaces/e.receipt.json': receipt({ id: 'l', kind: 'entity', entityType: 'Booking', connector: 'crm', notFoundWhenEmpty: true, query: byId }),
    })
    expect(found(checkRecordSources(root))).toEqual([
      ['info', 'SOURCE_RECORD_ID_SUGGESTED', 'app/surfaces/a.receipt.json'],
      ['info', 'SOURCE_RECORD_ID_SUGGESTED', 'app/surfaces/b.receipt.json'],
    ])
  })

  it('every code it raises has a number', () => {
    for (const code of ['SOURCE_RECORD_ID_INVALID', 'SOURCE_RECORD_ID_SUGGESTED', 'ACCESS_VIEW_MISSING']) {
      expect([code, findingNumber(code)]).toEqual([code, expect.stringMatching(/^PWF\d{4}$/)])
    }
  })
})
