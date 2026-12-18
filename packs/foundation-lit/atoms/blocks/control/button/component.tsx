/**
 * control.button, drawn with Lit (foundation's button, same props, look and
 * events). See foundation's component.tsx for the reasons behind each rule;
 * the comments here say only what differs.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { HIT_AREA_CSS, ICON_PATHS, iconOf, MOTION, inkOn, safeHref, safeRenderValue, transitionOf, turkishSoftHyphens, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, flagOf, mountView, STR, type Kit, type Props } from '../../../lib/lit-kit.js'

/**
 * Touch size and wrapping, as foundation's. The wrapper rule names the host
 * element between the wrapper and the button (`[data-pw-mount]`).
 */
const BUTTON_TOUCH_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-btn-touch] { min-height: 44px; } }' +
  ' [data-block-wrapper]:has(> [data-pw-mount] > [data-pw-btn-touch]) { max-width: 100%; }'

export const BUTTON_STATE_CSS =
  '@media (hover: hover) { [data-pw-btn-touch]:not([disabled]):hover { background-image: linear-gradient(color-mix(in srgb, currentColor 12%, transparent) 0 0) !important; } }' +
  ' [data-pw-btn-touch]:not([disabled]):active { background-image: linear-gradient(color-mix(in srgb, currentColor 20%, transparent) 0 0) !important; transform: translateY(1px); }' +
  ' [data-pw-btn-touch]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary)); outline-offset: var(--pw-focus-ring-offset, 2px); }' +
  ' @media (prefers-reduced-motion: reduce) { [data-pw-btn-touch]:active { transform: none; } }'

export const BUTTON_LOADING_CSS =
  '@keyframes pw-btn-spin{to{transform:rotate(360deg)}}' +
  ' [data-pw-btn-spinner]{position:absolute;inset:0;margin:auto;width:1em;height:1em;border-radius:50%;border:2px solid color-mix(in srgb, currentColor 35%, transparent);border-top-color:currentColor;animation:pw-btn-spin .8s linear infinite;box-sizing:border-box}' +
  ' @media (prefers-reduced-motion: reduce){[data-pw-btn-spinner]{animation-duration:2.4s}}'

const BLOCK_CSS = HIT_AREA_CSS + BUTTON_TOUCH_CSS + BUTTON_STATE_CSS + BUTTON_LOADING_CSS

export const sizing = 'intrinsic'

/** Where a button's `href` opens: an explicit target wins; else another origin's http(s) address opens a new tab. */
export function buttonOpensNewTab(href: string, target?: string): boolean {
  if (target === '_blank') return true
  if (target === '_self') return false
  if (!/^https?:\/\//i.test(href.trim())) return false
  try {
    return new URL(href.trim()).origin !== window.location.origin
  } catch {
    return false
  }
}

export const DESTRUCTIVE_INK = inkOn('var(--pw-color-error)', '--pw-color-on-error')

const VARIANTS: Record<string, Style> = {
  primary: { backgroundColor: 'var(--pw-color-primary)', color: 'var(--pw-color-text-on-primary)', border: 'none', boxShadow: 'var(--pw-shadow-button, none)' },
  secondary: { backgroundColor: 'var(--pw-color-card)', color: 'var(--pw-color-text)', border: '1px solid var(--pw-color-border)' },
  accent: { backgroundColor: 'var(--pw-color-accent)', color: 'var(--pw-color-on-accent, var(--pw-color-text-on-primary))', border: 'none', boxShadow: 'var(--pw-shadow-button, none)' },
  outline: { backgroundColor: 'transparent', color: 'var(--pw-color-primary-ink, #18181b)', border: 'var(--pw-border-width) var(--pw-border-style) var(--pw-color-primary)' },
  ghost: { backgroundColor: 'transparent', color: 'var(--pw-color-primary-ink, #18181b)', border: 'none' },
  destructive: { backgroundColor: 'var(--pw-color-error)', color: DESTRUCTIVE_INK, border: 'none' },
}
const SIZES: Record<string, Style> = {
  small: { padding: '6px 12px', fontSize: 'var(--pw-font-size-sm)' },
  medium: { padding: '10px 16px', fontSize: 'var(--pw-font-size-sm)' },
  large: { padding: '12px 24px', fontSize: 'var(--pw-font-size-base)' },
}

/** The address the button carries: "" and a bare "#" are none. */
function ownHrefOf(p: Props): string | undefined {
  const h = safeHref(typeof p['href'] === 'string' ? p['href'] : undefined)
  return h === '#' ? undefined : h
}

function view(k: Kit, p: Props, ctx: BlockMountContext): unknown {
  const id = ctx.blockId
  const variant = String(p['variant'] ?? 'primary')
  const size = String(p['size'] ?? 'medium')
  const loading = flagOf(p['loading'])
  const disabled = p['disabled'] === true
  const iconName = typeof p['icon'] === 'string' && p['icon'] ? p['icon'] : undefined
  const iconPosition = p['iconPosition'] === 'right' ? 'right' : 'left'
  const target = typeof p['target'] === 'string' ? p['target'] : undefined

  const style: Style = {
    ...(VARIANTS[variant] ?? VARIANTS['primary']),
    ...(SIZES[size] ?? SIZES['medium']),
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))',
    cursor: disabled ? 'not-allowed' : loading ? 'progress' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    width: p['fullWidth'] === true ? '100%' : undefined,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    fontWeight: 'var(--pw-font-weight-heading, 600)',
    fontFamily: 'inherit',
    maxWidth: '100%',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
    textAlign: 'center',
    transition: `${transitionOf(['background-color', 'color', 'border-color', 'box-shadow', 'opacity'], MOTION.normal)}, transform ${MOTION.spring}`,
  }

  const ownHref = ownHrefOf(p)
  const resolvedHref = disabled || loading ? undefined : ownHref
  const label = safeRenderValue(p['label'])
  if (!label && !iconName) return k.nothing
  const shownLabel = turkishSoftHyphens(label, ctx.locale)

  // Engine gap: a mount block's ctx carries no app icons (`context.icons`):
  // only the pack's own set is drawn.
  const iconEl = iconName
    ? k.icon((iconOf(iconName) ?? ICON_PATHS['circle'] ?? ['<circle cx="12" cy="12" r="10"/>']).join(''), { size: 16, strokeWidth: 2, linecap: 'round', linejoin: 'round' })
    : k.nothing
  const before = iconName && iconPosition !== 'right' ? iconEl : k.nothing
  const after = iconName && iconPosition === 'right' ? iconEl : k.nothing

  const ariaCurrent = flagOf(p['current']) ? 'page' : k.nothing
  const loadingLabel = loading ? safeRenderValue(p['loadingLabel']) : ''
  const ariaLabel = safeRenderValue(p['ariaLabel'])
  const accessibleName = loadingLabel || ariaLabel || (!label && iconName ? iconName.replace(/[-_]+/g, ' ') : '')

  const click = (): void => ctx.emit('block:click')

  if (resolvedHref) {
    // The origin check needs a browser: the first frame takes the explicit target alone.
    const newTab = k.live ? buttonOpensNewTab(resolvedHref, target) : target === '_blank'
    const onClick = (e: Event): void => {
      if (!ctx.interactive) {
        e.preventDefault()
        ctx.emit('block:click', { href: resolvedHref })
      }
    }
    return k.html`<a data-pwl="" data-pw-hit="" data-pw-btn-touch="" id=${id} data-block-id=${id} data-block-type="button" href=${resolvedHref} target=${newTab ? '_blank' : k.nothing} rel=${newTab ? 'noopener noreferrer' : k.nothing} style=${css({ textDecoration: 'none', boxSizing: 'border-box' }, style)} @click=${onClick} aria-current=${ariaCurrent} aria-label=${accessibleName || k.nothing}>${before}${shownLabel}${after}</a>`
  }

  const content = loading
    ? k.html`<span data-pw-btn-content="" style="display: inline-flex; align-items: center; gap: inherit; opacity: 0">${before}${shownLabel}${after}</span><span data-pw-btn-spinner="" aria-hidden="true"></span>`
    : k.html`${before}${shownLabel}${after}`

  const onClick = (): void => {
    if (disabled || loading) return
    const href = ownHref
    if (href && ctx.interactive && typeof window !== 'undefined') {
      if (buttonOpensNewTab(href, target)) window.open(href, '_blank', 'noopener,noreferrer')
      else window.location.href = href
      return
    }
    click()
  }
  return k.html`<button data-pwl="" data-pw-hit="" data-pw-btn-touch="" type="button" id=${id} data-block-id=${id} style=${css(style, loading ? { position: 'relative' } : undefined)} ?disabled=${disabled} @click=${onClick} data-block-type="button" aria-current=${ariaCurrent} aria-busy=${loading ? 'true' : k.nothing} aria-disabled=${loading && !disabled ? 'true' : k.nothing} aria-label=${accessibleName || k.nothing}>${content}</button>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'control.button', BLOCK_CSS, view)
}
