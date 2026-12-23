/**
 * The development account's e-mail is one an `email` field accepts. It was
 * `dev@example.test`, which the record contract refuses (no dot in the domain),
 * so a rule matching `$caller.email` could not be tried in pwf dev.
 */
import { describe, expect, it } from 'vitest'
import { readRecordFieldValue } from '@pwfabric/contracts/record-write'
import { DEFAULT_DEV_USER } from '../../host/index.js'

describe('the development account', () => {
  it('has an address an email field accepts, on a reserved test domain', () => {
    expect(readRecordFieldValue({ type: 'email' }, DEFAULT_DEV_USER.email)).toEqual({ value: DEFAULT_DEV_USER.email })
    expect(DEFAULT_DEV_USER.email.endsWith('.test')).toBe(true)
  })
})
