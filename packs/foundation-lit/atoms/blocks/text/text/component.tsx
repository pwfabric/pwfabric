/**
 * text.text, drawn with Lit (foundation's text: same props and look). See
 * foundation's component.tsx for the reasons behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { cssUnit, safeRenderValue, type CSSUnit } from '../../../lib/_shared-utils.js'
import { formatDate, type DateStyle } from '../../../lib/_shared-format.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'
import { SR_ONLY } from '../../../lib/_text.js'

const BLOCK_CSS = ''

/** Set = a non-empty value that is not an unfilled `{{SLOT}}` template. */
function isSet(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const t = value.trim()
  return t !== '' && !/^\{\{[^{}]*\}\}$/.test(t)
}

const WEIGHTS: Record<string, number> = { thin: 100, extralight: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }

function view(k: Kit, p: Props, ctx: BlockMountContext, _st: State): unknown {
  if (isSet(p['hideWhenSet'])) return k.nothing
  const id = ctx.blockId
  const maxLines = typeof p['maxLines'] === 'number' ? p['maxLines'] : undefined
  const rawFW = p['fontWeight']
  const weight = typeof rawFW === 'string' && rawFW in WEIGHTS ? WEIGHTS[rawFW] : (rawFW as string | number | undefined)
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).
  const style = css(
    {
      margin: 0,
      fontSize: cssUnit(p['fontSize'] as CSSUnit) ?? 'var(--pw-font-size-base)',
      fontWeight: weight ?? 'var(--pw-font-weight-body, 400)',
      letterSpacing: 'var(--pw-letter-spacing-body, 0em)',
      color: typeof p['color'] === 'string' ? p['color'] : 'var(--pw-color-text)',
      textAlign: p['textAlign'] as string | undefined,
      lineHeight: p['lineHeight'] as number | undefined,
      overflow: maxLines ? 'hidden' : undefined,
      display: maxLines ? '-webkit-box' : undefined,
      WebkitLineClamp: maxLines,
      WebkitBoxOrient: maxLines ? 'vertical' : undefined,
      whiteSpace: 'pre-line',
      overflowWrap: 'anywhere',
      minWidth: 0,
    },
    p['srOnly'] === true ? SR_ONLY : undefined
  )
  const format = p['format'] as DateStyle | undefined
  const content = format ? formatDate(p['content'], format, ctx.locale) || safeRenderValue(p['content']) : safeRenderValue(p['content'])
  return p['quote'] === true
    ? k.html`<blockquote data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="text">${content}</blockquote>`
    : k.html`<p data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="text">${content}</p>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'text.text', BLOCK_CSS, view)
}
