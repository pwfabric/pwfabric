/**
 * layout.section, drawn with Lit (foundation's section: same props, look,
 * band rhythm and landmarks). Its children are the engine's, drawn into the
 * inner column (`ctx.placeChildren`). See foundation's component.tsx for the
 * reasons behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { cssUnit, gradientOf, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

/**
 * One gap between two plain bands, as foundation's SECTION_RHYTHM_CSS, with
 * the engine's mount host (`[data-pw-mount]`) between each wrapper and its band.
 */
export const SECTION_RHYTHM_CSS =
  ':where([data-block-wrapper]:has(> [data-pw-mount] > [data-pw-band="flow"], > [data-pw-mount] > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-mount] > [data-pw-band="flow"]),' +
  ':where([data-block-wrapper]:has(> [data-pw-band="flow"], > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-mount] > [data-pw-band="flow"]),' +
  ':where([data-pw-band="flow"] + [data-pw-band="flow"], [data-pw-band="plain"] + [data-pw-band="flow"]) { padding-block-start: 0 !important; }'

const BLOCK_CSS = SECTION_RHYTHM_CSS

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const ownPadY = cssUnit((p['paddingY'] ?? p['padding']) as CSSUnit)
  const padY = ownPadY ?? 'var(--pw-space-section-y)'
  const gradient = gradientOf(p['backgroundGradient'])
  // Engine gap: no `block.style` in ctx, so a band painted only by its style
  // (background, border) reads as unpainted here.
  const bg = p['backgroundColor']
  const painted = Boolean(gradient) || (typeof bg === 'string' && bg !== '' && bg !== 'transparent')
  const padX = cssUnit((p['paddingX'] ?? p['padding']) as CSSUnit) ?? (painted ? 'var(--pw-space-section-x)' : 'var(--pw-section-inset, var(--pw-space-section-x))')
  const blurMap: Record<string, string> = { sm: 'blur(4px)', md: 'blur(10px)', lg: 'blur(20px)' }
  const backdropBlur = blurMap[typeof p['backdropBlur'] === 'string' ? p['backdropBlur'] : '']
  const band = painted ? 'painted' : ownPadY ? 'plain' : 'flow'
  const style: Style = {
    width: '100%',
    boxSizing: 'border-box',
    paddingBlock: padY,
    paddingInline: padX,
    backgroundColor: (bg as string | undefined) ?? 'transparent',
    ...(gradient ? { backgroundImage: gradient } : {}),
    ...(backdropBlur ? { backdropFilter: backdropBlur, WebkitBackdropFilter: backdropBlur } : {}),
    textAlign: (p['textAlign'] as string | undefined) ?? 'left',
    ...(p['minHeight'] ? { minHeight: cssUnit(p['minHeight'] as CSSUnit) } : {}),
    ...(p['aspectRatio'] != null ? { aspectRatio: String(p['aspectRatio']) } : {}),
  }
  const inner: Style = {
    boxSizing: 'border-box',
    maxWidth: cssUnit(p['maxWidth'] as CSSUnit) ?? 'var(--pw-layout-container-max-width)',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: cssUnit(p['gap'] as CSSUnit),
  }
  const s = css(style)
  const body = k.html`<div style=${css(inner)} ${childSlot(k, ctx, st)}></div>`
  switch (p['landmark']) {
    case 'header':
      return k.html`<header data-pwl="" id=${id} data-block-id=${id} style=${s} data-block-type="section" data-pw-band=${band}>${body}</header>`
    case 'main':
      return k.html`<main data-pwl="" id=${id} data-block-id=${id} style=${s} data-block-type="section" data-pw-band=${band}>${body}</main>`
    case 'footer':
      return k.html`<footer data-pwl="" id=${id} data-block-id=${id} style=${s} data-block-type="section" data-pw-band=${band}>${body}</footer>`
    case 'aside':
      return k.html`<aside data-pwl="" id=${id} data-block-id=${id} style=${s} data-block-type="section" data-pw-band=${band}>${body}</aside>`
    default:
      return k.html`<section data-pwl="" id=${id} data-block-id=${id} style=${s} data-block-type="section" data-pw-band=${band}>${body}</section>`
  }
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'layout.section', BLOCK_CSS, view)
}
