/**
 * data.list, drawn with Lit (foundation's list: same props, markers and row
 * fields). See foundation's component.tsx for the reasons behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { cssUnit, listOf, safeRenderValue, type CSSUnit } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const BLOCK_CSS = ''

function pick(rec: Record<string, unknown>, key: string | undefined): unknown {
  if (!key) return undefined
  if (key in rec) return rec[key]
  let cur: unknown = rec
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

/** The text one item shows: a string as written, a row's `textField` (else label, name, title). */
export function listItemText(item: unknown, textField?: string): string {
  if (item === null || item === undefined) return ''
  if (typeof item !== 'object') return safeRenderValue(item)
  const rec = item as Record<string, unknown>
  return safeRenderValue(textField ? pick(rec, textField) : (rec['label'] ?? rec['name'] ?? rec['title']))
}

const MARKERS: Record<string, string> = { check: '\u2713', arrow: '\u2192' }

function view(k: Kit, p: Props, ctx: BlockMountContext, _st: State): unknown {
  const id = ctx.blockId
  const textField = typeof p['textField'] === 'string' && p['textField'] ? p['textField'] : undefined
  const items = listOf(p['items']).map((item) => listItemText(item, textField))
  const listStyle = String(p['style'] ?? 'disc')
  const custom = listStyle === 'check' || listStyle === 'arrow' || listStyle === 'none'
  const color = typeof p['color'] === 'string' ? p['color'] : undefined
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).
  const style = css({
    display: 'flex',
    flexDirection: 'column',
    gap: cssUnit(p['spacing'] as CSSUnit) ?? '8px',
    fontSize: cssUnit(p['fontSize'] as CSSUnit) ?? 'var(--pw-font-size-sm)',
    color,
    listStyleType: custom ? 'none' : listStyle,
    paddingLeft: custom ? 0 : '1.5em',
    margin: 0,
  })
  const itemStyle = css({ display: custom ? 'flex' : 'list-item', alignItems: custom ? 'flex-start' : undefined, gap: custom ? '0.5em' : undefined })
  const markerStyle = css({ color: typeof p['iconColor'] === 'string' ? p['iconColor'] : color, flexShrink: 0 })
  const marker = custom && listStyle !== 'none' ? k.html`<span style=${markerStyle}>${MARKERS[listStyle] ?? ''}</span>` : k.nothing
  const rows = items.map((item) => k.html`<li style=${itemStyle}>${marker}<span>${item}</span></li>`)
  return listStyle === 'decimal'
    ? k.html`<ol data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="list">${rows}</ol>`
    : k.html`<ul data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="list">${rows}</ul>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'data.list', BLOCK_CSS, view)
}
