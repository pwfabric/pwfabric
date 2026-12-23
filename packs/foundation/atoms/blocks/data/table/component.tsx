import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { CONTROL_BORDER, HIT_AREA_CSS, ICON_PATHS, iconOf, inkOn, listOf, safeHref, textOf, PRESS_CSS } from '../../../lib/_shared-utils.js'
import { messageOf, useAppMessage, useAppMessages } from '@pwfabric/runtime'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { useSurfaceEvents, useSurfaceId } from '../../../lib/hooks.js'

/** Stacked-card layout for a narrow table (see the render). */
const TABLE_STACK_CSS = [
  '@container (max-width: 479px) {',
  '[data-pw-table] thead { position: absolute !important; width: 1px !important; height: 1px !important; overflow: hidden !important; clip: rect(0 0 0 0) !important; white-space: nowrap !important; }',
  '[data-pw-table], [data-pw-table] tbody, [data-pw-table] tr { display: block !important; width: 100% !important; }',
  '[data-pw-table] tbody tr { padding: 8px 0 !important; border-bottom: 1px solid var(--pw-color-border) !important; }',
  '[data-pw-table] tbody tr:last-child { border-bottom: 0 !important; }',
  '[data-pw-table] td { display: grid !important; grid-template-columns: minmax(88px, 38%) minmax(0, 1fr); gap: 12px; align-items: baseline; justify-items: start; width: 100% !important; box-sizing: border-box; padding: 4px 14px !important; border: 0 !important; text-align: start !important; overflow-wrap: anywhere; }',
  '[data-pw-table] td:not([data-label]), [data-pw-table] td[data-label=""] { display: block !important; }',
  '[data-pw-table] td[data-label]:not([data-label=""])::before { content: attr(data-label); color: var(--pw-color-text-muted, #71717a); font-weight: 500; }',
  // phoneLayout "rows": one compact row per record, the header kept.
  '[data-pw-table-rows] th, [data-pw-table-rows] td { padding: 6px 8px !important; }',
  '}',
].join('\n')

/**
 * THE TABLE'S OWN CONTROLS ARE TARGETS ON A PHONE. The sort buttons (24px),
 * the filter box (33px) and link cells (17–20px) were measured under 44px at
 * 390px, and apps dropped sorting or the search to pass a target-size
 * check. Their own box (not only an invisible hit area) is at least 24px
 * everywhere and 44px on a phone or a touch screen; the row grows by the
 * difference. `!important`: each writes its smaller height inline.
 */
export const TABLE_TOUCH_CSS =
  '@media (max-width: 640px), (pointer: coarse) {' +
  ' [data-pw-table-sort], [data-pw-table-link], [data-pw-table-filter] { min-height: 44px !important; }' +
  ' }' +
  // A link cell answers the pointer with its own shape (a thicker underline)
  // and the keyboard with the theme's focus ring.
  ' @media (hover: hover) { [data-pw-table-link]:hover { text-decoration-thickness: 3px !important; } }' +
  ' [data-pw-table-link]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary)); outline-offset: 2px; }'

/**
 * The admin controls (row actions, a confirm's answers, the pager buttons) are
 * targets as the sort buttons are: 24px everywhere, 44px on a phone or a touch
 * screen. Drawn only when the table has one of them.
 */
export const TABLE_CONTROL_TOUCH_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-table-control] { min-height: 44px !important; } }' +
  ' [data-pw-table-control]:disabled { cursor: default; }'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/** One column: see `TableColumnData` below for what each member does. */
export type TableColumn = TableColumnData

export interface TableProps {
  readonly columns: readonly TableColumn[]
  /** 'data' derives the columns from the first row's keys when `columns` is empty. */
  readonly columnsFrom?: 'data'
  readonly data: readonly Readonly<Record<string, unknown>>[]
  readonly striped: boolean
  readonly bordered: boolean
  readonly hoverable: boolean
  readonly compact: boolean
  /** Header row background colour. Defaults to the card token. */
  readonly headerColor?: string
  /** Header row text colour. Defaults to inheriting the surrounding text. */
  readonly headerTextColor?: string
  /** A `data` field whose value is a colour: a left-edge stripe on the row, not shown as a column. */
  readonly rowAccentKey?: string
  /** Render a leading checkbox column with select-all + per-row selection. */
  readonly selectable: boolean
  /** The order the page holds (`{{state.<sortStateKey>}}`): `{ key, dir }`, drawn as the header's arrow. */
  readonly sort?: unknown
  /** State key the chosen rows are written to on every change (their `selectionField` values, in row order). */
  readonly selectionStateKey?: string
  /** The field that names a row in the selection and is written to `selectionStateKey` (default `id`; a row without it is known by its whole value). */
  readonly selectionField?: string
  /** The chosen ids as the page holds them: bind to `{{state.<selectionStateKey>}}` so the ticks follow the key (emptied after a bulk action). */
  readonly selected?: readonly unknown[]
  /** Bind to `"{{__loading.<sourceId>}}"`; truthy + zero rows renders skeleton rows. */
  readonly loadingWhen?: boolean
  /**
   * How many skeleton rows the loading state draws (default 3, at most 50).
   * Give it the number of rows the source usually holds — 24 hours, 10 deploys —
   * so the table does not grow when the rows land (layout shift).
   */
  readonly loadingRows?: number
  /** Bind to `"{{__errors.<sourceId>}}"`; truthy + zero rows renders a quiet error row. */
  readonly errorWhen?: string | boolean
  /**
   * Shows sort buttons on the headers (asc → desc → none). The table does
   * not sort: it writes `{ key, dir }` (or null) to `sortStateKey`, and the
   * page sorts its data, e.g. `data: "{{sortBy(products, state.sort.key, state.sort.dir)}}"`.
   */
  readonly sortable: boolean
  /** The state key the sort request is written to. Without it no sort button is shown. */
  readonly sortStateKey?: string
  /**
   * Shows a search box above the table. The table does not filter: it writes
   * the text to `filterStateKey`, and the page filters its data, e.g.
   * `data: "{{search(products, state.q, 'name', 'city')}}"`.
   */
  readonly filterable: boolean
  /** The state key the search text is written to. Without it no search box is shown. */
  readonly filterStateKey?: string
  /** The filter input's placeholder. Unset: "Filter…" (write it in the app language). */
  readonly filterPlaceholder?: string
  /** Shown in the body when there are no rows (nothing loading, nothing failed). Empty = no message. */
  readonly emptyText?: string
  /** The human message shown when `errorWhen` is truthy. Without it the bound error message itself is shown. */
  readonly errorText?: string
  /** Announced (to assistive technology) while `loadingWhen` shows the skeleton rows. */
  readonly loadingText?: string
  /**
   * Below 480px of its own width: `cards` turns each row into a label/value
   * card; `rows` keeps one compact row per record and scrolls sideways.
   */
  readonly phoneLayout: 'cards' | 'rows'
  /** The table's name for a screen reader; also names its scroll region when it scrolls sideways. */
  readonly label?: string
  /** `table-layout: fixed`: the columns take their `width`s, so tables with the same columns line up. */
  readonly fixedLayout: boolean
  /**
   * Buttons at the end of each row (edit, delete). A press emits
   * `table:row-action` carrying the action with the row filled in
   * (`{field}` → the row's value, `"{*}"` → the whole row); one with
   * `confirm` asks in the row first.
   */
  readonly rowActions?: readonly TableRowAction[]
  /** The actions column's header. Unset: the app's `ui.table.actions`. */
  readonly actionsHeader?: string
  /** The button that takes back a confirm. Unset: the app's `ui.table.cancel`. */
  readonly cancelLabel?: string
  /**
   * The state key the pager writes the row offset to (`(page - 1) * pageSize`,
   * as control.pagination). A source whose query reads it re-fetches; the
   * sort, the search box and the filters put it back to 0.
   */
  readonly pageStateKey?: string
  /** Rows per page. With `pageStateKey` it turns the pager on. */
  readonly pageSize?: number
  /** All the rows the query matches (`{{__meta.<source>.total}}`). Unset: next stays on while a page comes back full. */
  readonly totalRows?: number
  /** Choice filters above the table (a status): each writes its value to its state key, "" for all. */
  readonly filters?: readonly TableFilter[]
}

/** One row button. See `rowActions`. */
export interface TableRowAction {
  readonly id: string
  readonly label: string
  readonly variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
  readonly icon?: string
  /** One surface action or a list; `{field}` and `"{*}"` are filled from the row. */
  readonly action?: unknown
  /** A question asked in the row before the action runs ("Delete {name}?"). */
  readonly confirm?: string
  /** The button that answers yes. Unset: the action's label. */
  readonly confirmLabel?: string
}

/** One choice filter. See `filters`. */
export interface TableFilter {
  readonly stateKey: string
  readonly label: string
  /** The first option, value "" ("All statuses"). Unset: the label. */
  readonly allLabel?: string
  readonly options: readonly (string | { readonly value: string; readonly label?: string })[]
}

/**
 * PURE. A row action's value with the row filled in: a string that is exactly
 * `{field}` becomes the field's own value (a number id stays a number), `"{*}"`
 * the whole row, and `{field}` inside a longer string its text. Objects and
 * lists are filled member by member.
 */
/** What fillRowTemplate gives for an action a row's data cannot fill safely: the whole action is dropped. */
export const ROW_TEMPLATE_REFUSED: unique symbol = Symbol('pw.table.rowTemplateRefused')

/**
 * A row action with the row filled in — by ALLOWLIST. A row's data fills only
 * the data an action carries: `id`, `values`, `value`, `input` (a string that
 * is exactly `{field}` becomes the field's own value, `"{*}"` the whole row,
 * `{field}` inside a longer string its text), and the address members (`url`,
 * `path`, `href`, `endpoint`, `successRedirect`: one encoded segment per
 * `{field}`, see fillAddress). `onSuccess` / `onError` are actions and are
 * filled the same way. Anywhere else — what the action is, where it writes,
 * its `statusKeys`, a template standing where an action should — a `{field}`
 * refuses the whole action (ROW_TEMPLATE_REFUSED): it is dropped, never run
 * half-filled.
 */
export function fillRowTemplate(value: unknown, row: Readonly<Record<string, unknown>>): unknown {
  return fillActions(value, row)
}

/** An action, or a list of them. */
function fillActions(value: unknown, row: Readonly<Record<string, unknown>>): unknown {
  if (Array.isArray(value)) {
    const out = value.map((v) => fillAction(v, row))
    return out.includes(ROW_TEMPLATE_REFUSED) ? ROW_TEMPLATE_REFUSED : out
  }
  return fillAction(value, row)
}

function fillAction(action: unknown, row: Readonly<Record<string, unknown>>): unknown {
  if (action === null || typeof action !== 'object' || Array.isArray(action)) return hasTemplate(action) ? ROW_TEMPLATE_REFUSED : action
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(action as Record<string, unknown>)) {
    const filled = DATA_MEMBERS.has(k)
      ? fillData(v, row)
      : ADDRESS_MEMBERS.has(k)
        ? fillAddress(v, row)
        : k === 'onSuccess' || k === 'onError'
          ? fillActions(v, row)
          : hasTemplate(v)
            ? ROW_TEMPLATE_REFUSED
            : v
    if (filled === ROW_TEMPLATE_REFUSED) return ROW_TEMPLATE_REFUSED
    out[k] = filled
  }
  return out
}

/** The data members a row may fill. */
const DATA_MEMBERS: ReadonlySet<string> = new Set(['id', 'values', 'value', 'input'])

/** Does a value hold a `{field}` (or `{*}`) anywhere? */
function hasTemplate(v: unknown): boolean {
  if (typeof v === 'string') return /\{([\w.]+|\*)\}/.test(v)
  if (Array.isArray(v)) return v.some(hasTemplate)
  if (v !== null && typeof v === 'object') return Object.values(v as Record<string, unknown>).some(hasTemplate)
  return false
}

/** Data: every `{field}` filled, member by member. */
function fillData(value: unknown, row: Readonly<Record<string, unknown>>): unknown {
  if (typeof value === 'string') {
    if (value === '{*}') return row
    const whole = /^\{([\w.]+)\}$/.exec(value)
    if (whole) return getNestedValue(row as Record<string, unknown>, whole[1]!)
    return value.replace(/\{([\w.]+)\}/g, (_m, field: string) => displayValue(getNestedValue(row as Record<string, unknown>, field)))
  }
  if (Array.isArray(value)) return value.map((v) => fillData(v, row))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fillData(v, row)]))
  }
  return value
}

/**
 * An address: a whole-value `{field}` must be an in-app path (inAppPath); in a
 * longer template each `{field}` is one encoded segment or query value, never
 * `.` or `..`, and never empty in the path part (before the first `?` or `#`:
 * `/items/{id}` with no id would be the collection itself).
 */
function fillAddress(value: unknown, row: Readonly<Record<string, unknown>>): unknown {
  if (typeof value !== 'string') return hasTemplate(value) ? ROW_TEMPLATE_REFUSED : value
  if (value.includes('{*}')) return ROW_TEMPLATE_REFUSED
  const whole = /^\{([\w.]+)\}$/.exec(value)
  if (whole) return inAppPath(getNestedValue(row as Record<string, unknown>, whole[1]!)) ?? ROW_TEMPLATE_REFUSED
  const queryAt = value.search(/[?#]/)
  let refused = false
  const filled = value.replace(/\{([\w.]+)\}/g, (_m, field: string, offset: number) => {
    const v = getNestedValue(row as Record<string, unknown>, field)
    const text = v === null || v === undefined ? '' : String(v)
    const inPath = queryAt < 0 || offset < queryAt
    if (text === '.' || text === '..' || (inPath && text.trim() === '')) refused = true
    return encodeURIComponent(text)
  })
  return refused ? ROW_TEMPLATE_REFUSED : filled
}

/** The members of an action that are addresses: a row's data reaches them only encoded. */
const ADDRESS_MEMBERS: ReadonlySet<string> = new Set(['url', 'path', 'href', 'endpoint', 'successRedirect'])

/**
 * A row value used as a whole address: an in-app path (`/orders/7`), else
 * nothing. A control character or a backslash refuses it; `.` and `..`
 * segments are refused also percent-encoded; then it is parsed as a browser
 * parses it (same origin required) and what is returned is the parsed path,
 * query and fragment, which must start with exactly one `/` after safeHref.
 */
function inAppPath(v: unknown): string | undefined {
  const raw = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
  // Refused before anything else: a control character or a backslash is read
  // one way here and another by a browser or a server.
  // eslint-disable-next-line no-control-regex
  if (raw === '' || /[\u0000-\u001f\u007f\\]/.test(raw)) return undefined
  const text = raw.trim()
  if (!text.startsWith('/') || text.startsWith('//')) return undefined
  // Dot segments, also percent-encoded, never pass (the URL parser would fold them away).
  const decoded = text.replace(/%2e/gi, '.').replace(/%2f/gi, '/').replace(/%5c/gi, '/')
  if (decoded.startsWith('//') || decoded.split(/[/?#]/).some((seg) => seg === '.' || seg === '..')) return undefined
  // Parsed as a browser parses it: the same origin, and what is written is
  // the parsed path, query and fragment, checked again.
  let parsed: URL
  try {
    parsed = new URL(text, 'http://app.invalid')
  } catch {
    return undefined
  }
  if (parsed.origin !== 'http://app.invalid') return undefined
  // Every segment of the parsed path, decoded once, is a plain name: never a
  // separator, a backslash, a path parameter (`;`), a control character, a
  // second encoding, padding, `.` or `..`, and never empty except at the end.
  const segs = parsed.pathname.split('/').slice(1)
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!
    if (seg === '') {
      if (i === segs.length - 1) continue
      return undefined
    }
    let d: string
    try {
      d = decodeURIComponent(seg)
    } catch {
      return undefined
    }
    // eslint-disable-next-line no-control-regex
    if (/[/\\%;\u0000-\u001f\u007f]/.test(d) || d !== d.trim() || d === '.' || d === '..') return undefined
  }
  const out = parsed.pathname + parsed.search + parsed.hash
  if (!out.startsWith('/') || out.startsWith('//')) return undefined
  const safe = safeHref(out)
  return typeof safe === 'string' && safe.startsWith('/') && !safe.startsWith('//') && !safe.includes('\\') ? safe : undefined
}

/** A row's content as one string, to tell whether it changed. */
function contentOf(row: unknown): string {
  try {
    return JSON.stringify(row) ?? ''
  } catch {
    return String(row)
  }
}

/** The text of a row template (a confirm question): every `{field}` as text. */
function fillRowText(template: string, row: Readonly<Record<string, unknown>>): string {
  return template.replace(/\{([\w.]+)\}/g, (_m, field: string) => displayValue(getNestedValue(row as Record<string, unknown>, field)))
}

// ============================================================
// DEFINITION
// ============================================================

export const tableDefinition: BlockDefinition = {
  type: 'table',
  name: 'Table',
  category: 'data',
  icon: '▦',
  defaultProps: {
    columns: [],
    data: [],
    striped: false,
    bordered: true,
    hoverable: true,
    compact: false,
    selectable: false,
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

/**
 * The loading frame of one cell: a bar a line of text tall, or the box the
 * loaded cell will draw (a picture's square, an avatar's circle, a button's
 * height), so a skeleton row is exactly as tall as a loaded one.
 */
function skeletonShape(col: { type?: string; imageSize?: number }): { kind: string; width?: number; height: number } {
  if (col.type === 'image') {
    const box = typeof col.imageSize === 'number' && col.imageSize > 0 ? col.imageSize : 32
    return { kind: 'image', width: box, height: box }
  }
  if (col.type === 'avatar') return { kind: 'avatar', width: 28, height: 28 }
  if (col.type === 'button') return { kind: 'button', width: 72, height: 28 }
  return { kind: 'text', height: 12 }
}

interface TableColumnData {
  key: string
  header: string
  width?: number | string
  align?: 'start' | 'left' | 'center' | 'right' | 'end'
  type?: 'text' | 'number' | 'currency' | 'badge' | 'link' | 'avatar' | 'image' | 'button' | 'icon' | 'date'
  decimals?: number
  /** `currency`: the ISO 4217 code (TRY, EUR, USD), or `currencyKey` for a row's own. */
  currency?: string
  /** `currency`: the row field holding each row's currency code. */
  currencyKey?: string
  dateFormat?: 'short' | 'long' | 'datetime' | 'time'
  dateLocale?: string
  badgeColorKey?: string
  badgeColor?: string
  badgeColorMap?: Record<string, string>
  badgeLabelMap?: Record<string, string>
  hrefKey?: string
  hrefTemplate?: string
  /**
   * `link`: open in a new tab. The link is marked as such — an external-link
   * glyph and the words "opens in a new tab" for a screen reader — and gets
   * `rel="noopener noreferrer"`. An in-app link is written by
   * `context.appHref`, so the new tab opens the page, not the app's root.
   */
  newTab?: boolean
  /**
   * `link`: the words the link shows ("İndir"), the same in every row, in
   * place of the cell value (a file name). A screen reader hears both
   * ("İndir: rapor.pdf"), so the rows' links do not share one name.
   */
  linkLabel?: string
  avatarKey?: string
  /** `image`: the field holding the picture's text alternative (else `alt`, else decorative). */
  altKey?: string
  /** `image`: a fixed text alternative for every row's picture. */
  alt?: string
  /** `image`: the picture's box, in px (square; default 32). */
  imageSize?: number
  nameKey?: string
  showName?: boolean
  buttonLabel?: string
  buttonVariant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
  icon?: string
  iconColor?: string
}

function getNestedValue(obj: Record<string, unknown>, key: string): unknown {
  if (!key.includes('.')) return obj[key]
  return key
    .split('.')
    .reduce<unknown>(
      (curr, k) =>
        curr != null && typeof curr === 'object' ? (curr as Record<string, unknown>)[k] : undefined,
      obj
    )
}

// Object cell values (SharePoint person/lookup fields resolve to
// { LookupValue, LookupId, … }) must never surface as "[object Object]" —
// pick the conventional display field; arrays join; opaque objects go blank.
const DISPLAY_KEYS = ['LookupValue', 'Title', 'DisplayName', 'Name', 'label', 'text', 'value']
function displayValue(raw: unknown): string {
  if (raw == null) return ''
  if (Array.isArray(raw)) return raw.map(displayValue).filter(Boolean).join(', ')
  if (typeof raw === 'object') {
    for (const k of DISPLAY_KEYS) {
      const v = (raw as Record<string, unknown>)[k]
      if (typeof v === 'string' && v) return v
      if (typeof v === 'number') return String(v)
    }
    return ''
  }
  return String(raw)
}

/**
 * A DATE-ONLY STRING HAS NO INSTANT, AND READING IT AS ONE MOVES THE DAY.
 *
 * `new Date('2026-10-15')` is UTC midnight by spec, so every reader west of
 * Greenwich renders "14 Ekim" for a value that says the 15th. Appending a
 * bare time makes it that calendar day WHERE THE READER IS, which is what a
 * date-only field means. Values that DO carry an instant (`…T21:00:00Z`, the
 * shape SharePoint returns) keep instant semantics and are rendered in the
 * reader's zone — that is how `2026-10-14T21:00:00Z` reads back as 15.10.2026
 * in Istanbul, matching SharePoint's own rendering of the same row.
 */
function parseDateValue(raw: unknown): Date | null {
  const ok = (d: Date): Date | null => (Number.isNaN(d.getTime()) ? null : d)
  if (raw instanceof Date) return ok(raw)
  if (typeof raw === 'number') return ok(new Date(raw))
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return ok(new Date(`${s}T00:00:00`))
  return ok(new Date(s))
}

const DATE_FORMAT_OPTIONS: Record<string, Intl.DateTimeFormatOptions> = {
  // One human format from the app locale ("17 Nov 2026"), not 11/17/2026.
  short: { day: 'numeric', month: 'short', year: 'numeric' },
  long: { day: 'numeric', month: 'long', year: 'numeric' },
  datetime: {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
  time: { hour: '2-digit', minute: '2-digit' },
}

/**
 * PURE. The locale to format in: the column's `dateLocale`, else `appLocale`
 * (the render context's `locale`; undefined = the visitor's formats), and the
 * app locale too when the column names one this runtime cannot honour.
 *
 * A TRY/CATCH AROUND `Intl.DateTimeFormat` DOES NOT CATCH THIS, measured: an
 * unsupported-but-well-formed tag (`zzz-BOZUK`) does not throw — Intl silently
 * resolves to the RUNTIME's default locale, so the cell rendered 10/15/2026 on
 * a US-defaulted machine while the code claimed it had fallen back to Turkish.
 * Only a malformed tag throws. Both cases have to be checked, and they are
 * checked here rather than at the format call so the intent survives.
 */
function resolveDateLocale(tag: string | undefined, appLocale: string | undefined): string | undefined {
  if (!tag) return appLocale
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(tag).length > 0 ? tag : appLocale
  } catch {
    return appLocale
  }
}

/**
 * PURE. The rendered text of a `type: 'date'` cell, or '' when the value is
 * not a date. Returning '' (rather than the raw text) lets callers decide the
 * fallback: the cell falls back to the raw string so an unparseable value is
 * never silently blanked.
 */
function formatDateCell(raw: unknown, col: TableColumnData, appLocale: string | undefined): string {
  const d = parseDateValue(raw)
  if (!d) return ''
  const options = DATE_FORMAT_OPTIONS[col.dateFormat ?? 'short'] ?? DATE_FORMAT_OPTIONS.short
  return new Intl.DateTimeFormat(resolveDateLocale(col.dateLocale, appLocale), options).format(d)
}

/**
 * PURE. A `type: 'number'` cell: grouped by `locale` (the render context's
 * app locale; undefined = the visitor's), at most `decimals` places. A value
 * that is not a number keeps its text.
 */
export function formatNumberCell(raw: unknown, decimals: number, locale: string | undefined): string {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
  if (!Number.isFinite(n)) return displayValue(raw)
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: decimals }).format(n).replace(/-/g, '−')
  } catch {
    return String(n)
  }
}

/**
 * PURE. A `type: 'currency'` cell: the amount in its currency, in `locale`
 * (the app's; undefined = the visitor's). `decimals` overrides the
 * currency's own (TRY 2, JPY 0). No valid code or no number: the number
 * cell, so a cell never reads as empty when the data is unexpected.
 */
export function formatCurrencyCell(raw: unknown, currency: string | undefined, decimals: number | undefined, locale: string | undefined): string {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
  if (!Number.isFinite(n) || !currency || !/^[A-Za-z]{3}$/.test(currency)) return formatNumberCell(raw, decimals ?? 2, locale)
  try {
    const digits = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currency.toUpperCase(), ...digits }).format(n).replace(/-/g, '−')
  } catch {
    return formatNumberCell(raw, decimals ?? 2, locale)
  }
}

/** Semantic badge tones → theme tokens (see `badgeColorMap`). */
const BADGE_TONES: Record<string, string> = {
  danger: 'var(--pw-color-error)',
  error: 'var(--pw-color-error)',
  warning: 'var(--pw-color-warning)',
  success: 'var(--pw-color-success)',
  info: 'var(--pw-color-info)',
  primary: 'var(--pw-color-primary)',
  secondary: 'var(--pw-color-secondary)',
  accent: 'var(--pw-color-accent)',
  muted: 'var(--pw-color-text-muted)',
}

/**
 * The badge variants with no fill. A map that names `default` (the badge
 * block's own word) drew `background-color: default` — no colour at all — so
 * a "Delivered" status read as bare bold text beside filled pills. It draws
 * as the badge block draws it: empty, a control edge, muted ink.
 */
const EMPTY_TONES = new Set(['default', 'neutral'])

export const TableBlock: BlockComponent = ({ props, block, context }) => {
  // The table's own words are the app's (ui.table.*).
  const filterWord = useAppMessage('ui.table.filter', '')
  const selectAllWord = useAppMessage('ui.table.selectAll', '')
  const selectWord = useAppMessage('ui.table.select', '')
  const newTabWord = useAppMessage('ui.table.newTab', '')
  const selectRowTemplate = useAppMessage('ui.table.selectRow', '', { n: '{n}' }) // filled per row below
  // No invented "Column 1/2": a table without columns shows none.
  const p = props as unknown as TableProps
  const defaultColumns: TableColumnData[] = []
  const rawData = listOf<Record<string, unknown>>(p.data)
  // `columnsFrom: 'data'` — derive the columns from the first row's keys. For
  // sources whose shape is only known at runtime (a workbook range whose header
  // row IS the schema) a fixed `columns` list cannot be written in advance.
  // Private keys (`__rowIndex`) are skipped; `columns` still wins when given.
  const derivedColumns = React.useMemo<TableColumnData[] | null>(() => {
    if (p.columnsFrom !== 'data') return null
    const first = rawData[0]
    if (!first) return []
    // A column whose every filled value is a number is a number column:
    // grouped by the app locale and right-aligned, like a written one.
    const isNumberColumn = (key: string): boolean => {
      let seen = false
      for (const row of rawData) {
        const v = row?.[key]
        if (v === null || v === undefined || v === '') continue
        if (typeof v !== 'number' || !Number.isFinite(v)) return false
        seen = true
      }
      return seen
    }
    return Object.keys(first)
      .filter((k) => !k.startsWith('__') && k !== 'id')
      .map((key) =>
        isNumberColumn(key)
          ? { key, header: key, align: 'right' as const, type: 'number' as const }
          : { key, header: key, align: 'start' as const }
      )
  }, [p.columnsFrom, rawData])
  const columns =
    listOf(p.columns).length > 0
      ? listOf<TableColumnData>(p.columns)
      : derivedColumns ?? defaultColumns
  // The data layer sorts and filters (5.0): the table only asks, through state.
  const sortStateKey = typeof p.sortStateKey === 'string' && p.sortStateKey ? p.sortStateKey : undefined
  const filterStateKey = typeof p.filterStateKey === 'string' && p.filterStateKey ? p.filterStateKey : undefined
  const sortable = Boolean(p.sortable && sortStateKey)
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = React.useState(false)
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const check = (): void => setScrolls(el.scrollWidth > el.clientWidth + 1)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [])
  const filterable = Boolean(p.filterable && filterStateKey)
  // What the controls show; the request itself goes to the page's state.
  // THE ORDER THE PAGE HOLDS (`sort`, bound to `{{state.<sortStateKey>}}`):
  // the arrow is drawn for an order kept in the address or the session after
  // a reload, and follows when the page changes it.
  const sortOf = (v: unknown): { key: string; dir: 'asc' | 'desc' } | null =>
    v !== null && typeof v === 'object' && typeof (v as { key?: unknown }).key === 'string' && ((v as { dir?: unknown }).dir === 'asc' || (v as { dir?: unknown }).dir === 'desc')
      ? { key: (v as { key: string }).key, dir: (v as { dir: 'asc' | 'desc' }).dir }
      : null
  const boundSort = sortOf(p.sort)
  const [sort, setSort] = React.useState<{ key: string; dir: 'asc' | 'desc' } | null>(boundSort)
  const boundSortKey = boundSort ? `${boundSort.key}:${boundSort.dir}` : p.sort === null ? 'none' : undefined
  const lastBoundSort = React.useRef(boundSortKey)
  if (lastBoundSort.current !== boundSortKey) {
    lastBoundSort.current = boundSortKey
    if (boundSortKey !== undefined) setSort(boundSort)
  }
  const [filter, setFilter] = React.useState('')

  // The rows as the page gives them: sorting and filtering are the data
  // layer's (the page binds `data` to a sorted, searched list).
  const data = rawData

  // THE PAGER (admin lists): the table writes the row offset to a state key
  // a source reads, as control.pagination does. A new sort, search or filter
  // goes back to the first page, in the same press.
  const pageStateKey = typeof p.pageStateKey === 'string' && p.pageStateKey ? p.pageStateKey : undefined
  const pageSize = typeof p.pageSize === 'number' && Number.isFinite(p.pageSize) && p.pageSize >= 1 ? Math.floor(p.pageSize) : undefined
  const paged = Boolean(pageStateKey && pageSize)
  const totalRaw = typeof p.totalRows === 'string' && (p.totalRows as string).trim() !== '' ? Number(p.totalRows) : p.totalRows
  const totalRows = typeof totalRaw === 'number' && Number.isFinite(totalRaw) && totalRaw >= 0 ? Math.floor(totalRaw) : undefined
  const [offset, setOffset] = React.useState(0)
  /** The action list of a change that also puts the pager back to the first page. */
  const withPageReset = (action: { type: string; key: string; value: unknown }): unknown => {
    if (!paged || !pageStateKey) return action
    setOffset(0)
    return [action, { type: 'setState', key: pageStateKey, value: 0 }]
  }
  const goToOffset = (next: number): void => {
    if (!paged || !pageStateKey) return
    setOffset(next)
    emit({ type: 'table:page', surfaceId, blockId: block.id, payload: { offset: next, action: { type: 'setState', key: pageStateKey, value: next } } } as never)
  }

  // CHOICE FILTERS (a status): each writes its value to its own state key.
  const filters = listOf<TableFilter>(p.filters).filter(
    (f) => f !== null && typeof f === 'object' && typeof f.stateKey === 'string' && f.stateKey !== ''
  )
  const [filterValues, setFilterValues] = React.useState<Record<string, string>>({})
  const changeChoice = (f: TableFilter, value: string): void => {
    setFilterValues((prev) => ({ ...prev, [f.stateKey]: value }))
    emit({ type: SURFACE_EVENTS.INPUT_CHANGE, surfaceId, blockId: block.id, payload: { value, inputId: `${block.id}-filter-${f.stateKey}`, action: withPageReset({ type: 'setState', key: f.stateKey, value }) } } as never)
  }

  const cycleSort = (key: string): void => {
    if (!sortable || !sortStateKey) return
    const next: { key: string; dir: 'asc' | 'desc' } | null =
      sort?.key !== key ? { key, dir: 'asc' } : sort.dir === 'asc' ? { key, dir: 'desc' } : null
    setSort(next)
    emit({ type: 'table:sort', surfaceId, blockId: block.id, payload: { sort: next, action: withPageReset({ type: 'setState', key: sortStateKey, value: next }) } } as never)
  }
  const changeFilter = (text: string): void => {
    setFilter(text)
    if (!filterStateKey) return
    emit({ type: SURFACE_EVENTS.INPUT_CHANGE, surfaceId, blockId: block.id, payload: { value: text, inputId: `${block.id}-filter`, action: withPageReset({ type: 'setState', key: filterStateKey, value: text }) } } as never)
  }

  // ROW ACTIONS: a press emits `table:row-action` with the action filled from
  // the row; one with `confirm` asks in the row first (focus on the way back).
  const rowActions = listOf<TableRowAction>(p.rowActions).filter(
    (a) => a !== null && typeof a === 'object' && typeof a.id === 'string' && a.id !== '' && typeof a.label === 'string' && a.label.trim() !== ''
  )
  const words = useAppMessages()
  const actionsHeader = typeof p.actionsHeader === 'string' && p.actionsHeader.trim() ? p.actionsHeader.trim() : messageOf(words, 'ui.table.actions', '')
  const cancelLabel = typeof p.cancelLabel === 'string' && p.cancelLabel.trim() ? p.cancelLabel.trim() : messageOf(words, 'ui.table.cancel', '')
  // THE QUESTION IS ABOUT ONE RECORD, never a position: the row's identity
  // key and its content when asked. A sort, a refetch or an edit that moves or
  // changes the row ends the question (see the reconcile effect below), and
  // the answer runs on the row as it was asked about.
  const [confirming, setConfirming] = React.useState<{ key: string; content: string; action: string } | null>(null)
  const cancelRef = React.useRef<HTMLButtonElement | null>(null)
  const focusBackRef = React.useRef<string | null>(null)
  const actionButtonId = (rowIndex: number, actionId: string): string => `${block.id}-row${rowIndex}-${actionId}`
  React.useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus()
      return
    }
    // Back to the button that asked (it is drawn again in place of the question).
    const id = focusBackRef.current
    focusBackRef.current = null
    if (id) document.getElementById(id)?.focus()
  }, [confirming])
  const runRowAction = (a: TableRowAction, row: Record<string, unknown>, rowIndex: number): void => {
    const filled = a.action !== undefined && a.action !== null ? fillRowTemplate(a.action, row) : undefined
    if (filled === ROW_TEMPLATE_REFUSED) {
      // Fails closed: the whole action (its list too) is dropped.
      console.warn(`[table] row action "${a.id}" was not run: the row's data cannot fill its address safely`)
      return
    }
    emit({
      type: 'table:row-action',
      surfaceId,
      blockId: block.id,
      payload: {
        actionId: a.id,
        row,
        rowIndex,
        ...(filled !== undefined ? { action: filled } : {}),
      },
    } as never)
  }
  const endConfirm = (): void => {
    if (confirming) {
      const at = rowKeysRef.current.indexOf(confirming.key)
      if (at >= 0) focusBackRef.current = actionButtonId(at, confirming.action)
    }
    setConfirming(null)
  }

  const bordered = p.bordered
  const compact = p.compact
  const striped = p.striped
  const hoverable = p.hoverable
  const selectable = p.selectable
  const headerColor = typeof p.headerColor === 'string' ? p.headerColor : undefined
  const headerTextColor =
    typeof p.headerTextColor === 'string' ? p.headerTextColor : undefined
  const rowAccentKey = typeof p.rowAccentKey === 'string' ? p.rowAccentKey : undefined

  // Render unification: real side-effects (selection mutation, link
  // navigation) are suppressed in `inert` (editor/preview) renders. Defaults
  // to live.
  const inert = context?.interactionMode === 'inert'

  const [hoveredRow, setHoveredRow] = React.useState<number | null>(null)
  // THE SELECTION IS BY ROW IDENTITY, never by position: the chosen rows'
  // `selectionField` (default `id`; a row without it is known by its whole
  // value). By position, a sort, a filter, a new page or a refetch left the
  // ticks and the state key on other records than the ones chosen, and a bulk
  // delete could hit rows nobody ticked. The selection holds only rows the
  // table shows: a row that leaves `data` leaves the selection too.
  //
  // THE SELECTION LEAVES THE TABLE (selectionStateKey): every change writes
  // the chosen rows' `selectionField` values, in row order, to page state, so
  // a page can act on them (a bulk delete, an export). Bind `selected` to the
  // same key and the table follows it: a page that empties the key after the
  // bulk action clears the ticks.
  const selectionStateKey = typeof p.selectionStateKey === 'string' && p.selectionStateKey ? p.selectionStateKey : undefined
  const selectionField = typeof p.selectionField === 'string' && p.selectionField ? p.selectionField : 'id'
  const idOf = (row: unknown): unknown =>
    row && typeof row === 'object' && selectionField in (row as object) ? (row as Record<string, unknown>)[selectionField] : row
  const keyOf = (id: unknown): string => {
    try {
      return typeof id === 'string' ? `s:${id}` : `j:${JSON.stringify(id)}`
    } catch {
      return `x:${String(id)}`
    }
  }
  const rowKeys = data.map((row) => keyOf(idOf(row)))
  const rowKeysKey = rowKeys.join('\u0000')
  const rowKeysRef = React.useRef(rowKeys)
  rowKeysRef.current = rowKeys
  // A question whose record left the rows, or changed, ends.
  React.useEffect(() => {
    if (!confirming) return
    const at = rowKeys.indexOf(confirming.key)
    if (at < 0 || contentOf(data[at]) !== confirming.content) setConfirming(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKeysKey, data])
  // The page's value (`selected`, bound to the state key), as keys.
  const bound = Array.isArray(p.selected) ? (p.selected as readonly unknown[]) : p.selected === null || (p.selected as unknown) === '' ? [] : undefined
  // Starts as the page's value, cut to the rows shown: the ticks and the key agree from the first draw.
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set(bound ? bound.map(keyOf).filter((k) => rowKeys.includes(k)) : []))
  const write = (keys: ReadonlySet<string>): void => {
    if (!selectionStateKey) return
    const value = data.filter((_, i) => keys.has(rowKeys[i]!)).map(idOf)
    emit({ type: SURFACE_EVENTS.INPUT_CHANGE, surfaceId, blockId: block.id, payload: { value, inputId: `${block.id}-selection`, action: { type: 'setState', key: selectionStateKey, value } } } as never)
  }
  const choose = (next: ReadonlySet<string>): void => {
    setSelected(next)
    write(next)
  }

  // ROWS CHANGED (a sort, a filter, a page, a refetch): ids no longer shown
  // leave the selection, and the state key is written again when it changed.
  const lastRows = React.useRef(rowKeysKey)
  React.useEffect(() => {
    if (lastRows.current === rowKeysKey) return
    lastRows.current = rowKeysKey
    const shown = new Set(rowKeys)
    const kept = new Set([...selected].filter((k) => shown.has(k)))
    if (kept.size !== selected.size) choose(kept)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKeysKey])

  // THE PAGE'S VALUE (`selected`, bound to the state key): when it changes
  // from outside — emptied after a bulk action — the ticks follow it.
  const boundKey = bound ? JSON.stringify(bound.map(keyOf).sort()) : undefined
  const lastBound = React.useRef(boundKey)
  if (lastBound.current !== boundKey) {
    lastBound.current = boundKey
    if (bound) {
      const next = new Set(bound.map(keyOf).filter((k) => rowKeys.includes(k)))
      if (next.size !== selected.size || [...next].some((k) => !selected.has(k))) setSelected(next)
    }
  }

  // THE KEY NEVER NAMES A ROW THE TABLE DOES NOT SHOW: when the page's value
  // holds ids that are not among the rows (on the first draw too), the cut
  // list is written back, so a bulk action never reaches a record nobody sees
  // ticked.
  React.useEffect(() => {
    if (!selectionStateKey || !bound) return
    const shown = new Set(rowKeys)
    if (bound.some((v) => !shown.has(keyOf(v)))) write(new Set(bound.map(keyOf).filter((k) => shown.has(k))))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundKey, rowKeysKey, selectionStateKey])

  const allSelected = data.length > 0 && rowKeys.every((k) => selected.has(k))
  const someSelected = !allSelected && rowKeys.some((k) => selected.has(k))

  const toggleRow = (rowIndex: number): void => {
    if (inert) return
    const key = rowKeys[rowIndex]
    if (key === undefined) return
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    choose(next)
  }

  const toggleAll = (): void => {
    if (inert) return
    choose(allSelected ? new Set() : new Set(rowKeys))
  }


  const tableStyle: React.CSSProperties = {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 'var(--pw-font-size-sm)',
    ...(p.fixedLayout ? { tableLayout: 'fixed' as const } : {}),
  }

  const cellStyle = (align: 'start' | 'left' | 'center' | 'right' | 'end' = 'start'): React.CSSProperties => ({
    padding: compact
      ? '8px 12px'
      : '12px 16px',
    textAlign: align,
    borderBottom: bordered ? '1px solid var(--pw-color-border)' : undefined,
    borderLeft: bordered ? '1px solid var(--pw-color-border)' : undefined,
    borderRight: bordered ? '1px solid var(--pw-color-border)' : undefined,
  })

  const headerStyle = (align: 'start' | 'left' | 'center' | 'right' | 'end' = 'start'): React.CSSProperties => ({
    ...cellStyle(align),
    backgroundColor: headerColor ?? 'var(--pw-color-card)',
    color: headerTextColor ?? 'var(--pw-color-text-on-card, var(--pw-color-text))',
    fontWeight: 600,
    borderTop: bordered ? '1px solid var(--pw-color-border)' : undefined,
  })

  // The checkbox column has no associated data column, so it gets a plain
  // header/cell padding without column alignment.
  const selectCellStyle: React.CSSProperties = {
    ...cellStyle('center'),
    width: '1%',
    whiteSpace: 'nowrap',
  }
  const selectHeaderStyle: React.CSSProperties = {
    ...headerStyle('center'),
    width: '1%',
    whiteSpace: 'nowrap',
  }

  // Initials from a display name, mirroring the avatar control block.
  const getInitials = (nameStr: string): string =>
    nameStr
      .split(' ')
      .map((part) => part[0])
      .filter(Boolean)
      .join('')
      .toUpperCase()
      .slice(0, 2)

  const buttonVariantStyles: Record<string, React.CSSProperties> = {
    primary: {
      backgroundColor: 'var(--pw-color-primary)',
      color: 'var(--pw-color-text-on-primary)',
      border: 'none',
    },
    secondary: {
      backgroundColor: 'var(--pw-color-card)',
      color: 'var(--pw-color-text-on-card, var(--pw-color-text))',
      border: '1px solid var(--pw-color-border)',
    },
    outline: {
      backgroundColor: 'transparent',
      color: 'var(--pw-color-primary-ink, #18181b)',
      border: '1px solid var(--pw-color-primary)',
    },
    ghost: {
      backgroundColor: 'transparent',
      color: 'var(--pw-color-primary-ink, #18181b)',
      border: 'none',
    },
    destructive: {
      backgroundColor: 'var(--pw-color-error)',
      // Ink by its ground, as foundation's button (P2).
      color: inkOn('var(--pw-color-error)', '--pw-color-on-error'),
      border: 'none',
    },
  }

  const renderCell = (
    col: TableColumnData,
    row: Record<string, unknown>,
    rowIndex: number
  ): React.ReactNode => {
    const raw = getNestedValue(row, col.key)
    const text = displayValue(raw)
    const type = col.type ?? 'text'

    if (type === 'number') return formatNumberCell(raw, col.decimals ?? 2, context.locale)

    if (type === 'currency') {
      const code = col.currencyKey != null ? getNestedValue(row, col.currencyKey) : col.currency
      return formatCurrencyCell(raw, typeof code === 'string' ? code : undefined, col.decimals, context.locale)
    }

    if (type === 'date') {
      // An unparseable value keeps its raw text: a cell that silently empties
      // reads as "no data" when the truth is "unexpected shape".
      return formatDateCell(raw, col, context.locale) || text
    }

    if (type === 'badge') {
      const fromKey =
        col.badgeColorKey != null ? getNestedValue(row, col.badgeColorKey) : undefined
      const mapped = col.badgeColorMap ? col.badgeColorMap[String(raw ?? '')] : undefined
      // A boolean/code column prints a word, not `true` or `ACT_2`. The lookup
      // is on the RAW value so `false` and `0` map as readily as `high`.
      const label = col.badgeLabelMap ? col.badgeLabelMap[String(raw ?? '')] : undefined
      const empty = mapped !== undefined && EMPTY_TONES.has(mapped)
      const pillColor =
        (mapped !== undefined && !empty ? (BADGE_TONES[mapped] ?? mapped) : undefined) ??
        (typeof fromKey === 'string' ? fromKey : undefined) ??
        col.badgeColor ??
        'var(--pw-color-text-muted)'
      return (
        <span
          style={{
            display: 'inline-block',
            padding: '2px 10px',
            // The theme's corner, not a fixed pill: a square theme
            // got round status pills in every table.
            borderRadius: 'var(--pw-border-radius, 999px)',
            fontSize: 'var(--pw-font-size-xs)',
            fontWeight: 600,
            lineHeight: 1.6,
            backgroundColor: empty ? 'transparent' : pillColor,
            ...(empty ? { boxShadow: `inset 0 0 0 1px ${CONTROL_BORDER}` } : {}),
            // Ink by the pill's own fill (P4a): text-on-primary is the BRAND's
            // ink, white on a warning yellow.
            color: empty ? 'var(--pw-color-text-muted)' : inkOn(pillColor),
            whiteSpace: 'nowrap',
          }}
        >
          {label ?? text}
        </span>
      )
    }

    if (type === 'link') {
      const hrefRaw =
        col.hrefTemplate != null
          ? col.hrefTemplate.replace(/\{([\w.]+)\}/g, (_m, field: string) => {
              const v = getNestedValue(row, field)
              return v == null ? '' : encodeURIComponent(String(v))
            })
          : col.hrefKey != null
            ? getNestedValue(row, col.hrefKey)
            : raw
      // A numeric id is a valid href value too — it used to fall back to '#'.
      const hrefStr = typeof hrefRaw === 'string' ? hrefRaw : typeof hrefRaw === 'number' ? String(hrefRaw) : '#'
      // A link the block builds itself is written for the router
      // (`context.appHref`): `/product?id=7` is `#/product?id=7` on a
      // hash-routed host, so it works opened in a new tab or copied. Absolute
      // URLs, fragments and media links come back as given.
      const safe = safeHref(hrefStr)
      const href = safe !== undefined ? (context?.appHref ? context.appHref(safe) : safe) : '#'
      const newTab = col.newTab === true
      const linkLabel = typeof col.linkLabel === 'string' ? col.linkLabel.trim() : ''
      return (
        <a
          href={href}
          data-pw-hit=""
          data-pw-table-link=""
          {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          {...(linkLabel && text && text !== linkLabel ? { 'aria-label': `${linkLabel}: ${text}${newTab && newTabWord ? ` (${newTabWord})` : ''}` } : {})}
          style={{
            color: 'var(--pw-color-primary-ink, #18181b)',
            textDecoration: 'underline',
            textUnderlineOffset: '3px',
            // Its own box is a 24px target (the text alone was 17–20px);
            // 44px on a phone (TABLE_TOUCH_CSS).
            display: 'inline-flex',
            alignItems: 'center',
            minHeight: '24px',
            ...(newTab ? { gap: 4 } : {}),
          }}
          // In inert (editor/preview) renders, suppress real navigation so the
          // surface never leaves the page.
          onClick={inert ? (e) => e.preventDefault() : undefined}
        >
          {linkLabel || text}
          {newTab && (
            <>
              <svg
                width={14}
                height={14}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{ flex: '0 0 auto' }}
                dangerouslySetInnerHTML={{ __html: (ICON_PATHS['external-link'] ?? []).join('') }}
              />
              {newTabWord ? (
                <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
                  {` (${newTabWord})`}
                </span>
              ) : null}
            </>
          )}
        </a>
      )
    }

    if (type === 'avatar') {
      const imgRaw = col.avatarKey != null ? getNestedValue(row, col.avatarKey) : undefined
      const imgSrc = typeof imgRaw === 'string' && imgRaw.length > 0 ? imgRaw : undefined
      const nameRaw = col.nameKey != null ? getNestedValue(row, col.nameKey) : raw
      const name = typeof nameRaw === 'string' && nameRaw.length > 0 ? nameRaw : text
      const showName = col.showName !== false
      const size = 28
      // The name beside it already says who: the picture is then decorative
      // (an alt repeating the name was read twice). Alone, it is named by the name.
      const decorative = showName && Boolean(name)
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          <span
            aria-hidden={decorative || !name ? 'true' : undefined}
            role={!decorative && name && !imgSrc ? 'img' : undefined}
            aria-label={!decorative && name && !imgSrc ? name : undefined}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: '0 0 auto',
              width: size,
              height: size,
              borderRadius: '50%',
              overflow: 'hidden',
              backgroundColor: 'var(--pw-color-primary)',
              color: 'var(--pw-color-text-on-primary)',
              fontSize: 'var(--pw-font-size-xs)',
              fontWeight: 600,
            }}
          >
            {imgSrc ? (
              <img
                src={imgSrc}
                alt={decorative ? '' : name}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              getInitials(name)
            )}
          </span>
          {showName && name ? <span>{name}</span> : null}
        </span>
      )
    }

    // A picture drawn as itself (a weather icon, a product thumbnail): no
    // circle, no brand fill, the whole picture inside its box.
    if (type === 'image') {
      const src = typeof raw === 'string' && raw.trim() ? safeHref(raw.trim()) : undefined
      if (!src) return null
      const altRaw = col.altKey != null ? getNestedValue(row, col.altKey) : col.alt
      const alt = typeof altRaw === 'string' ? altRaw : ''
      const box = typeof col.imageSize === 'number' && col.imageSize > 0 ? col.imageSize : 32
      return (
        <img
          src={src}
          alt={alt}
          width={box}
          height={box}
          loading="lazy"
          style={{ display: 'block', width: box, height: box, objectFit: 'contain', flex: '0 0 auto' }}
        />
      )
    }

    if (type === 'button') {
      const label = col.buttonLabel ?? text
      if (!label) return null
      const variant = col.buttonVariant ?? 'secondary'
      const handleClick = (e: React.MouseEvent): void => {
        // Inert-safe: no real navigation here; emit a notification so the host
        // gets feedback (same posture as the link cell / control.button block).
        e.stopPropagation()
        context?.onEvent?.({
          // Colon form: the 5.0 renderer drops a block event without a colon.
          type: SURFACE_EVENTS.BLOCK_CLICK,
          blockId: block.id,
          payload: { column: col.key, rowIndex },
          originalEvent: e.nativeEvent,
        })
      }
      return (
        <button data-pw-press=""
          type="button"
          data-pw-hit=""
          onClick={handleClick}
          style={{
            ...(buttonVariantStyles[variant] ?? buttonVariantStyles.secondary),
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '4px 12px',
            borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))',
            fontSize: 'var(--pw-font-size-xs)',
            fontWeight: 600,
            lineHeight: 1.6,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </button>
      )
    }

    if (type === 'icon') {
      const iconName = col.icon ?? (text.length > 0 ? text : 'circle')
      const paths =
        iconOf(iconName, context.icons) ?? ICON_PATHS.circle ?? ['<circle cx="12" cy="12" r="10"/>']
      const size = 18
      return (
        <span
          aria-label={iconName}
          role="img"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
            color: col.iconColor,
          }}
        >
          <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: paths.join('') }}
          />
        </span>
      )
    }

    return text
  }

  const loading = p.loadingWhen === true
  const failed = Boolean(p.errorWhen) && !loading && data.length === 0
  const emptyText = typeof p.emptyText === 'string' ? p.emptyText.trim() : ''
  const errorText = typeof p.errorText === 'string' ? p.errorText.trim() : ''
  const loadingText = typeof p.loadingText === 'string' ? p.loadingText.trim() : ''
  const phoneRows = p.phoneLayout === 'rows'
  const tableLabel = typeof p.label === 'string' ? p.label.trim() : ''
  // The scroll region's name: the table's label, else its column headers.
  const regionName = tableLabel || columns.map((c) => textOf(c.header)).filter(Boolean).join(', ')
  const filterPlaceholder =
    typeof p.filterPlaceholder === 'string' && p.filterPlaceholder ? p.filterPlaceholder : filterWord
  const skeletonRows =
    typeof p.loadingRows === 'number' && Number.isFinite(p.loadingRows) ? Math.min(50, Math.max(1, Math.round(p.loadingRows))) : 3
  const hasActions = rowActions.length > 0
  const bodyColSpan = columns.length + (selectable ? 1 : 0) + (hasActions ? 1 : 0) || 1

  // The pager: drawn only when there is another page to go to.
  const hasNext = paged && pageSize ? (totalRows !== undefined ? offset + pageSize < totalRows : data.length >= pageSize) : false
  const showPager = paged && (offset > 0 || hasNext)
  const rangeFrom = data.length > 0 ? offset + 1 : 0
  const rangeTo = offset + data.length
  const rangeText =
    totalRows !== undefined
      ? messageOf(words, 'ui.table.range', '', { from: String(rangeFrom), to: String(rangeTo), total: String(totalRows) }) || `${rangeFrom}–${rangeTo}`
      : `${rangeFrom}–${rangeTo}`
  const pagerLabel = messageOf(words, 'ui.pagination.label', '')
  const previousWord = messageOf(words, 'ui.pagination.previous', '')
  const nextWord = messageOf(words, 'ui.pagination.next', '')

  const toolbarControlStyle: React.CSSProperties = {
    boxSizing: 'border-box',
    minHeight: '24px',
    padding: '7px 12px',
    fontSize: 'var(--pw-font-size-sm)',
    fontFamily: 'inherit',
    color: 'var(--pw-color-text-on-card, var(--pw-color-text))',
    backgroundColor: 'var(--pw-color-card)',
    border: '1px solid var(--pw-color-border)',
    borderRadius: 'var(--pw-border-radius-sm, 6px)',
  }
  const smallButtonStyle = (variant: string): React.CSSProperties => ({
    ...(buttonVariantStyles[variant] ?? buttonVariantStyles.secondary),
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: '24px',
    padding: '4px 12px',
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))',
    fontSize: 'var(--pw-font-size-xs)',
    fontFamily: 'inherit',
    fontWeight: 600,
    lineHeight: 1.6,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  })

  const renderActionsCell = (row: Record<string, unknown>, rowIndex: number): React.ReactNode => {
    const asking =
      confirming && confirming.key === rowKeys[rowIndex] && confirming.content === contentOf(row) ? rowActions.find((a) => a.id === confirming.action) : undefined
    if (asking) {
      const question = fillRowText(asking.confirm ?? '', row)
      const yes = typeof asking.confirmLabel === 'string' && asking.confirmLabel.trim() ? asking.confirmLabel.trim() : asking.label
      return (
        <span
          role="group"
          aria-label={question || undefined}
          data-pw-table-confirm=""
          style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              endConfirm()
            }
          }}
        >
          <span role="alert">{question}</span>
          <button
            type="button"
            data-pw-press=""
            data-pw-hit=""
            data-pw-table-control=""
            style={smallButtonStyle(asking.variant ?? 'secondary')}
            onClick={() => {
              // Only the record the question was about, unchanged.
              if (confirming && confirming.key === rowKeys[rowIndex] && confirming.content === contentOf(row)) runRowAction(asking, row, rowIndex)
              endConfirm()
            }}
          >
            {yes}
          </button>
          <button ref={cancelRef} type="button" data-pw-press="" data-pw-hit="" data-pw-table-control="" style={smallButtonStyle('ghost')} onClick={endConfirm}>
            {cancelLabel}
          </button>
        </span>
      )
    }
    // Each button is named with its row ("Edit: Ada"), so a screen reader's
    // list of buttons is not "Edit, Edit, Edit".
    const rowName = columns.length > 0 ? displayValue(getNestedValue(row, columns[0]!.key)) : ''
    return (
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8 }}>
        {rowActions.map((a) => {
          const paths = a.icon ? iconOf(a.icon, context.icons) : undefined
          return (
            <button
              key={a.id}
              id={actionButtonId(rowIndex, a.id)}
              type="button"
              data-pw-press=""
              data-pw-hit=""
              data-pw-row-action={a.id}
              data-pw-table-control=""
              aria-label={rowName ? `${a.label}: ${rowName}` : undefined}
              style={smallButtonStyle(a.variant ?? 'secondary')}
              onClick={(e) => {
                e.stopPropagation()
                if (typeof a.confirm === 'string' && a.confirm.trim() !== '') setConfirming({ key: rowKeys[rowIndex] ?? '', content: contentOf(row), action: a.id })
                else runRowAction(a, row, rowIndex)
              }}
            >
              {paths ? (
                <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: paths.join('') }} />
              ) : null}
              {a.label}
            </button>
          )
        })}
      </span>
    )
  }

  return (
    <div
      id={block.id}
      data-block-id={block.id}
      style={{
        width: '100%',
        // minWidth:0 lets the box shrink below the table's min-content width when
        // it's a flex/grid child (default min-width:auto would otherwise refuse to
        // shrink → the wide table pushes the parent past the viewport). (gym finding)
        minWidth: 0,
        maxWidth: '100%',
        border: bordered ? '1px solid var(--pw-color-border)' : undefined,
        ...block.style,
      }}
      data-block-type="table"
    >
      {(filterable || filters.length > 0) && (
        <div
          style={{
            padding: '10px 12px',
            borderBottom: bordered ? '1px solid var(--pw-color-border)' : undefined,
            ...(filters.length > 0 ? { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } : {}),
          }}
        >
          {filterable && (
          <input
            type="search"
            value={filter}
            onChange={(e) => changeFilter(e.target.value)}
            placeholder={filterPlaceholder}
            aria-label={filterPlaceholder}
            data-pw-table-filter=""
            style={{
              boxSizing: 'border-box',
              minHeight: '24px',
              width: '100%',
              maxWidth: 320,
              padding: '7px 12px',
              fontSize: 'var(--pw-font-size-sm)',
              fontFamily: 'inherit',
              color: 'var(--pw-color-text-on-card, var(--pw-color-text))',
              backgroundColor: 'var(--pw-color-card)',
              border: '1px solid var(--pw-color-border)',
              borderRadius: 'var(--pw-border-radius-sm, 6px)',
            }}
          />
          )}
          {filters.map((f) => {
            const label = typeof f.label === 'string' ? f.label : ''
            const all = typeof f.allLabel === 'string' && f.allLabel.trim() ? f.allLabel : label
            return (
              <select
                key={f.stateKey}
                aria-label={label || undefined}
                data-pw-table-filter=""
                value={filterValues[f.stateKey] ?? ''}
                onChange={(e) => changeChoice(f, e.target.value)}
                style={{ ...toolbarControlStyle, maxWidth: 240 }}
              >
                <option value="">{all}</option>
                {listOf<TableFilter['options'][number]>(f.options).map((o) => {
                  const value = typeof o === 'string' ? o : o && typeof o === 'object' ? String(o.value ?? '') : String(o)
                  const text = typeof o === 'object' && o !== null && typeof o.label === 'string' ? o.label : value
                  return value === '' ? null : (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  )
                })}
              </select>
            )
          })}
        </div>
      )}
      {/* The scroll box is its own element: block.style used to land on
          the scroller itself, so a flex parent could widen it and the
          surface's overflow clip cut the right-hand columns on a phone. */}
      {/* Phone: below 480px of its own width the table becomes a stack of
          label/value cards (one per row) — columns were clipped at 390px.
          The box is a size container so the rule follows the table's real
          width (a narrow aside stacks too), not the viewport. Inline cell
          styles are overridden with !important on purpose. */}
      <style>{PRESS_CSS + TABLE_STACK_CSS + HIT_AREA_CSS + TABLE_TOUCH_CSS + (hasActions || paged ? TABLE_CONTROL_TOUCH_CSS : '')}</style>
      {/* position: relative — the visually hidden caption and link helpers are
          absolutely positioned; without a positioned box here they were placed
          against the page, outside the scroller, and widened it sideways. */}
      <div
        ref={scrollRef}
        // A box that scrolls sideways (phoneLayout "rows" on a phone, a wide
        // table anywhere) is a keyboard stop with a name, so a keyboard can
        // scroll it (axe scrollable-region-focusable); one that fits is not.
        {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': regionName || undefined } : {})}
        data-pw-table-scroll=""
        style={{ position: 'relative', overflowX: 'auto', width: '100%', minWidth: 0, maxWidth: '100%', containerType: 'inline-size' }}
      >
      <table
        style={tableStyle}
        aria-label={tableLabel || undefined}
        {...(phoneRows ? { 'data-pw-table-rows': '' } : { 'data-pw-table': '' })}
        aria-busy={loading && data.length === 0 ? true : undefined}
      >
        {loading && data.length === 0 && loadingText ? (
          <caption style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
            {loadingText}
          </caption>
        ) : null}
        <thead>
          <tr>
            {selectable && (
              <th style={selectHeaderStyle}>
                <input
                  type="checkbox"
                  aria-label={selectAllWord}
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someSelected
                  }}
                  disabled={inert}
                  onChange={toggleAll}
                />
              </th>
            )}
            {columns.map((col: TableColumnData) => (
              <th
                key={col.key}
                scope="col"
                style={{ ...headerStyle(col.align), ...(col.width !== undefined ? { width: typeof col.width === 'number' ? `${col.width}px` : col.width } : {}) }}
                aria-sort={
                  sortable
                    ? sort?.key === col.key
                      ? sort.dir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                    : undefined
                }
              >
                {sortable ? (
                  // A real button: a clickable <th> had no keyboard
                  // access and no role; the arrow is decoration only.
                  <button data-pw-press=""
                    type="button"
                    data-pw-hit=""
                    data-pw-table-sort=""
                    onClick={() => cycleSort(col.key)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      // 24px tall (WCAG 2.5.8; the header text alone was 20px),
                      // the extra taken from the cell's padding, not added to the row.
                      minHeight: '24px',
                      margin: '-2px 0',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      font: 'inherit',
                      color: 'inherit',
                      textAlign: 'inherit',
                    }}
                  >
                    {textOf(col.header)}
                    <span aria-hidden="true" style={{ marginLeft: 6, opacity: sort?.key === col.key ? 1 : 0.3, fontSize: 'var(--pw-font-size-xs)' }}>
                      {sort?.key === col.key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
                    </span>
                  </button>
                ) : (
                  textOf(col.header)
                )}
              </th>
            ))}
            {hasActions && (
              <th scope="col" style={{ ...headerStyle('right'), width: '1%', whiteSpace: 'nowrap' }}>
                {actionsHeader}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {/* Fetch FAILED (errorWhen = "{{__errors.<sourceId>}}" message string):
              an error row instead of a false empty body. The message is shown
              and announced — a tooltip reached nobody. */}
          {failed ? (
            <tr data-source-error>
              <td colSpan={bodyColSpan} style={cellStyle('start')}>
                <div
                  role="alert"
                  style={{
                    minHeight: 24,
                    padding: '6px 10px',
                    borderRadius: 'var(--pw-border-radius-sm, 6px)',
                    border: '1px solid var(--pw-color-error, #dc2626)',
                    // On the error tint the theme's error ink alone measured
                    // 4.27:1 (#d92d20 on #fceeed): the words are the error
                    // hue mixed toward the text ink, as the alert block draws them.
                    color: 'color-mix(in srgb, var(--pw-color-error-ink, var(--pw-color-error, #dc2626)) 55%, var(--pw-color-text-on-card, var(--pw-color-text)))',
                    background: 'color-mix(in srgb, var(--pw-color-error, #dc2626) 8%, transparent)',
                  }}
                >
                  {errorText || (typeof p.errorWhen === 'string' ? p.errorWhen : null)}
                </div>
              </td>
            </tr>
          ) : null}
          {!failed && !loading && data.length === 0 && emptyText ? (
            <tr data-empty>
              <td
                colSpan={bodyColSpan}
                style={{ ...cellStyle('center'), color: 'var(--pw-color-text-muted, #71717a)' }}
              >
                {emptyText}
              </td>
            </tr>
          ) : null}
          {/* Loading skeleton (loadingStrategy:"immediate" renderer mode):
              receipt binds `"loadingWhen": "{{__loading.<sourceId>}}"` — while
              the source is in flight and no rows have landed, shimmer bars
              render instead of an empty body. Unbound → identical to before. */}
          {loading && data.length === 0
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`skeleton-${i}`} aria-busy="true">
                  {selectable && <td style={selectCellStyle} />}
                  {/* Columns taken from the data (columnsFrom) are not known before
                      the rows arrive: the frame is then one full-width bar per row,
                      so the table still holds its rows' height while it loads. */}
                  {(columns.length > 0 ? columns : [{ key: '__loading', header: '', align: undefined } as unknown as (typeof columns)[number]]).map((col, colIndex) => (
                    // data-label: on a phone a skeleton row is a card of the
                    // same shape as a loaded one.
                    <td key={col.key} style={cellStyle(col.align)} data-label={textOf(col.header)}>
                      {i === 0 && colIndex === 0 && (
                        <style>
                          {'@keyframes pw-skeleton-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}'}
                        </style>
                      )}
                      {/* A line of text tall (the no-break space), so a skeleton row
                          is as tall as a loaded one; the bar sits in it. */}
                      {/* A cell that draws a box (a picture, an avatar, a
                          button) loads as a box of that size, so the loaded
                          row is no taller than its frame. */}
                      <div
                        aria-hidden="true"
                        data-pw-table-skeleton={skeletonShape(col).kind}
                        style={{
                          display: 'inline-block',
                          verticalAlign: 'middle',
                          width: skeletonShape(col).width ?? `${55 + ((i * 17) % 30)}%`,
                          height: skeletonShape(col).height,
                          borderRadius: skeletonShape(col).kind === 'avatar' ? '50%' : 'var(--pw-border-radius)',
                          backgroundColor: 'color-mix(in srgb, var(--pw-color-text) 7%, transparent)',
                          backgroundImage:
                            'linear-gradient(90deg, transparent, color-mix(in srgb, var(--pw-color-text) 14%, transparent), transparent)',
                          backgroundSize: '200% 100%',
                          animation: 'pw-skeleton-shimmer 1.5s infinite',
                        }}
                      />
                    </td>
                  ))}
                  {hasActions && <td style={cellStyle('right')} data-label={actionsHeader} />}
                </tr>
              ))
            : null}
          {data.map((row: Record<string, unknown>, rowIndex: number) => {
            const accentRaw = rowAccentKey ? getNestedValue(row, rowAccentKey) : undefined
            const accent = typeof accentRaw === 'string' ? accentRaw : undefined
            const isSelected = selected.has(rowKeys[rowIndex] ?? '')
            return (
              <tr
                key={rowIndex}
                style={{
                  // Tints mixed from the text/primary tokens: the card
                  // colour itself was invisible inside a card.
                  backgroundColor:
                    selectable && isSelected
                      ? 'color-mix(in srgb, var(--pw-color-primary) 10%, transparent)'
                      : hoverable && hoveredRow === rowIndex
                        ? 'color-mix(in srgb, var(--pw-color-text) 5%, transparent)'
                        : striped && rowIndex % 2 === 1
                          ? 'color-mix(in srgb, var(--pw-color-text) 3%, transparent)'
                          : undefined,
                  // Per-row left-edge accent / status stripe.
                  boxShadow: accent ? `inset 4px 0 0 0 ${accent}` : undefined,
                  cursor: hoverable ? 'pointer' : undefined,
                  transition: hoverable ? 'background-color 0.1s' : undefined,
                }}
                onMouseEnter={hoverable ? () => setHoveredRow(rowIndex) : undefined}
                onMouseLeave={hoverable ? () => setHoveredRow(null) : undefined}
              >
                {selectable && (
                  <td style={selectCellStyle} data-label={selectWord}>
                    <input
                      type="checkbox"
                      aria-label={selectRowTemplate.replace('{n}', String(rowIndex + 1))}
                      checked={isSelected}
                      disabled={inert}
                      onChange={() => toggleRow(rowIndex)}
                      // Don't trigger row hover styling churn on the checkbox.
                      onClick={(e) => e.stopPropagation()}
                    />
                  </td>
                )}
                {columns.map((col: TableColumnData) => (
                  <td key={col.key} style={cellStyle(col.align)} data-label={textOf(col.header)}>
                    {renderCell(col, row, rowIndex)}
                  </td>
                ))}
                {hasActions && (
                  <td style={{ ...cellStyle('right'), whiteSpace: 'nowrap' }} data-label={actionsHeader} data-pw-table-actions="">
                    {renderActionsCell(row, rowIndex)}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
      {showPager && pageSize ? (
        <nav
          aria-label={pagerLabel || undefined}
          data-pw-table-pager=""
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '8px 12px',
            borderTop: bordered ? '1px solid var(--pw-color-border)' : undefined,
            fontSize: 'var(--pw-font-size-sm)',
          }}
        >
          <span aria-live="polite" style={{ color: 'var(--pw-color-text-muted, #71717a)' }}>
            {rangeText}
          </span>
          <button
            type="button"
            data-pw-press=""
            data-pw-hit=""
            data-pw-table-control=""
            aria-label={previousWord || undefined}
            disabled={offset === 0}
            onClick={() => goToOffset(Math.max(0, offset - pageSize))}
            style={{ ...smallButtonStyle('secondary'), opacity: offset === 0 ? 0.5 : undefined, cursor: offset === 0 ? 'default' : 'pointer' }}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button
            type="button"
            data-pw-press=""
            data-pw-hit=""
            data-pw-table-control=""
            aria-label={nextWord || undefined}
            disabled={!hasNext}
            onClick={() => goToOffset(offset + pageSize)}
            style={{ ...smallButtonStyle('secondary'), opacity: hasNext ? undefined : 0.5, cursor: hasNext ? 'pointer' : 'default' }}
          >
            <span aria-hidden="true">›</span>
          </button>
        </nav>
      ) : null}
    </div>
  )
}
