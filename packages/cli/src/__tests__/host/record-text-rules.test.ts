/**
 * The development host keeps a text field's `maxLength`, `minLength` and
 * `pattern` from entities.json: they were dropped when the declaration was
 * read, so 21 characters were stored where 5 were allowed.
 */
import { describe, expect, it } from 'vitest'
import { prepareRecordWrite } from '@pwfabric/contracts/record-write'
import { entityDeclarationsOf } from '../../host/index.js'

describe('entityDeclarationsOf keeps the text rules', () => {
  const [ticket] = entityDeclarationsOf({
    entities: [{ typeId: 'Ticket', fields: [{ name: 'code', type: 'text', maxLength: 5, minLength: 2, pattern: '[a-z]+' }] }],
  })
  it('reads them', () => {
    expect(ticket!.fields[0]).toMatchObject({ maxLength: 5, minLength: 2, pattern: '[a-z]+' })
  })
  it('and a write through the record contract refuses a longer value', () => {
    const r = prepareRecordWrite({ fields: ticket!.fields, body: { code: 'abcdefghijklmnopqrstu' }, op: 'create', now: '2026-12-22T00:00:00Z' })
    expect(r).toMatchObject({ ok: false, message: 'code: must be at most 5 characters' })
  })
})
