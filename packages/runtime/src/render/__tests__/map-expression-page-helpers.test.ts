/**
 * The expression `map(list, '…')` reads is read where the call stands: in the
 * app's locale, with the page's helpers (expressions §6).
 */
import { describe, expect, it } from 'vitest'
import { messageHelpers } from '../messages.js'
import { resolveValueIn } from '../resolve-expressions.js'

describe('an expression inside map()', () => {
  const ctx = { rows: [{ day: '2026-08-07', kind: 'tea', n: 1234.5 }] }
  const page = { helpers: messageHelpers({ tea: 'Çay', day: '{d} günü' }, 'tr-TR'), locale: 'tr-TR' }
  const read = (text: string): unknown => resolveValueIn(text, ctx, page)

  it('writes dates and numbers in the app\'s locale', () => {
    expect(read("{{join(map(rows, \"formatDate(item.day, 'd MMMM')\"), ', ')}}")).toBe('7 Ağustos')
    expect(read("{{join(map(rows, \"date(item.day, 'long')\"), ', ')}}")).toBe('7 Ağustos 2026')
    expect(read("{{join(map(rows, 'number(item.n, 1)'), '')}}")).toBe('1.234,5')
  })

  it('reads the app\'s words, and still nothing else of the page', () => {
    expect(read("{{join(map(rows, \"t(item.kind) + ' ' + t('day', { d: formatDate(item.day, 'd MMMM') })\"), '')}}")).toBe('Çay 7 Ağustos günü')
    expect(read("{{join(map(rows, 'length(rows)'), '')}}")).toBe('0')
  })
})
