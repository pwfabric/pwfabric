import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { cssId, cssUnit, alignToCSS, type CSSUnit } from '../../../lib/_shared-utils.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export interface GridProps {
  readonly columns: number
  /** Columns on a phone (640px and below). Unset → one column. */
  readonly columnsXs?: number
  /** Unset → the theme's grid gap (`--pw-layout-grid-gap`). */
  readonly gap?: number | string
  readonly rowGap?: number | string
  readonly columnGap?: number | string
  readonly minChildWidth?: number | string
  readonly rows?: number
  readonly alignItems?: 'start' | 'center' | 'end' | 'stretch' | 'baseline'
  /**
   * How many tracks each child spans, in child order (a repeat's clones
   * count): `{ colSpan, rowSpan }`, each a number or a per-screen map
   * `{ xs, md, lg }` (xs ≤ 640px, md 641–1024px, lg above). See `spanRules`.
   */
  readonly spans?: ReadonlyArray<GridChildSpan | null>
}

export type SpanValue = number | { readonly xs?: number; readonly md?: number; readonly lg?: number }
export interface GridChildSpan {
  readonly colSpan?: SpanValue
  readonly rowSpan?: SpanValue
}

type Range = 'xs' | 'md' | 'lg'
const RANGE_MEDIA: Record<Range, string> = {
  xs: '(max-width: 640px)',
  md: '(min-width: 641px) and (max-width: 1024px)',
  lg: '(min-width: 1025px)',
}

/** A span count from what an app writes: a whole number from 1 to 12, else none. */
function spanCount(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? Math.min(n, 12) : undefined
}

/**
 * The span a child takes on one range of screens. A number is the span from a
 * tablet up and 1 on a phone, where the grid stacks; a map is read
 * phone-first (md inherits xs, lg inherits md). A column span never exceeds
 * the tracks the grid draws on that range, so a 3-wide tile in a grid that
 * drops to two tracks on a tablet spans two instead of growing a track.
 */
function spanOn(v: SpanValue | undefined, range: Range): number | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object') return range === 'xs' ? undefined : spanCount(v)
  const xs = spanCount(v.xs)
  const md = spanCount(v.md) ?? xs
  const lg = spanCount(v.lg) ?? md
  return range === 'xs' ? xs : range === 'md' ? md : lg
}

/**
 * GRID CHILDREN SPAN TRACKS BY PROP. A bento (a 2×2 lead tile beside 1×1
 * ones) or a 7/5 split needed style.gridColumn / gridRow by hand on each
 * child. `spans` writes one rule per child and range, scoped to
 * this grid, matching the child's place among the cells (`:nth-child(n of
 * [data-block-wrapper])`, so the grid's own style elements do not count).
 */
export function spanRules(sel: string, spans: unknown, tracks: Record<Range, number>): string {
  if (!Array.isArray(spans)) return ''
  const byRange: Record<Range, string[]> = { xs: [], md: [], lg: [] }
  spans.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return
    const s = raw as GridChildSpan
    for (const range of ['xs', 'md', 'lg'] as const) {
      const col = spanOn(s.colSpan, range)
      const row = spanOn(s.rowSpan, range)
      const decl = [
        col !== undefined ? `grid-column:span ${Math.min(col, tracks[range])}` : '',
        row !== undefined ? `grid-row:span ${row}` : '',
      ].filter(Boolean).join(';')
      if (decl) byRange[range].push(`${sel}>:nth-child(${i + 1} of [data-block-wrapper]){${decl}}`)
    }
  })
  return (['xs', 'md', 'lg'] as const)
    .filter((r) => byRange[r].length > 0)
    .map((r) => `@media ${RANGE_MEDIA[r]}{${byRange[r].join('')}}`)
    .join('')
}

// ============================================================
// DEFINITION
// ============================================================

export const gridDefinition: BlockDefinition = {
  type: 'grid',
  name: 'Grid',
  category: 'layout',
  icon: '⊞',
  defaultProps: {
    columns: 2,
    gap: 16,
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: true,
  allowedChildren: ['container', 'text', 'heading', 'button', 'image'],
}

// ============================================================
// COMPONENT
// ============================================================

const BREAKPOINTS = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const

/** A breakpoint map of column counts, read: the widest, the phone and the tablet counts (whole numbers, 1–12). */
function columnsMapOf(value: unknown): { full: number; xs?: number; tablet?: number } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const m = value as Record<string, unknown>
  const at = (k: string): number | undefined => {
    const n = Number(m[k])
    return Number.isInteger(n) && n >= 1 && n <= 12 ? n : undefined
  }
  const defined = BREAKPOINTS.map(at).filter((n): n is number => n !== undefined)
  if (defined.length === 0) return undefined
  const tablet = at('md') ?? at('sm')
  return { full: defined[defined.length - 1]!, ...(at('xs') !== undefined ? { xs: at('xs')! } : {}), ...(tablet !== undefined ? { tablet } : {}) }
}

export const GridBlock: BlockComponent = ({ props, children, block }) => {
  const p = props as unknown as GridProps
  // `columns` may be a breakpoint map (`{ xs: 2, md: 3, lg: 4 }`), handed over
  // as written (the manifest declares it may be an object): its widest value
  // is the full track count, `xs` the phone count, `md` (else `sm`) the tablet
  // step. Resolved per breakpoint by the renderer, the phone rule overrode it.
  const map = columnsMapOf(p.columns as unknown)
  const columns = map ? map.full : p.columns
  // minChildWidth may be a number (coerced to px) or a string with an explicit
  // unit. Run it through cssUnit so a bare number like 240 becomes "240px";
  // a unitless value would otherwise produce invalid CSS (min(240, 100%)),
  // causing the browser to drop grid-template-columns and collapse to 1 column.
  const explicitMin = cssUnit(props.minChildWidth as CSSUnit)
  // TWO MODES (measured: `columns:12` produced no 12
  // tracks and child spans overflowed the page):
  //  - minChildWidth given → RESPONSIVE: auto-fill minmax. Not auto-fit: that
  //    collapses the empty trailing tracks, and a lone card on a row (one
  //    item, or the last of an uneven count) stretched across the whole row.
  //  - minChildWidth absent → HONEST: exactly `columns` tracks, minmax(0,1fr)
  //    so nowrap content cannot widen a track past its share. This is what
  //    makes child layout.span deterministic.
  //  - both given → RESPONSIVE with a CEILING: `columns` is the most tracks a
  //    wide row holds (each track is at least its share of the row), and
  //    minChildWidth still drops tracks as the row narrows. Without the
  //    ceiling a wide row grew a fourth and fifth track past `columns`.
  //    Only an AUTHORED `columns` sets it (the manifest default is not a wish).
  const authoredColumns = map ? map.full : Number((block.props as Record<string, unknown> | undefined)?.columns)
  const ceiling = explicitMin && Number.isInteger(authoredColumns) && authoredColumns >= 1 ? authoredColumns : undefined
  const trackGap = cssUnit((props.columnGap ?? props.gap) as CSSUnit) ?? 'var(--pw-layout-grid-gap)'
  const gridTemplateColumns = explicitMin
    ? ceiling
      ? `repeat(auto-fill, minmax(max(min(${explicitMin}, 100%), calc((100% - ${ceiling - 1} * ${trackGap}) / ${ceiling})), 1fr))`
      : `repeat(auto-fill, minmax(min(${explicitMin}, 100%), 1fr))`
    : `repeat(${columns}, minmax(0, 1fr))`
  const rows = props.rows as number | undefined
  // HONEST-mode mobile safety (a sweep found 46 existing grids that declare
  // `columns` without `minChildWidth` and without any child span — under honest
  // tracks they would stay N columns wide on a phone, which auto-fit used to
  // collapse). A child that declares layout.span is the author taking
  // responsibility for every breakpoint, so span-less honest grids — and only
  // those — get a scoped media rule collapsing them to one column on xs.
  const anyChildDeclaresSpan = (block.children ?? []).some(
    (c) => (c as { layout?: { span?: unknown } }).layout?.span !== undefined
  )
  const collapseOnMobile = !explicitMin && !anyChildDeclaresSpan && columns > 1
  // `columnsXs` is the author naming the phone count, so it applies in either
  // mode (an auto-fill grid would otherwise fall to one column by its minimum).
  const rawXs = Number(map?.xs ?? props.columnsXs)
  const columnsXs = Number.isInteger(rawXs) && rawXs >= 1 ? Math.min(rawXs, 6) : undefined
  const phoneRule = collapseOnMobile || (columnsXs !== undefined && !anyChildDeclaresSpan)
  const phoneTracks = columnsXs && columnsXs > 1 ? `repeat(${columnsXs},minmax(0,1fr))` : '1fr'
  // A tablet step: three or four honest tracks on a 700–1024px
  // screen squeezed every card into a sliver. Between 641 and 1024px a grid of
  // three or more columns drops to two (or to the phone count when that is
  // larger); at 640px and below, to `columnsXs` or one.
  const tabletTracks = map?.tablet ?? Math.max(2, columnsXs ?? 1)
  const tabletStep = map?.tablet !== undefined ? !anyChildDeclaresSpan && !explicitMin && map.tablet !== columns : collapseOnMobile && columns > tabletTracks
  const sel = `[data-block-id="${cssId(block.id)}"][data-block-type="grid"]`
  // The tracks each range draws (a column span is capped by them). An
  // auto-fill grid (minChildWidth) has no fixed count: its spans are capped at
  // its `columns` ceiling, or 1 without one.
  const lgTracks = explicitMin ? ceiling ?? 1 : columns
  const spanCss = spanRules(sel, props.spans, {
    lg: lgTracks,
    md: tabletStep ? tabletTracks : lgTracks,
    xs: phoneRule ? (columnsXs && columnsXs > 1 ? columnsXs : 1) : explicitMin ? 1 : columns,
  })
  const style: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns,
    ...(rows ? { gridTemplateRows: `repeat(${rows}, minmax(0, auto))` } : {}),
    gap: cssUnit(props.gap as CSSUnit) ?? 'var(--pw-layout-grid-gap)',
    // rowGap/columnGap were IN THE SCHEMA BUT NOT RENDERED: the manifest declares
    // both, the component read only `gap` — so every app asking for separate
    // row/column gaps quietly got equal gaps (a "stale prop"). When
    // given, they override `gap`.
    ...(props.rowGap != null ? { rowGap: cssUnit(props.rowGap as CSSUnit) } : {}),
    ...(props.columnGap != null ? { columnGap: cssUnit(props.columnGap as CSSUnit) } : {}),
    alignItems: alignToCSS(props.alignItems as string),
    minWidth: 0,
    width: '100%',
    // Padding and border stay inside the 100% width — without it a padded grid
    // is wider than its column.
    boxSizing: 'border-box',
    ...block.style,
  }

  // alignItems "stretch" IS A REQUEST FOR EQUAL CELLS. The grid stretches each
  // cell (the renderer's wrapper), but the card inside kept its own height, so
  // cards of a repeated row ended at different heights. Asked for, each cell
  // passes its height on: the wrapper is a column and its block fills it (a
  // card's price row can then sit at the bottom with marginTop "auto").
  // :where() keeps it at zero specificity, so a responsive hide still wins.
  const fillCells = props.alignItems === 'stretch'
    ? `:where(${sel}>[data-block-wrapper]){display:flex;flex-direction:column}:where(${sel}>[data-block-wrapper]>:not(style)){flex:1 1 auto}`
    : ''

  return (
    <div id={block.id} data-block-id={block.id} style={style} data-block-type="grid">
      {fillCells ? <style>{fillCells}</style> : null}
      {spanCss ? <style>{spanCss}</style> : null}
      {phoneRule ? (
        <style>
          {(tabletStep ? `@media (min-width: 641px) and (max-width: 1024px){${sel}{grid-template-columns:repeat(${tabletTracks},minmax(0,1fr)) !important}}` : '') +
            `@media (max-width: 640px){${sel}{grid-template-columns:${phoneTracks} !important}}`}
        </style>
      ) : null}
      {children}
    </div>
  )
}
