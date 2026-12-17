/**
 * layout.grid, drawn with Lit (foundation's grid: same props, tracks, phone
 * and tablet steps, spans). Its children are the engine's, drawn into the
 * grid box itself (`ctx.placeChildren`). See foundation's component.tsx for
 * the reasons behind each rule.
 *
 * Two things foundation's grid reads that a mount block's ctx does not carry
 * (engine gaps):
 * - `block.children[].layout.span` (a child declaring its own span turns the
 *   phone collapse off). Here no child is taken to declare one, so a
 *   `columns` grid without `minChildWidth` always collapses on a phone (and
 *   steps down on a tablet), as foundation's does for span-less children.
 * - `block.props.columns` as AUTHORED (before the manifest default): the
 *   ceiling of an auto-fill grid. Here `columns` counts as authored when it
 *   differs from the manifest default (2).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { alignToCSS, cssUnit, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, cssId, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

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

const DEFAULT_COLUMNS = 2

function spanCount(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? Math.min(n, 12) : undefined
}

function spanOn(v: SpanValue | undefined, range: Range): number | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object') return range === 'xs' ? undefined : spanCount(v)
  const xs = spanCount(v.xs)
  const md = spanCount(v.md) ?? xs
  const lg = spanCount(v.lg) ?? md
  return range === 'xs' ? xs : range === 'md' ? md : lg
}

/**
 * The grid's children, live (its own children) and in the first frame (inside
 * the `<pw-children>` place the static paint fills).
 */
function kids(sel: string, rest: string, decl: string, where = false): string {
  const w = (x: string): string => (where ? `:where(${x})` : x)
  // Two rules, not one selector list: a list mixing them is not matched by jsdom.
  return `${w(`${sel}>${rest}`)}{${decl}}${w(`${sel}>[data-pw-for]>${rest}`)}{${decl}}`
}

/** One rule per child and range, scoped to this grid (as foundation's spanRules). */
export function spanRules(sel: string, spans: unknown, tracks: Record<Range, number>): string {
  if (!Array.isArray(spans)) return ''
  const byRange: Record<Range, string[]> = { xs: [], md: [], lg: [] }
  spans.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return
    const s = raw as GridChildSpan
    for (const range of ['xs', 'md', 'lg'] as const) {
      const col = spanOn(s.colSpan, range)
      const row = spanOn(s.rowSpan, range)
      const decl = [col !== undefined ? `grid-column:span ${Math.min(col, tracks[range])}` : '', row !== undefined ? `grid-row:span ${row}` : '']
        .filter(Boolean)
        .join(';')
      if (decl) byRange[range].push(kids(sel, `:nth-child(${i + 1} of [data-block-wrapper])`, decl))
    }
  })
  return (['xs', 'md', 'lg'] as const)
    .filter((r) => byRange[r].length > 0)
    .map((r) => `@media ${RANGE_MEDIA[r]}{${byRange[r].join('')}}`)
    .join('')
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const columns = Number(p['columns'] ?? DEFAULT_COLUMNS)
  const explicitMin = cssUnit(p['minChildWidth'] as CSSUnit)
  const ceiling = explicitMin && Number.isInteger(columns) && columns >= 1 && columns !== DEFAULT_COLUMNS ? columns : undefined
  const trackGap = cssUnit((p['columnGap'] ?? p['gap']) as CSSUnit) ?? 'var(--pw-layout-grid-gap)'
  const gridTemplateColumns = explicitMin
    ? ceiling
      ? `repeat(auto-fill, minmax(max(min(${explicitMin}, 100%), calc((100% - ${ceiling - 1} * ${trackGap}) / ${ceiling})), 1fr))`
      : `repeat(auto-fill, minmax(min(${explicitMin}, 100%), 1fr))`
    : `repeat(${columns}, minmax(0, 1fr))`
  const rows = p['rows'] as number | undefined
  const anyChildDeclaresSpan = false
  const collapseOnMobile = !explicitMin && !anyChildDeclaresSpan && columns > 1
  const rawXs = Number(p['columnsXs'])
  const columnsXs = Number.isInteger(rawXs) && rawXs >= 1 ? Math.min(rawXs, 6) : undefined
  const phoneRule = collapseOnMobile || (columnsXs !== undefined && !anyChildDeclaresSpan)
  const phoneTracks = columnsXs && columnsXs > 1 ? `repeat(${columnsXs},minmax(0,1fr))` : '1fr'
  const tabletTracks = Math.max(2, columnsXs ?? 1)
  const tabletStep = collapseOnMobile && columns > tabletTracks
  const sel = `[data-block-id="${cssId(id)}"][data-block-type="grid"]`
  const lgTracks = explicitMin ? ceiling ?? 1 : columns
  const spanCss = spanRules(sel, p['spans'], {
    lg: lgTracks,
    md: tabletStep ? tabletTracks : lgTracks,
    xs: phoneRule ? (columnsXs && columnsXs > 1 ? columnsXs : 1) : explicitMin ? 1 : columns,
  })
  const style: Style = {
    display: 'grid',
    gridTemplateColumns,
    ...(rows ? { gridTemplateRows: `repeat(${rows}, minmax(0, auto))` } : {}),
    gap: cssUnit(p['gap'] as CSSUnit) ?? 'var(--pw-layout-grid-gap)',
    ...(p['rowGap'] != null ? { rowGap: cssUnit(p['rowGap'] as CSSUnit) } : {}),
    ...(p['columnGap'] != null ? { columnGap: cssUnit(p['columnGap'] as CSSUnit) } : {}),
    alignItems: alignToCSS(p['alignItems'] as string),
    minWidth: 0,
    width: '100%',
    boxSizing: 'border-box',
  }
  // Equal cells: the wrapper is a column and its block fills it — the block
  // is behind the mount host for a Lit child, so both paths are named.
  const fillCells =
    p['alignItems'] === 'stretch'
      ? kids(sel, '[data-block-wrapper]', 'display:flex;flex-direction:column', true) + kids(sel, '[data-block-wrapper]>:not(style)', 'flex:1 1 auto', true) + kids(sel, '[data-block-wrapper]>[data-pw-mount]>:not(style)', 'flex:1 1 auto', true)
      : ''
  const phoneCss = phoneRule
    ? (tabletStep ? `@media (min-width: 641px) and (max-width: 1024px){${sel}{grid-template-columns:repeat(${tabletTracks},minmax(0,1fr)) !important}}` : '') +
      `@media (max-width: 640px){${sel}{grid-template-columns:${phoneTracks} !important}}`
    : ''
  // The grid's own rules are Lit's content of the grid box, before the
  // children the engine appends there (they never count as cells: the span
  // rules count `[data-block-wrapper]` children only).
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css(style)} data-block-type="grid" ${childSlot(k, ctx, st)}>${fillCells ? k.style(fillCells) : k.nothing}${spanCss ? k.style(spanCss) : k.nothing}${phoneCss ? k.style(phoneCss) : k.nothing}</div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame('', view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'layout.grid', '', view)
}
