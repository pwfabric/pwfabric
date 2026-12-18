/**
 * media.image, drawn with Lit (foundation's image: same props, slot,
 * placeholder, overlay and reserved size). See foundation's component.tsx for
 * the reasons behind each rule; the comments here say only what differs.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { MEDIA_CAPTION_GRADIENT, ON_OVERLAY_SCRIM, cssUnit, safeRenderValue, textOf, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const PLACEHOLDER_MARK = /pw-placeholder:([A-Za-z0-9._-]+)/

/** A platform placeholder, read: its need key and, when the SVG states them, its size. */
export interface PlatformPlaceholder {
  key: string
  width?: number
  height?: number
}

const svgNumber = (tag: string, attr: string): number | undefined => {
  // Unitless only: `width="100%"` (or em, px…) says nothing about the picture's
  // ratio, so it falls through to the viewBox.
  const m = new RegExp(String.raw`\s${attr}=["']?([0-9]+(?:\.[0-9]+)?)(?![0-9.%a-z])`, 'i').exec(tag)
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/**
 * Reads a platform placeholder src, or null for any other value.
 *
 * The platform placeholder is a `data:image/svg+xml` URI whose SVG carries
 * `pw-placeholder:<key>` (a host may write one into every declared image
 * slot and later replace it with the real picture). Deliberately local —
 * a block does not import contracts — and deliberately small: URL-encoded,
 * base64 and raw bodies are read; anything else is a real image. The size is
 * the root <svg>'s width/height (or its viewBox), so the slot can hold the
 * picture's ratio and the layout does not shift when the picture arrives.
 */
export function readPlaceholder(src: string): PlatformPlaceholder | null {
  const value = src.trim()
  const head = /^data:image\/svg\+xml(;[^,]*)?,/i.exec(value)
  if (!head) return null
  const body = value.slice(head[0].length)
  let text = body
  try {
    text = /;base64/i.test(head[1] ?? '')
      ? typeof atob === 'function'
        ? atob(body)
        : ''
      : decodeURIComponent(body)
  } catch {
    text = body
  }
  const key = PLACEHOLDER_MARK.exec(text)?.[1]
  if (!key) return null
  const tag = /<svg\s[^>]*>/i.exec(text)?.[0] ?? ''
  let width = svgNumber(tag, 'width')
  let height = svgNumber(tag, 'height')
  if (width === undefined || height === undefined) {
    const vb = /\sviewBox=["']?\s*[-0-9.]+[\s,]+[-0-9.]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)/i.exec(tag)
    const w = vb ? Number(vb[1]) : NaN
    const h = vb ? Number(vb[2]) : NaN
    if (w > 0 && h > 0) {
      width = w
      height = h
    }
  }
  return width !== undefined && height !== undefined ? { key, width, height } : { key }
}

/** The need key of a platform placeholder src, or null for any other value. */
export function placeholderKey(src: string): string | null {
  return readPlaceholder(src)?.key ?? null
}

/**
 * The width/height ATTRIBUTES that reserve the picture's box before it loads
 * (the browser maps them to an aspect ratio), so the layout does not shift.
 *
 * They are the picture's proportions, not its drawn size — CSS sizes the
 * image (an inline `width`/`height`, even `auto`, wins over the attributes) —
 * so they are written whatever the CSS size is:
 *
 * - a pixel width AND height (`320`, `"320px"`) as given;
 * - one pixel side and `aspectRatio` ("16/9", "4:3", "1.5"): the other side
 *   from the ratio;
 * - `aspectRatio` alone: a 1000px-wide box of that ratio;
 * - nothing when neither is known (a `100%` width is a layout size, not a
 *   proportion).
 */
export function reservedSize(width: unknown, height: unknown, aspectRatio: unknown): { width?: number; height?: number } {
  const num = (v: unknown): number | undefined => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?(px)?\s*$/.test(v) ? parseFloat(v) : NaN
    return Number.isFinite(n) && n > 0 ? n : undefined
  }
  const w = num(width)
  const h = num(height)
  if (w !== undefined && h !== undefined) return { width: Math.round(w), height: Math.round(h) }
  if (typeof aspectRatio === 'string' || typeof aspectRatio === 'number') {
    const parts = String(aspectRatio).split(/[/:]/).map((x) => parseFloat(x.trim()))
    const ratio = parts.length === 2 ? (parts[0] ?? NaN) / (parts[1] ?? NaN) : parts[0] ?? NaN
    if (Number.isFinite(ratio) && ratio > 0) {
      if (w !== undefined) return { width: Math.round(w), height: Math.round(w / ratio) }
      if (h !== undefined) return { width: Math.round(h * ratio), height: Math.round(h) }
      return { width: 1000, height: Math.round(1000 / ratio) }
    }
  }
  return {}
}

const BLOCK_CSS = ''

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const inert = !ctx.interactive
  const align = typeof p['align'] === 'string' ? p['align'] : undefined
  const wrapperStyle = align
    ? css({ display: 'flex', justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center', width: '100%' })
    : ''
  const wrap = (inner: unknown): unknown => (align ? k.html`<div data-pwl="" style=${wrapperStyle}>${inner}</div>` : inner)

  const rawSrc = textOf(p['src']).trim()
  // A src that fails to load is treated like no src at all (kept per placement, as React's state).
  const src = rawSrc && rawSrc !== st['failedSrc'] ? rawSrc : ''
  const aspectRatio = p['aspectRatio'] as string | undefined
  const platform = src ? readPlaceholder(src) : null
  const placeholderNeed = platform?.key ?? null
  const empty = !src || platform !== null
  // Engine gap: no `block.style` in a mount block's ctx (layer-4 overrides).
  if (empty && p['hideWhenEmpty'] === true) return k.nothing
  if (empty) {
    const alt = textOf(p['alt']).trim()
    const heightProp = cssUnit(p['height'] as CSSUnit)
    const slotRatio = aspectRatio ?? (heightProp === undefined && platform?.width && platform.height ? `${platform.width}/${platform.height}` : undefined)
    const style = css({
      width: cssUnit(p['width'] as CSSUnit) ?? '100%',
      maxWidth: '100%',
      height: heightProp ?? (slotRatio ? 'auto' : '200px'),
      aspectRatio: slotRatio,
      borderRadius: cssUnit(p['borderRadius'] as CSSUnit) ?? 'var(--pw-border-radius)',
      backgroundColor: 'var(--pw-color-card)',
      border: '1px dashed var(--pw-color-border)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: 'var(--pw-color-text-muted)',
      fontSize: 'var(--pw-font-size-sm)',
      boxSizing: 'border-box',
    })
    const slot = k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${style} data-block-type="image" data-image-placeholder="" data-pw-placeholder=${placeholderNeed ?? k.nothing} role=${alt ? 'img' : k.nothing} aria-label=${alt || k.nothing} aria-hidden=${alt ? k.nothing : 'true'}>${inert ? k.html`<span aria-hidden="true">⊟ ${alt || 'Image'}</span>` : k.nothing}</div>`
    return wrap(slot)
  }

  const style = css({
    width: cssUnit(p['width'] as CSSUnit) ?? '100%',
    maxWidth: '100%',
    display: 'block',
    height: cssUnit(p['height'] as CSSUnit) ?? 'auto',
    objectFit: p['objectFit'] as string | undefined,
    aspectRatio,
    borderRadius: cssUnit(p['borderRadius'] as CSSUnit) ?? 'var(--pw-border-radius)',
  } as Style)
  const priority = p['priority'] === true
  const srcSet = textOf(p['srcSet']).trim()
  const sizes = textOf(p['sizes']).trim()
  const box = reservedSize(p['width'], p['height'], aspectRatio)
  const onError = (): void => {
    st['failedSrc'] = rawSrc
    st.redraw()
  }
  const img = k.html`<img data-pwl="" id=${id} data-block-id=${id} src=${src} srcset=${srcSet || k.nothing} sizes=${sizes || k.nothing} alt=${textOf(p['alt'])} style=${style} width=${box.width ?? k.nothing} height=${box.height ?? k.nothing} loading=${priority ? 'eager' : (p['loading'] as string | undefined) ?? k.nothing} fetchpriority=${priority ? 'high' : k.nothing} decoding="async" data-block-type="image" @error=${onError}>`

  const overlayTitle = p['overlayTitle']
  const overlaySubtitle = p['overlaySubtitle']
  if (overlayTitle || overlaySubtitle) {
    const frame = css({ position: 'relative', overflow: 'hidden', borderRadius: cssUnit(p['borderRadius'] as CSSUnit) ?? 'var(--pw-border-radius)', width: cssUnit(p['width'] as CSSUnit) ?? '100%', maxWidth: '100%', lineHeight: 0 })
    const scrim = css({ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: '2px', padding: '14px 16px', background: MEDIA_CAPTION_GRADIENT, lineHeight: 1.35 })
    const title = overlayTitle
      ? k.html`<span style=${css({ color: ON_OVERLAY_SCRIM, fontWeight: 700, fontSize: 'var(--pw-font-size-lg)', fontFamily: 'var(--pw-font-family-heading)' })}>${safeRenderValue(overlayTitle)}</span>`
      : k.nothing
    const subtitle = overlaySubtitle
      ? k.html`<span style=${css({ color: ON_OVERLAY_SCRIM, fontWeight: 500, fontSize: 'var(--pw-font-size-sm)' })}>${safeRenderValue(overlaySubtitle)}</span>`
      : k.nothing
    return wrap(k.html`<div data-pwl="" style=${frame} data-block-type="image-overlay">${img}<div style=${scrim}>${title}${subtitle}</div></div>`)
  }
  return wrap(img)
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'media.image', BLOCK_CSS, view)
}
