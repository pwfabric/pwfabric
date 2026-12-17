/**
 * layout.container, drawn with Lit (foundation's container: same props, look
 * and landmarks). Its children are the engine's, drawn into the box itself
 * (`ctx.placeChildren`). See foundation's component.tsx for the reasons
 * behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { alignToCSS, cssUnit, gradientOf, justifyToCSS, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, firstFrame, flagOf, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const BLOCK_CSS = ''

function styleOf(p: Props): Style {
  const direction = String(p['direction'] ?? 'column')
  const isRowLike = direction === 'row' || direction === 'row-reverse'
  const maxWidth = cssUnit(p['maxWidth'] as CSSUnit)
  const autoCenter = maxWidth !== undefined && p['center'] !== false ? { margin: '0 auto' } : {}
  const bgColor = typeof p['backgroundColor'] === 'string' ? p['backgroundColor'] : undefined
  const gradient = gradientOf(p['backgroundGradient'])
  const paintsGround = bgColor != null || p['borderWidth'] != null || p['borderColor'] != null || gradient != null
  const paintsCardSurface = typeof bgColor === 'string' && bgColor.includes('--pw-color-card')
  return {
    ...(paintsCardSurface
      ? {
          '--pw-color-text': 'var(--pw-color-text-on-card, var(--pw-color-text))',
          '--pw-color-text-muted': 'var(--pw-color-text-muted-on-card, var(--pw-color-text-muted))',
        }
      : {}),
    display: 'flex',
    flexDirection: direction,
    flexWrap: isRowLike ? (p['wrap'] === true ? 'wrap' : 'nowrap') : undefined,
    gap: cssUnit(p['gap'] as CSSUnit) ?? 'var(--pw-spacing-base)',
    padding: p['padding'] != null ? cssUnit(p['padding'] as CSSUnit) : paintsGround ? 'var(--pw-spacing-base)' : 0,
    alignItems: alignToCSS(p['align'] as string),
    justifyContent: justifyToCSS(p['justify'] as string),
    backgroundColor: bgColor,
    ...(gradient ? { backgroundImage: gradient } : {}),
    ...(p['borderWidth'] != null || p['borderColor'] != null
      ? {
          borderWidth: cssUnit((p['borderWidth'] ?? 1) as CSSUnit),
          borderStyle: 'solid',
          borderColor: (p['borderColor'] as string | undefined) ?? 'var(--pw-color-border)',
        }
      : {}),
    boxSizing: 'border-box',
    borderRadius: cssUnit(p['borderRadius'] as CSSUnit) ?? 'var(--pw-border-radius)',
    minHeight: cssUnit(p['minHeight'] as CSSUnit),
    maxWidth,
    ...autoCenter,
    ...(p['aspectRatio'] != null ? { aspectRatio: String(p['aspectRatio']) } : {}),
    minWidth: 0,
    // Engine gap: a mount block's ctx carries no `block.style` (layer-4 overrides).
  }
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const style = css(styleOf(p))
  const landmark = typeof p['landmark'] === 'string' ? p['landmark'] : ''
  const label = landmark && typeof p['label'] === 'string' && p['label'].trim() ? p['label'] : k.nothing
  const current = flagOf(p['current']) ? String(p['currentKind'] ?? 'step') : k.nothing
  const slot = childSlot(k, ctx, st)
  // A tag cannot be a binding in a template: one template per landmark.
  switch (landmark) {
    case 'header':
      return k.html`<header data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-label=${label} aria-current=${current} ${slot}></header>`
    case 'main':
      return k.html`<main data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-label=${label} aria-current=${current} ${slot}></main>`
    case 'footer':
      return k.html`<footer data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-label=${label} aria-current=${current} ${slot}></footer>`
    case 'aside':
      return k.html`<aside data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-label=${label} aria-current=${current} ${slot}></aside>`
    case 'nav':
      return k.html`<nav data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-label=${label} aria-current=${current} ${slot}></nav>`
    default:
      return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="container" aria-current=${current} ${slot}></div>`
  }
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'layout.container', BLOCK_CSS, view)
}
