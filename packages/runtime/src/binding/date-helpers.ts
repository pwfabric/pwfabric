/**
 * DATES ARE CALENDAR DAYS (expressions §6).
 *
 * A YKS countdown, "this week" in a chores app, Saturday hours in a booking
 * app and a habit streak all need arithmetic on days, and a page could only
 * compare `today()` strings. These helpers work on calendar days:
 *
 *  - a date-only value (`2026-11-18`) is that day wherever the page runs —
 *    never UTC midnight, which is the day before west of Greenwich;
 *  - a date-time (`2026-11-18T23:30:00Z`, a Date, a timestamp) is the day it
 *    falls on in the visitor's time zone, as `today()` is;
 *  - arithmetic counts days on the UTC calendar of those (y, m, d) triples, so
 *    a clock change (a 23- or 25-hour day) never makes a day disappear.
 *
 * Results are `YYYY-MM-DD` — the form a date field stores and `today()`
 * writes, so they compare as text with both. A value that is no date gives
 * `null` (numbers) or `''` (text), never NaN or "Invalid Date".
 */

const DAY_MS = 86_400_000
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** `v` as a calendar day number (days since 1970-01-01), or null when it is no date. */
export function calendarDay(v: unknown): number | null {
  if (typeof v === 'string') {
    const s = v.trim()
    if (s === '') return null
    const m = DATE_ONLY.exec(s)
    if (m) {
      const y = Number(m[1])
      const mo = Number(m[2])
      const d = Number(m[3])
      const t = Date.UTC(y, mo - 1, d)
      // 2026-02-31 is no day; Date.UTC would roll it into March.
      const back = new Date(t)
      if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null
      return t / DAY_MS
    }
    return localDay(new Date(s))
  }
  if (v instanceof Date) return localDay(v)
  if (typeof v === 'number' && Number.isFinite(v)) return localDay(new Date(v))
  return null
}

function localDay(d: Date): number | null {
  if (Number.isNaN(d.getTime())) return null
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS
}

/** A calendar day number as `YYYY-MM-DD`. */
export function isoOfDay(day: number): string {
  const d = new Date(day * DAY_MS)
  const y = d.getUTCFullYear()
  const yyyy = y < 0 ? `-${String(-y).padStart(6, '0')}` : y > 9999 ? `+${String(y).padStart(6, '0')}` : String(y).padStart(4, '0')
  return `${yyyy}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** 0 Sunday … 6 Saturday (1970-01-01 was a Thursday). */
function weekdayOfDay(day: number): number {
  return (((day + 4) % 7) + 7) % 7
}

function wholeNumber(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

/** ISO 8601 week number of a calendar day. */
function isoWeekOfDay(day: number): number {
  // The Thursday of this ISO week decides its year.
  const thursday = day + 3 - ((weekdayOfDay(day) + 6) % 7)
  const year = new Date(thursday * DAY_MS).getUTCFullYear()
  const jan1 = Date.UTC(year, 0, 1) / DAY_MS
  return Math.floor((thursday - jan1) / 7) + 1
}

/** The locale-free date helpers. */
export const CALENDAR_HELPERS: Record<string, (...args: unknown[]) => unknown> = {
  daysBetween: (a: unknown, b: unknown) => {
    const da = calendarDay(a)
    const db = calendarDay(b)
    return da === null || db === null ? null : db - da
  },
  addDays: (d: unknown, n: unknown) => {
    const day = calendarDay(d)
    return day === null ? '' : isoOfDay(day + wholeNumber(n, 0))
  },
  startOfWeek: (d: unknown, firstDay?: unknown) => {
    const day = calendarDay(d)
    if (day === null) return ''
    const first = ((wholeNumber(firstDay ?? 1, 1) % 7) + 7) % 7
    return isoOfDay(day - ((weekdayOfDay(day) - first + 7) % 7))
  },
  isoWeek: (d: unknown) => {
    const day = calendarDay(d)
    return day === null ? null : isoWeekOfDay(day)
  },
}

/**
 * The time of day of `v` in the visitor's time zone, as {@link calendarDay}
 * reads its day: a date-only value is midnight. Null when it is no date.
 */
function clockOf(v: unknown): { h: number; m: number; s: number } | null {
  if (typeof v === 'string' && DATE_ONLY.test(v.trim())) return calendarDay(v) === null ? null : { h: 0, m: 0, s: 0 }
  const d = typeof v === 'string' ? new Date(v.trim()) : v instanceof Date ? v : typeof v === 'number' && Number.isFinite(v) ? new Date(v) : null
  if (d === null || Number.isNaN(d.getTime())) return null
  return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() }
}

const NAME_STYLES = new Set(['long', 'short', 'narrow'])
const DATE_STYLES = new Set(['short', 'medium', 'long', 'full'])

/** A day as a UTC Date, for Intl to name: formatted with `timeZone: 'UTC'` it is that day everywhere. */
const utcDate = (day: number): Date => new Date(day * DAY_MS)

/**
 * The date helpers that write names, in `tag` (the app's locale; `undefined`
 * is the visitor's): `weekday(d, style?)` and `formatDate(d, format?, locale?)`.
 *
 * `formatDate`'s `format` is `short`, `medium`, `long` or `full` (the
 * locale's own date style), or a pattern of these tokens:
 *
 *  - `yyyy` year, `yy` its last two digits;
 *  - `MMMM` month name, `MMM` short month name, `MM` month 01-12, `M` 1-12;
 *  - `dd` day 01-31, `d` 1-31;
 *  - `EEEE` weekday name, `EEE` short weekday name;
 *  - `HH` hour 00-23, `H` 0-23, `hh` hour 01-12, `h` 1-12;
 *  - `mm` minutes 00-59, `ss` seconds 00-59;
 *  - `a` the day period (AM/PM) as the locale writes it (`PM`, `ÖS`);
 *  - `'text'` in single quotes, written as it is.
 *
 * Names and the day period are in the locale; the time is the visitor's
 * local time, and a date without a time is midnight. Any other letter (a
 * single `m` or `s` too) is written as it stands.
 */
export function namedDateHelpers(tag: string | undefined): Record<string, (...args: unknown[]) => unknown> {
  const fmt = (locale: string | undefined, options: Intl.DateTimeFormatOptions, day: number): string =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(utcDate(day))
  const localeOf = (explicit: unknown): string | undefined => {
    if (typeof explicit !== 'string' || explicit === '') return tag
    try {
      return Intl.getCanonicalLocales(explicit)[0]
    } catch {
      return tag
    }
  }
  return {
    weekday: (d: unknown, style?: unknown) => {
      const day = calendarDay(d)
      if (typeof style === 'string' && NAME_STYLES.has(style)) {
        return day === null ? '' : fmt(tag, { weekday: style as 'long' | 'short' | 'narrow' }, day)
      }
      return day === null ? null : weekdayOfDay(day)
    },
    formatDate: (d: unknown, format?: unknown, locale?: unknown) => {
      const day = calendarDay(d)
      if (day === null) return ''
      const loc = localeOf(locale)
      if (format === undefined || format === null || format === '') {
        return fmt(loc, { day: 'numeric', month: 'short', year: 'numeric' }, day)
      }
      const f = String(format)
      if (DATE_STYLES.has(f)) return fmt(loc, { dateStyle: f as 'short' | 'medium' | 'long' | 'full' }, day)
      const date = utcDate(day)
      const y = date.getUTCFullYear()
      const m = date.getUTCMonth() + 1
      const dd = date.getUTCDate()
      const clock = clockOf(d) ?? { h: 0, m: 0, s: 0 }
      const two = (n: number): string => String(n).padStart(2, '0')
      const h12 = clock.h % 12 === 0 ? 12 : clock.h % 12
      // `YYYY`, `YY`, `DD` and `D` are the same as `yyyy`, `yy`, `dd` and `d`
      // (the moment.js spelling authors write: `D MMM YYYY` printed `D Dec YYYY`).
      return f.replace(/'([^']*)'|yyyy|YYYY|yy|YY|MMMM|MMM|MM|M|dd|DD|d|D|EEEE|EEE|HH|H|hh|h|mm|ss|a/g, (token: string, literal?: string) => {
        if (literal !== undefined) return literal
        switch (token) {
          case 'yyyy':
          case 'YYYY': return String(y).padStart(4, '0')
          case 'yy':
          case 'YY': return String(y % 100).padStart(2, '0')
          case 'MMMM': return fmt(loc, { month: 'long' }, day)
          case 'MMM': return fmt(loc, { month: 'short' }, day)
          case 'MM': return String(m).padStart(2, '0')
          case 'M': return String(m)
          case 'dd':
          case 'DD': return String(dd).padStart(2, '0')
          case 'd':
          case 'D': return String(dd)
          case 'EEEE': return fmt(loc, { weekday: 'long' }, day)
          case 'EEE': return fmt(loc, { weekday: 'short' }, day)
          case 'HH': return two(clock.h)
          case 'H': return String(clock.h)
          case 'hh': return two(h12)
          case 'h': return String(h12)
          case 'mm': return two(clock.m)
          case 'ss': return two(clock.s)
          case 'a': return dayPeriod(loc, clock.h)
        }
        return token
      })
    },
  }
}

/** AM or PM as `locale` writes it beside a 12-hour clock (`PM`, `ÖS`); `AM`/`PM` when it names none. */
function dayPeriod(locale: string | undefined, hour: number): string {
  const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2000, 0, 1, hour)))
  return parts.find((p) => p.type === 'dayPeriod')?.value ?? (hour < 12 ? 'AM' : 'PM')
}
