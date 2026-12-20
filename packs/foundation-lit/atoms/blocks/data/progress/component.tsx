/**
 * data.progress, drawn with Lit (foundation's progress: the bar and the ring,
 * same props, name, values and sizing). See foundation's component.tsx for the
 * reasons behind each rule.
 */
import { QUIET_GROUND } from '../../../lib/_shared-utils.js'
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const BLOCK_CSS = ''

const SIZE: Record<string, string> = { sm: '6px', md: '10px', lg: '16px' }
const COLORS: Record<string, string> = {
  primary: 'var(--pw-color-primary)',
  accent: 'var(--pw-color-accent)',
  success: 'var(--pw-color-success)',
  warning: 'var(--pw-color-warning)',
  error: 'var(--pw-color-error)',
}

/** A bar fills the line; a ring keeps its own size (engine 5.0 reads sizing per instance). */
export const sizing = (props: Readonly<Record<string, unknown>>): 'intrinsic' | 'fill' => (props['shape'] === 'ring' ? 'intrinsic' : 'fill')

function view(k: Kit, p: Props, ctx: BlockMountContext, _st: State): unknown {
  const id = ctx.blockId
  const max = Number(p['max'])
  const value = Math.min(Math.max(Number(p['value']), 0), max)
  const pct = max > 0 ? (value / max) * 100 : 0
  const color = typeof p['color'] === 'string' ? p['color'] : undefined
  const format = p['labelFormat']
  const label = format === 'value' ? `${value}/${max}` : format === 'none' ? undefined : `${Math.round(pct)}%`
  const name = typeof p['label'] === 'string' ? p['label'].trim() : ''
  const labelledBy = typeof p['labelledBy'] === 'string' ? p['labelledBy'].trim() : ''
  const ariaLabelledBy = labelledBy || k.nothing
  const ariaLabel = labelledBy ? k.nothing : name || ctx.word('ui.progress')
  const valuetext = label ?? k.nothing
  const animated = p['animated'] === true
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).

  if (p['shape'] === 'ring') {
    const dim = ({ sm: 48, md: 72, lg: 96 } as Record<string, number>)[String(p['size'])] ?? 72
    const thickness = Math.min(Math.max(1, Number(p['thickness']) || 6), dim / 4)
    const r = (dim - thickness) / 2
    const c = dim / 2
    const circ = 2 * Math.PI * r
    const stroke = color && COLORS[color] ? COLORS[color] : 'var(--pw-color-primary-strong, var(--pw-color-primary))'
    const style = css({ position: 'relative', display: 'inline-flex', width: `${dim}px`, height: `${dim}px`, alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' })
    const shown = p['showLabel'] === true && label
      ? k.html`<span aria-hidden="true" style="position: absolute; font-size: var(--pw-font-size-sm); font-weight: 600; color: var(--pw-color-text)">${label}</span>`
      : k.nothing
    return k.html`<div data-pwl="" id=${id} data-block-id=${id} data-block-type="progress" data-shape="ring" role="progressbar" aria-labelledby=${ariaLabelledBy} aria-label=${ariaLabel} aria-valuetext=${valuetext} aria-valuenow=${value} aria-valuemin="0" aria-valuemax=${max} style=${style}><svg width=${dim} height=${dim} viewBox=${`0 0 ${dim} ${dim}`} aria-hidden="true"><circle cx=${c} cy=${c} r=${r} fill="none" stroke=${QUIET_GROUND} stroke-width=${thickness}></circle><circle cx=${c} cy=${c} r=${r} fill="none" stroke=${stroke} stroke-width=${thickness} stroke-linecap="round" stroke-dasharray=${circ} stroke-dashoffset=${circ * (1 - pct / 100)} transform=${`rotate(-90 ${c} ${c})`} style=${animated ? 'transition: stroke-dashoffset var(--pw-duration-slow) var(--pw-easing)' : k.nothing}></circle></svg>${shown}</div>`
  }

  const track = css({ width: '100%', borderRadius: 'var(--pw-border-radius-full)', overflow: 'hidden', backgroundColor: QUIET_GROUND, height: SIZE[String(p['size'])] ?? '10px' })
  const fill = css({
    height: '100%',
    borderRadius: 'var(--pw-border-radius-full)',
    width: `${pct}%`,
    transition: animated ? 'width var(--pw-duration-slow) var(--pw-easing)' : undefined,
    backgroundColor: COLORS[color ?? 'primary'] ?? COLORS['primary'],
  })
  const shown = p['showLabel'] === true && label
    ? k.html`<div style="font-size: var(--pw-font-size-xs); font-weight: 500; color: var(--pw-color-text); text-align: right">${label}</div>`
    : k.nothing
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style="display: flex; flex-direction: column; gap: 4px; width: 100%; min-width: 0; box-sizing: border-box" data-block-type="progress">${shown}<div role="progressbar" aria-labelledby=${ariaLabelledBy} aria-label=${ariaLabel} aria-valuetext=${valuetext} aria-valuenow=${value} aria-valuemin="0" aria-valuemax=${max} style=${track}><div style=${fill}></div></div></div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'data.progress', BLOCK_CSS, view)
}
