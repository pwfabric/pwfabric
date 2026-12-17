/**
 * control.link, drawn with Lit (foundation's link: same props, look, icon and
 * inert behaviour). See foundation's component.tsx for the reasons behind each
 * rule; the comments here say only what differs.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { HIT_AREA_CSS, ICON_PATHS, cssUnit, iconOf, safeHref, safeRenderValue, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, flagOf, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

export const LINK_WEIGHT: Readonly<Record<string, number>> = { normal: 400, medium: 500, semibold: 600, bold: 700 }

const LINK_UNDERLINE_CSS =
  '[data-pw-ul="hover"] { text-decoration: none; } [data-pw-ul="hover"]:hover, [data-pw-ul="hover"]:focus-visible { text-decoration: underline; text-underline-offset: 0.15em; }'
export const LINK_PLAIN_CSS =
  '@media (hover: hover) { [data-pw-ul="none"]:hover { background-image: linear-gradient(color-mix(in srgb, currentColor 8%, transparent) 0 0) !important; } }' +
  ' [data-pw-ul="none"]:active { background-image: linear-gradient(color-mix(in srgb, currentColor 14%, transparent) 0 0) !important; }'
export const LINK_ALWAYS_CSS = '@media (hover: hover) { [data-pw-ul="always"]:hover { text-decoration-thickness: 2px !important; } }'
const LINK_TOUCH_CSS = '@media (max-width: 640px), (pointer: coarse) { [data-pw-touch] { display: inline-flex; align-items: center; min-height: 44px; } }'

// The three underline rules are keyed by data-pw-ul, so one sheet serves every link on the page.
const BLOCK_CSS = HIT_AREA_CSS + LINK_TOUCH_CSS + LINK_UNDERLINE_CSS + LINK_PLAIN_CSS + LINK_ALWAYS_CSS

export const sizing = 'intrinsic'

const UNDERLINE: Record<string, Style> = {
  always: { textDecoration: 'underline', textUnderlineOffset: '0.15em' },
  hover: {},
  none: { textDecoration: 'none' },
}

function view(k: Kit, p: Props, ctx: BlockMountContext, _st: State): unknown {
  const id = ctx.blockId
  const underline = typeof p['underline'] === 'string' ? p['underline'] : 'always'
  const current = p['current'] === true
  const weight = typeof p['fontWeight'] === 'string' ? LINK_WEIGHT[p['fontWeight']] : undefined
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).
  const style: Style = {
    color: typeof p['color'] === 'string' ? p['color'] : 'var(--pw-color-link, var(--pw-color-primary-ink, #18181b))',
    fontSize: cssUnit(p['fontSize'] as CSSUnit),
    fontWeight: weight,
    ...(UNDERLINE[underline] ?? UNDERLINE['always']),
    cursor: 'pointer',
    ...(p['display'] === 'block' ? { display: 'block', width: 'fit-content' } : {}),
    ...(current ? { fontWeight: 600, backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)' } : {}),
  }
  const iconName = typeof p['icon'] === 'string' && p['icon'] ? p['icon'] : undefined
  const external = p['external'] === true
  const target = external ? '_blank' : typeof p['target'] === 'string' ? p['target'] : '_self'
  const rel = external ? 'noopener noreferrer' : k.nothing
  const ariaLabel = typeof p['ariaLabel'] === 'string' && p['ariaLabel'] ? p['ariaLabel'] : undefined
  const resolved = safeHref(typeof p['href'] === 'string' ? p['href'] : undefined)
  const text = safeRenderValue(p['text'])
  if (!text && !iconName) return k.nothing

  // Engine gap: no app icons (`context.icons`) in a mount block's ctx: the pack's own set only.
  const iconEl = iconName
    ? k.icon((iconOf(iconName) ?? ICON_PATHS['circle'] ?? ['<circle cx="12" cy="12" r="10"/>']).join(''), { size: 16, strokeWidth: 2, linecap: 'round', linejoin: 'round', style: 'flex: 0 0 auto', focusable: false })
    : k.nothing
  const accessibleName = ariaLabel || (text ? undefined : iconName)
  if (iconName) {
    style['display'] = style['display'] === 'block' ? 'flex' : (style['display'] ?? 'inline-flex')
    style['alignItems'] = style['alignItems'] ?? 'center'
    style['gap'] = style['gap'] ?? 'var(--pw-space-xs, 4px)'
  }

  if (!resolved) {
    // A link without a target is a label, not underlined.
    return k.html`<span data-pwl="" id=${id} data-block-id=${id} style=${css(style, { textDecoration: 'none' })} data-block-type="link" aria-label=${accessibleName ?? k.nothing}>${iconEl}${text}</span>`
  }
  const onClick = (e: Event): void => {
    if (ctx.interactive) return
    e.preventDefault()
    ctx.emit('block:click', { href: typeof p['href'] === 'string' ? p['href'] : null })
  }
  const ul = underline === 'hover' ? 'hover' : underline === 'none' ? 'none' : 'always'
  return k.html`<a data-pwl="" id=${id} data-block-id=${id} data-pw-hit="" data-pw-touch="" data-pw-ul=${ul} href=${resolved} target=${target} rel=${rel} style=${css(style)} data-block-type="link" aria-label=${accessibleName ?? k.nothing} aria-current=${flagOf(current) ? 'page' : k.nothing} @click=${onClick}>${iconEl}${text}</a>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'control.link', BLOCK_CSS, view)
}
