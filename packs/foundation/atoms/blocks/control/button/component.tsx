import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { HIT_AREA_CSS, ICON_PATHS, iconOf, MOTION, inkOn, safeHref, safeRenderValue, transitionOf, turkishSoftHyphens } from '../../../lib/_shared-utils.js'

/**
 * Buttons are 30–43px tall (large measured 41–43 with a short line height). On
 * a phone or touch screen every size grows to a REAL 44px box (WCAG 2.5.5 / R3 measures the box, not an invisible
 * hit area); the label stays centred. An instance's own minHeight still wins.
 */
const BUTTON_TOUCH_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-btn-touch] { min-height: 44px; } }' +
  // A LABEL LONGER THAN THE ROOM WRAPS; IT NEVER RUNS OUT OF THE FRAME. The
  // block's wrapper keeps its content width in a row (the engine does not
  // shrink an intrinsic block) but never more than the row: a short label
  // stays on one line, and one that is wider than the whole row (a long
  // Turkish word) breaks inside the button, which grows taller.
  ' [data-block-wrapper]:has(> [data-pw-btn-touch]) { max-width: 100%; }'

/**
 * A button answers the pointer and the keyboard. Hover and press lay a tint of
 * the button's own ink over its fill (a background-image, so the variant's inline
 * background-color stays and every variant and theme gets a fitting state: a
 * dark fill lightens under white ink, an outline or ghost button gains a faint
 * fill of its ink). A press also sinks by a pixel; keyboard focus draws the
 * theme's focus ring. A disabled button does none of it.
 */
export const BUTTON_STATE_CSS =
  '@media (hover: hover) { [data-pw-btn-touch]:not([disabled]):hover { background-image: linear-gradient(color-mix(in srgb, currentColor 12%, transparent) 0 0) !important; } }' +
  ' [data-pw-btn-touch]:not([disabled]):active { background-image: linear-gradient(color-mix(in srgb, currentColor 20%, transparent) 0 0) !important; transform: translateY(1px); }' +
  ' [data-pw-btn-touch]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary)); outline-offset: var(--pw-focus-ring-offset, 2px); }' +
  ' @media (prefers-reduced-motion: reduce) { [data-pw-btn-touch]:active { transform: none; } }'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { useSurfaceEvents } from '../../../lib/hooks.js'
import { useSurfaceId } from '../../../lib/hooks.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export const BUTTON_VARIANTS = ['primary', 'secondary', 'accent', 'outline', 'ghost', 'destructive'] as const
export const BUTTON_SIZES = ['small', 'medium', 'large'] as const

export interface ButtonProps {
  readonly label: string
  readonly variant: (typeof BUTTON_VARIANTS)[number]
  readonly size: (typeof BUTTON_SIZES)[number]
  /** An address: absolute, relative (`/menu`, `#/dish`), `mailto:`/`tel:`, or "" for none. */
  readonly href?: string
  /**
   * This button names the page the visitor is on (a pill nav item): it
   * carries aria-current="page". No visual change — the variant draws it.
   */
  readonly current?: boolean
  /**
   * Same rule as the link: unset, an external absolute http(s) address opens in
   * a new tab; internal addresses, `#`, mailto: and tel: stay in this one.
   */
  readonly target?: '_self' | '_blank'
  readonly disabled: boolean
  readonly fullWidth: boolean
  readonly icon?: string
  readonly iconPosition?: 'left' | 'right'
  /**
   * The action this button started is running ("{{state.saving}}"): a spinner
   * covers the label, the button says aria-busy and ignores clicks, and its
   * width stays what the label made it.
   */
  readonly loading?: boolean
  /** The button's accessible name while it loads ("Saving…"), written by the app. */
  readonly loadingLabel?: string
  /**
   * The button's accessible name when the visible label does not say it all:
   * an icon-only button ("Sepete ekle" for a cart icon), or one of many
   * identical labels ("Seç" in every row → "Seç: Pazartesi"). It should
   * contain the visible label, if there is one (WCAG 2.5.3).
   */
  readonly ariaLabel?: string
}

/**
 * The loading spinner sits over the label, which stays in place (transparent)
 * so the button keeps its width and its name. Reduced motion slows the turn to
 * a still ring.
 */
export const BUTTON_LOADING_CSS =
  '@keyframes pw-btn-spin{to{transform:rotate(360deg)}}' +
  ' [data-pw-btn-spinner]{position:absolute;inset:0;margin:auto;width:1em;height:1em;border-radius:50%;border:2px solid color-mix(in srgb, currentColor 35%, transparent);border-top-color:currentColor;animation:pw-btn-spin .8s linear infinite;box-sizing:border-box}' +
  ' @media (prefers-reduced-motion: reduce){[data-pw-btn-spinner]{animation-duration:2.4s}}'

/** A truthy flag as a bound prop may carry it: true or "true". */
function flagOf(v: unknown): boolean {
  return v === true || v === 'true'
}

// ============================================================
// DEFINITION
// ============================================================

export const buttonDefinition: BlockDefinition = {
  type: 'button',
  name: 'Button',
  category: 'control',
  icon: '⊡',
  defaultProps: {
    label: '',
    variant: 'primary',
    size: 'medium',
  },
  defaultLayout: { span: { xs: 2, sm: 4, md: 3, lg: 3 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

/**
 * Where a button's `href` opens. An explicit `target` wins. Unset, an
 * absolute http(s) address on ANOTHER origin opens in a new tab — the same
 * rule the link block applies to external addresses; a relative address, `#`,
 * a same-origin address, `mailto:` and `tel:` stay in this tab.
 */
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

/** The destructive label: the theme's on-error ink, else black/white by the error fill. */
export const DESTRUCTIVE_INK = inkOn('var(--pw-color-error)', '--pw-color-on-error')

export const ButtonBlock: BlockComponent = ({ props, block, context }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()

  // Button variants use CSS custom properties instead of dark/light hardcoded values
  const variantStyles: Record<string, React.CSSProperties> = {
    primary: {
      backgroundColor: 'var(--pw-color-primary)',
      color: 'var(--pw-color-text-on-primary)',
      border: 'none',
      boxShadow: 'var(--pw-shadow-button, none)',
    },
    secondary: {
      backgroundColor: 'var(--pw-color-card)',
      color: 'var(--pw-color-text)',
      border: '1px solid var(--pw-color-border)',
    },
    accent: {
      backgroundColor: 'var(--pw-color-accent)',
      // The ink on an ACCENT fill is the accent's own pair. contracts derives
      // --pw-color-on-accent (and a host may set it via styleVariables);
      // text-on-primary is paired with the primary fill and only read on the
      // accent by coincidence. Same chain as avatar's accent tone.
      color: 'var(--pw-color-on-accent, var(--pw-color-text-on-primary))',
      border: 'none',
      boxShadow: 'var(--pw-shadow-button, none)',
    },
    outline: {
      backgroundColor: 'transparent',
      color: 'var(--pw-color-primary-ink, #18181b)',
      border: 'var(--pw-border-width) var(--pw-border-style) var(--pw-color-primary)',
    },
    ghost: {
      backgroundColor: 'transparent',
      color: 'var(--pw-color-primary-ink, #18181b)',
      border: 'none',
    },
    destructive: {
      backgroundColor: 'var(--pw-color-error)',
      // Ink by ITS ground, not the brand's: text-on-primary is chosen
      // for the brand and can fall under 3:1 on a mid-tone error red. `--pw-color-on-error` wins when a theme sets it; otherwise
      // black or white by the error colour's own luminance (≥ 4.58:1).
      color: DESTRUCTIVE_INK,
      border: 'none',
    },
  }

  const sizeStyles: Record<string, React.CSSProperties> = {
    small: { padding: '6px 12px', fontSize: 'var(--pw-font-size-sm)' },
    medium: { padding: '10px 16px', fontSize: 'var(--pw-font-size-sm)' },
    large: { padding: '12px 24px', fontSize: 'var(--pw-font-size-base)' },
  }

  const p = props as unknown as ButtonProps
  const variant = p.variant
  const size = p.size
  const loading = flagOf(p.loading)
  const disabled = p.disabled
  const iconName = p.icon
  const iconPosition = p.iconPosition ?? 'left'
  const target = p.target

  const style: React.CSSProperties = {
    ...(variantStyles[variant] ?? variantStyles.primary),
    ...(sizeStyles[size] ?? sizeStyles.medium),
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))',
    cursor: disabled ? 'not-allowed' : loading ? 'progress' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    width: p.fullWidth ? '100%' : undefined,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    // Label weight follows the theme's heading voice: a fixed 500
    // ignored `headingWeight` 400–800 and made every theme's controls look alike.
    fontWeight: 'var(--pw-font-weight-heading, 600)',
    // A <button> does not inherit the page font: the UA sheet gives it its own
    // (Arial on Windows), so a serif theme drew serif headings and Arial
    // buttons. bottom-bar and navbar already did this.
    fontFamily: 'inherit',
    // A label wraps only when it is wider than the room the button has (see
    // BUTTON_TOUCH_CSS): a short one keeps one line, as its wrapper keeps the
    // content width; a long word breaks anywhere rather than overflow, and
    // the button grows taller (no fixed height to clip it).
    maxWidth: '100%',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
    textAlign: 'center',
    // Motion tokens: colour changes at the theme's normal pace, a press
    // or lift springs on its bounce easing — a lively theme moves like one, and
    // a theme with zero durations does not move at all.
    transition: `${transitionOf(['background-color', 'color', 'border-color', 'box-shadow', 'opacity'], MOTION.normal)}, transform ${MOTION.spring}`,
    // Layer 4: block-level style overrides
    ...block.style,
  }

  // "" and a bare "#" are NO address: a CTA left without a route (an empty
  // state's button wired by a behavior) stays a <button> that navigates
  // nowhere — "#" would jump to the app's first page in a hash-routed app.
  const ownHref = ((): string | undefined => {
    const h = safeHref(typeof p.href === 'string' ? p.href : undefined)
    return h === '#' ? undefined : h
  })()
  // A loading button is busy, not a way out: it renders as a <button>.
  const resolvedHref = disabled || loading ? undefined : ownHref

  // Whether the address opens in a new tab compares it with the page's own
  // origin, which only a browser knows: render is pure (a pre-rendered page
  // hydrates without a mismatch), so the first frame takes the explicit
  // `target` alone and the origin check runs after mount.
  const [newTab, setNewTab] = React.useState(target === '_blank')
  React.useEffect(() => {
    setNewTab(resolvedHref ? buttonOpensNewTab(resolvedHref, target) : false)
  }, [resolvedHref, target])

  const handleClick = (): void => {
    if (disabled || loading) return
    const href = ownHref
    // Real navigation is a SIDE-EFFECT: only perform it in live mode. In inert
    // (editor/preview) renders we skip it so the surface doesn't actually
    // navigate — but we STILL emit the click event below so the host gets
    // feedback (notification semantics).
    if (href && context.interactionMode !== 'inert' && typeof window !== 'undefined') {
      if (buttonOpensNewTab(href, target)) {
        window.open(href, '_blank', 'noopener,noreferrer')
      } else {
        window.location.href = href
      }
      return
    }
    // Canonical path: emit structured block event via SurfaceEventBus.
    emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id })
  }

  // Unset means hidden: a "Button" placeholder reached visitors.
  const label = safeRenderValue(p.label)
  if (!label && !iconName) return null
  // A Turkish label carries its syllable breaks, so a long word wraps at one.
  const shownLabel = turkishSoftHyphens(label, context.locale)

  const iconEl = iconName ? (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{
        __html: (
          iconOf(iconName, context.icons) ??
          ICON_PATHS.circle ?? ['<circle cx="12" cy="12" r="10"/>']
        ).join(''),
      }}
    />
  ) : null

  const ariaCurrent = p.current === true || (p.current as unknown) === 'true' ? 'page' : undefined

  // While loading the label and icon stay in place, transparent, so the width
  // does not jump; the spinner is drawn over them. The accessible name is the
  // app's loadingLabel when it wrote one, else the label itself.
  const loadingLabel = loading ? safeRenderValue(p.loadingLabel) : ''
  // AN ICON-ONLY BUTTON ALWAYS HAS A NAME (an icon-only button was
  // announced as "button"). The app's ariaLabel; else, with no label at all,
  // the icon's own name ("shopping-cart" → "shopping cart") as a last resort —
  // a word in the pack's language, so the knowledge tells builders to write
  // ariaLabel for every icon-only button.
  const ariaLabel = safeRenderValue(p.ariaLabel)
  const accessibleName = loadingLabel || ariaLabel || (!label && typeof iconName === 'string' && iconName ? iconName.replace(/[-_]+/g, ' ') : '')
  const content = loading ? (
    <>
      <span data-pw-btn-content="" style={{ display: 'inline-flex', alignItems: 'center', gap: 'inherit', opacity: 0 }}>
        {iconEl && iconPosition !== 'right' && iconEl}
        {shownLabel}
        {iconEl && iconPosition === 'right' && iconEl}
      </span>
      <span data-pw-btn-spinner="" aria-hidden="true" />
    </>
  ) : (
    <>
      {iconEl && iconPosition !== 'right' && iconEl}
      {shownLabel}
      {iconEl && iconPosition === 'right' && iconEl}
    </>
  )

  // A BUTTON WITH AN ADDRESS IS A LINK. It renders <a href> in the button's
  // look, so the browser offers "open in new tab", middle-click and the link
  // context menu, and a screen reader announces a link — a <button> that
  // navigated by script was none of these. Live mode navigates natively; the
  // inert (editor/preview) render cancels the navigation and still emits the
  // click, as before. Without an address (or disabled — an <a> cannot be) it
  // stays a <button>, and its click still runs the block's behaviours.
  if (resolvedHref) {
    return (
      <>
      <style>{HIT_AREA_CSS + BUTTON_TOUCH_CSS + BUTTON_STATE_CSS}</style>
      <a
        data-pw-hit=""
        data-pw-btn-touch=""
        id={block.id}
        data-block-id={block.id}
        data-block-type="button"
        href={resolvedHref}
        {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        style={{ textDecoration: 'none', boxSizing: 'border-box', ...style }}
        onClick={(e) => {
          if (context.interactionMode === 'inert') {
            e.preventDefault()
            emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId: block.id, payload: { href: resolvedHref } })
          }
        }}
        aria-current={ariaCurrent}
        aria-label={accessibleName || undefined}
      >
        {iconEl && iconPosition !== 'right' && iconEl}
        {shownLabel}
        {iconEl && iconPosition === 'right' && iconEl}
      </a>
      </>
    )
  }

  return (
    <>
    <style>{HIT_AREA_CSS + BUTTON_TOUCH_CSS + BUTTON_STATE_CSS + (loading ? BUTTON_LOADING_CSS : '')}</style>
    <button
      data-pw-hit=""
      data-pw-btn-touch=""
      // Explicit: inside a <form> a <button> without a type SUBMITS it. A step
      // "Next" button (action: setState step) placed inside a multi-step form
      // would post the record on every step.
      type="button"
      id={block.id}
      data-block-id={block.id}
      style={loading ? { ...style, position: 'relative' } : style}
      disabled={disabled}
      onClick={handleClick}
      data-block-type="button"
      aria-current={ariaCurrent}
      // Busy, not disabled: a disabled button drops the keyboard focus the
      // visitor just used to press it.
      aria-busy={loading || undefined}
      aria-disabled={loading && !disabled ? true : undefined}
      aria-label={accessibleName || undefined}
    >
      {content}
    </button>
    </>
  )
}

// This block's width is its content: in a flex row it must not take an equal
// share. Declared here, applied by the runtime (>= 4.3).
// `Object.assign` rather than a property assignment so the pack compiles against
// runtime type versions that predate `BlockComponent.sizing`.
Object.assign(ButtonBlock, { sizing: 'intrinsic' })
