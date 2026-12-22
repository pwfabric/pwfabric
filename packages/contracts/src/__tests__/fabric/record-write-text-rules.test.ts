/**
 * A text field's length and form, and a date that is on the calendar, are
 * checked on the write path. `maxLength` on an entity's text field was
 * ignored by the server (21 characters stored where 5 were allowed), and
 * `2026-02-30` passed as a date.
 */
import { describe, expect, it } from 'vitest'
import { prepareRecordWrite, readRecordFieldValue } from '../../fabric/record-write.js'

const write = (fields: Parameters<typeof prepareRecordWrite>[0]['fields'], body: Record<string, unknown>, op: 'create' | 'update' = 'create') =>
  prepareRecordWrite({ fields, body, op, now: '2026-12-22T10:00:00Z' })

describe('text: minLength, maxLength, pattern', () => {
  const fields = [
    { name: 'code', type: 'text', maxLength: 5, minLength: 2 },
    { name: 'mail', type: 'email', maxLength: 12 },
    { name: 'sku', type: 'text', pattern: '[A-Z]{3}-\\d{3}' },
  ]
  it('refuses a value longer than maxLength, by characters (not bytes)', () => {
    const r = write(fields, { code: 'abcdefghijklmnopqrstu' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.message).toBe('code: must be at most 5 characters')
    expect(write(fields, { code: 'ğüşçö' }).ok).toBe(true)
    expect(write(fields, { code: '😀😀😀😀😀' }).ok).toBe(true)
  })
  it('refuses a value shorter than minLength; an empty optional value is no value', () => {
    expect(write(fields, { code: 'a' })).toMatchObject({ ok: false, message: 'code: must be at least 2 characters' })
    expect(write(fields, {}).ok).toBe(true)
  })
  it('an e-mail field too', () => {
    expect(write(fields, { mail: 'someone@example.com' })).toMatchObject({ ok: false, message: 'mail: must be at most 12 characters' })
  })
  it('pattern is the whole value', () => {
    expect(write(fields, { sku: 'ABC-123' }).ok).toBe(true)
    expect(write(fields, { sku: 'xABC-123' })).toMatchObject({ ok: false, message: 'sku: does not have the expected form' })
    expect(write(fields, { sku: 'ABC-1234' }).ok).toBe(false)
  })
  it('an unreadable pattern refuses nothing (validate reports it)', () => {
    expect(readRecordFieldValue({ type: 'text', pattern: '([' }, 'x')).toEqual({ value: 'x' })
  })
  it('an update is checked the same way', () => {
    expect(write(fields, { code: 'toolongvalue' }, 'update').ok).toBe(false)
  })
})

describe('date: a day on the calendar', () => {
  const f = { type: 'date' }
  it('refuses a day the month does not have', () => {
    for (const bad of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-02-30T10:00:00Z', '2026-01-01T24:30', '2026-01-01T10:60'])
      expect(readRecordFieldValue(f, bad), bad).toEqual({ error: 'must be an ISO 8601 date' })
  })
  it('accepts a real one, leap days included', () => {
    for (const good of ['2028-02-29', '2026-12-31', '2026-03-01T23:59:59Z', '2026-03-01T09:30:00+03:00', '2000-02-29'])
      expect(readRecordFieldValue(f, good), good).toEqual({ value: good })
    expect(readRecordFieldValue(f, '1900-02-29')).toEqual({ error: 'must be an ISO 8601 date' })
  })
})
