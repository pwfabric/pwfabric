/**
 * control.badge, drawn with Lit (foundation's badge: same props, variants,
 * status map, icon and dismiss). See foundation's component.tsx for the
 * reasons behind each rule; the comments here say only what differs.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { CONTROL_BORDER, HIT_AREA_CSS, ICON_PATHS, PRESS_CSS, iconOf, textOf, tint, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

export const BADGE_VARIANTS = ['default', 'primary', 'secondary', 'accent', 'success', 'warning', 'error', 'info'] as const
const VARIANTS = new Set<string>(BADGE_VARIANTS)

/** The variant a badge draws in — `variantMap` looked up by `status` (or `text`), else `variant`. */
export function resolveBadgeVariant(props: Record<string, unknown>): string {
  const fallback = typeof props['variant'] === 'string' && VARIANTS.has(props['variant']) ? props['variant'] : 'default'
  const map = props['variantMap']
  if (!map || typeof map !== 'object' || Array.isArray(map)) return fallback
  const entries = Object.entries(map as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && VARIANTS.has(e[1]))
  const raw = props['status'] ?? props['text']
  const key = typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : ''
  const exact = entries.find(([k]) => k === key)
  if (exact) return exact[1]
  const forms = (s: string): [string, string] => {
    const t = s.trim().replace(/\s+/g, ' ')
    return [t.toLowerCase(), t.toLocaleLowerCase('tr')]
  }
  const keyForms = forms(key)
  const loose = key ? entries.find(([k]) => k !== '*' && forms(k).some((f, i) => f === keyForms[i])) : undefined
  if (loose) return loose[1]
  const star = entries.find(([k]) => k === '*')
  return star ? star[1] : fallback
}

const edge = (width: number, color: string): string => `inset 0 0 0 ${width}px ${color}`
const soft = (token: string): Style => {
  const ink = `color-mix(in srgb, ${token} 35%, var(--pw-color-text-on-card, var(--pw-color-text)))`
  return { backgroundColor: tint(token), color: ink, boxShadow: edge(1, ink) }
}

export const BADGE_VARIANT_STYLES: Record<string, Style> = {
  default: { backgroundColor: 'transparent', color: 'var(--pw-color-text-muted)', boxShadow: edge(1, CONTROL_BORDER) },
  primary: { backgroundColor: 'var(--pw-color-primary)', color: 'var(--pw-color-text-on-primary)', boxShadow: edge(2, 'var(--pw-color-primary-ink, var(--pw-color-primary))') },
  secondary: soft('var(--pw-color-secondary)'),
  accent: soft('var(--pw-color-accent)'),
  success: soft('var(--pw-color-success)'),
  warning: soft('var(--pw-color-warning)'),
  error: soft('var(--pw-color-error)'),
  info: soft('var(--pw-color-info)'),
}

const SIZES: Record<string, Style> = {
  sm: { padding: '2px 8px', fontSize: 'var(--pw-font-size-xs, 12px)' },
  md: { padding: '4px 10px', fontSize: 'var(--pw-font-size-sm, 14px)' },
  lg: { padding: '6px 12px', fontSize: 'var(--pw-font-size-sm, 14px)' },
}

const BLOCK_CSS = PRESS_CSS + HIT_AREA_CSS

export const sizing = 'intrinsic'

function view(k: Kit, p: Props, ctx: BlockMountContext, _st: State): unknown {
  const id = ctx.blockId
  const variant = resolveBadgeVariant(p as Record<string, unknown>)
  const iconName = typeof p['icon'] === 'string' && p['icon'] ? p['icon'] : undefined
  const text = textOf(p['text'])
  if (!text && !iconName) return k.nothing
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).
  const style = css(BADGE_VARIANT_STYLES[variant] ?? BADGE_VARIANT_STYLES['default'], SIZES[String(p['size'])] ?? SIZES['md'], {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    borderRadius: p['rounded'] === true ? 'var(--pw-border-radius-full, 9999px)' : 'var(--pw-border-radius-sm, 4px)',
    fontWeight: 'var(--pw-font-weight-heading, 600)',
  })
  // Engine gap: no app icons (`context.icons`) in ctx: the pack's own set only.
  const icon = iconName
    ? k.icon((iconOf(iconName) ?? ICON_PATHS['circle'] ?? ['<circle cx="12" cy="12" r="10"/>']).join(''), { size: 12, strokeWidth: 2, linecap: 'round', linejoin: 'round', style: 'flex: 0 0 auto', focusable: false })
    : k.nothing
  const dismiss = (e: Event): void => {
    e.stopPropagation()
    ctx.emit('block:click', { action: 'dismiss' })
  }
  const close =
    p['dismissible'] === true
      ? k.html`<button data-pw-press="" data-pw-hit="" type="button" aria-label=${ctx.word('ui.remove', { name: text })} @click=${dismiss} style="display: inline-flex; align-items: center; justify-content: center; margin-left: 2px; margin-right: -2px; padding: 0; width: 14px; height: 14px; border: none; background: transparent; color: inherit; cursor: pointer; border-radius: var(--pw-border-radius-full); line-height: 0">${k.icon((ICON_PATHS['x'] ?? []).join(''), { size: 10, strokeWidth: 2.5, linecap: 'round', linejoin: 'round' })}</button>`
      : k.nothing
  return k.html`<span data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="badge">${icon}${text}${close}</span>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'control.badge', BLOCK_CSS, view)
}
