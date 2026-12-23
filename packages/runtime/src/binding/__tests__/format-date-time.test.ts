/**
 * `formatDate` writes the time of day: `HH:mm` printed itself literally.
 *
 * @module @pwfabric/runtime/binding/__tests__/format-date-time
 */
import { describe, it, expect } from 'vitest'
import { localeHelpers } from '../expression.js'

const fd = (locale: string) => localeHelpers(locale).formatDate as (...a: unknown[]) => unknown

describe('formatDate time tokens', () => {
  it('writes hours, minutes and seconds of a local date-time', () => {
    const en = fd('en-GB')
    expect(en('2026-11-18T13:05:09', 'HH:mm')).toBe('13:05')
    expect(en('2026-11-18T13:05:09', 'yyyy-MM-dd HH:mm:ss')).toBe('2026-11-18 13:05:09')
    expect(en('2026-11-18T09:05', 'H:mm')).toBe('9:05')
    expect(en('2026-11-18T13:05', 'hh:mm')).toBe('01:05')
    expect(en('2026-11-18T13:05', 'h:mm')).toBe('1:05')
    expect(en('2026-11-18T00:30', 'h:mm')).toBe('12:30')
    expect(en('2026-11-18T12:00', 'h')).toBe('12')
    expect(en(new Date(2026, 10, 18, 23, 59, 1), 'HH:mm:ss')).toBe('23:59:01')
  })

  it('a date without a time is midnight', () => {
    expect(fd('en-GB')('2026-11-18', 'd MMM HH:mm')).toBe('18 Nov 00:00')
  })

  it('writes the day period as the locale does', () => {
    expect(fd('en-US')('2026-11-18T13:05', 'h:mm a')).toBe('1:05 PM')
    expect(fd('en-US')('2026-11-18T09:05', 'h:mm a')).toBe('9:05 AM')
    const tr = fd('tr-TR')('2026-11-18T13:05', 'a h:mm') as string
    expect(tr).toMatch(/^\S+ 1:05$/)
    expect(tr).not.toBe('a 1:05')
  })

  it('keeps quoted text and other letters as written', () => {
    expect(fd('en-GB')('2026-11-18T13:05', "d MMM 'at' HH:mm")).toBe('18 Nov at 13:05')
    expect(fd('tr-TR')('2026-11-18T13:05', "'Saat' HH.mm")).toBe('Saat 13.05')
    expect(fd('en-GB')('2026-11-18T13:05', 'HH:mm Z q')).toBe('13:05 Z q')
    // a single m or s is a letter, not a token
    expect(fd('en-GB')('2026-11-18T13:05:09', 'm s')).toBe('m s')
  })
})

describe('formatDate: the moment.js spellings (5.3)', () => {
  it('D, DD, YY and YYYY are tokens: D MMM YYYY printed D Dec YYYY', () => {
    expect(fd('en-GB')('2026-12-05', 'D MMM YYYY')).toBe('5 Dec 2026')
    expect(fd('en-GB')('2026-12-05', 'DD/MM/YY')).toBe('05/12/26')
    // a quoted word stays as written (guard)
    expect(fd('en-GB')('2026-12-05', "'Due' D")).toBe('Due 5')
  })
})
