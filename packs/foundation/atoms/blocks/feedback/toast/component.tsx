import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { MOTION, safeRenderValue, ICON_PATHS, iconOf, PRESS_CSS } from '../../../lib/_shared-utils.js'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { useSurfaceEvents, useSurfaceId } from '../../../lib/hooks.js'
import { SurfaceEventContext } from '../../../lib/surface-event-context.js'
import { messageOf, useAppMessages } from '@pwfabric/runtime'

/**
 * Dismiss is drawn 20px; at phone width or on a coarse pointer it is a REAL
 * 44×44 box (R3 measures the box). Negative margins eat the toast's own padding
 * so the toast does not grow taller for it.
 */
const TOAST_TOUCH_CSS =
  '[data-pw-toast-x] { min-width: 24px; min-height: 24px; }' +
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-toast-x] {' +
  ' width: 44px !important; height: 44px !important; margin: -12px -12px -12px 0 !important; } }'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export const TOAST_VARIANTS = ['success', 'info', 'warning', 'error'] as const
export type ToastVariant = (typeof TOAST_VARIANTS)[number]

export interface ToastProps {
  readonly variant: ToastVariant
  readonly title: string
  readonly message: string
  readonly dismissible: boolean
  /** A leading icon (ICON_PATHS key). Empty: the variant's own. */
  readonly icon: string
  /** `inline` (default): the in-flow banner. `region`: a fixed stack that shows posted toasts. */
  readonly mode?: ToastMode
  /** Region: the page state the region reads posts from (a list, or one object). */
  readonly toasts?: unknown
  /** Region: the corner (or edge centre) the stack sits at. */
  readonly position?: ToastPosition
  /** Region: how long a toast stays, in ms (twice this with an action; errors stay). */
  readonly duration?: number
  /** Region: the most toasts shown at once; the oldest leaves first. */
  readonly max?: number
}

export const TOAST_MODES = ['inline', 'region'] as const
export type ToastMode = (typeof TOAST_MODES)[number]
export const TOAST_POSITIONS = ['bottom-end', 'bottom-start', 'bottom-center', 'top-end', 'top-start', 'top-center'] as const
export type ToastPosition = (typeof TOAST_POSITIONS)[number]

/** The surface event any block (of any pack) sends to post a toast to the page's region. */
export const TOAST_SHOW_EVENT = 'toast:show'

/**
 * One post, from a `toast:show` payload or an item of the bound `toasts`
 * state. Every word in it is the poster's.
 */
export interface ToastPost {
  readonly message?: string
  readonly title?: string
  readonly tone?: ToastVariant
  /** The action button's words; no button without them. */
  readonly actionLabel?: string
  /** A surface action (or a list) the action button runs: sent as `toast:action`'s `payload.action`. */
  readonly action?: unknown
  /** ms this toast stays; `0` keeps it until closed. Absent: the region's rule. */
  readonly duration?: number
  /** Names the toast in `toast:action` / `toast:dismiss` (`toastId`). */
  readonly id?: string | number
}

// ============================================================
// DEFINITION
// ============================================================

export const toastDefinition: BlockDefinition = {
  type: 'toast',
  name: 'Toast',
  category: 'feedback',
  icon: '◧',
  defaultProps: {
    variant: 'info',
    title: '',
    message: '',
    dismissible: true,
    icon: '',
    mode: 'inline',
    toasts: [],
    position: 'bottom-end',
    duration: 5000,
    max: 5,
  },
  defaultLayout: { span: { xs: 4, sm: 6, md: 6, lg: 6 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

const VARIANT_TOKEN: Record<string, string> = {
  success: 'var(--pw-color-success, #16a34a)',
  info: 'var(--pw-color-info, #2563eb)',
  warning: 'var(--pw-color-warning, #d97706)',
  error: 'var(--pw-color-error, #dc2626)',
}

const DEFAULT_ICON: Record<string, string> = {
  success: 'check',
  info: 'bell',
  warning: 'bell',
  error: 'x',
}

/**
 * `ICON_PATHS` is keyed by `string`, so every lookup is `readonly string[] |
 * undefined` — falling back to another key of the same table proved nothing,
 * because that read is equally indefinite. The last resort is a named value:
 * the same geometry the generated `circle` entry carries, so an icon name that
 * is absent from the table still renders a glyph rather than throwing on
 * `.join`.
 */
const FALLBACK_ICON_PATHS: readonly string[] = ['<circle cx="12" cy="12" r="10"/>']

const TOAST_KEYFRAMES = '@keyframes pw-toast-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}'

/** `mode: "region"` draws the stack; anything else, the banner exactly as before. */
export const ToastBlock: BlockComponent = (args) =>
  (args.props as { mode?: unknown }).mode === 'region' ? <ToastRegion {...args} /> : <ToastBanner {...args} />

const ToastBanner: BlockComponent = ({ props, block, context }) => {
  const appWords = useAppMessages()
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  const [visible, setVisible] = React.useState(true)

  const p = props as unknown as ToastProps
  const variant = p.variant
  const title = p.title
  const message = p.message
  const dismissible = p.dismissible
  const iconName = (p.icon || DEFAULT_ICON[variant]) ?? 'bell'

  const token = VARIANT_TOKEN[variant] ?? VARIANT_TOKEN.info
  const iconPaths = iconOf(iconName, context.icons) ?? ICON_PATHS.bell ?? FALLBACK_ICON_PATHS

  // Unset means hidden: a "Notification" placeholder reached visitors.
  if (!visible || (!title && !message)) return null

  const handleDismiss = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation()
    // emit is a pure notification and always fires; the real visual removal is
    // gated so an inert (editor/preview) render keeps the banner in place.
    emit({
      type: SURFACE_EVENTS.BLOCK_CLICK,
      surfaceId,
      blockId: block.id,
      payload: { action: 'dismiss' },
    })
    if (context.interactionMode !== 'inert') setVisible(false)
  }

  return (
    <div
      id={block.id}
      data-block-id={block.id}
      data-block-type="toast"
      role={variant === 'error' ? 'alert' : 'status'}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '12px',
        position: 'relative',
        zIndex: 'var(--pw-z-toast)',
        overflow: 'hidden',
        padding: '12px 14px 12px 16px',
        borderRadius: 'var(--pw-border-radius, 8px)',
        border: `1px solid color-mix(in srgb, ${token} 30%, var(--pw-color-border, #e4e4e7))`,
        borderLeft: `4px solid ${token}`,
        backgroundColor: `color-mix(in srgb, ${token} 10%, var(--pw-color-card, #ffffff))`,
        color: 'var(--pw-color-text-on-card, var(--pw-color-text, #09090b))',
        // Entrance on the theme's motion tokens: slow + bounce — a lively
        // theme's toast springs in, a zero-duration theme's simply appears,
        // and the runtime's reduced-motion gate cuts it to nothing.
        animation: `pw-toast-in ${MOTION.enter} both`,
        ...block.style,
      }}
    >
      <style>{PRESS_CSS + TOAST_KEYFRAMES + (dismissible ? TOAST_TOUCH_CSS : '')}</style>
      <svg
        width={18}
        height={18}
        viewBox="0 0 24 24"
        fill="none"
        stroke={token}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ flexShrink: 0, marginTop: '1px' }}
        dangerouslySetInnerHTML={{ __html: iconPaths.join('') }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        {title ? (
          <div
            style={{
              fontWeight: 600,
              fontSize: 'var(--pw-font-size-sm, 14px)',
              color: 'var(--pw-color-text-on-card, var(--pw-color-text, #09090b))',
              marginBottom: '2px',
            }}
          >
            {safeRenderValue(title)}
          </div>
        ) : null}
        <div
          style={{
            fontSize: 'var(--pw-font-size-sm, 14px)',
            color: 'color-mix(in srgb, var(--pw-color-text-on-card, var(--pw-color-text, #09090b)) 80%, transparent)',
            lineHeight: 1.4,
          }}
        >
          {safeRenderValue(message)}
        </div>
      </div>
      {dismissible ? (
        <button data-pw-press=""
          type="button"
          aria-label={messageOf(appWords, 'ui.dismiss', '')}
          data-pw-toast-x=""
          onClick={handleDismiss}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            width: '20px',
            height: '20px',
            padding: 0,
            border: 'none',
            background: 'transparent',
            color: 'color-mix(in srgb, var(--pw-color-text-on-card, var(--pw-color-text, #09090b)) 80%, transparent)',
            cursor: 'pointer',
            borderRadius: 'var(--pw-border-radius-sm, 6px)',
            lineHeight: 0,
          }}
        >
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: (ICON_PATHS.x ?? []).join('') }}
          />
        </button>
      ) : null}
    </div>
  )
}

// ============================================================
// REGION — a fixed stack the page and other blocks post toasts to
// ============================================================

/** A toast on screen: the post read, with the id it is reported by. */
interface ShownToast {
  readonly key: number
  readonly toastId: string | number
  readonly message: string
  readonly title: string
  readonly tone: ToastVariant
  readonly actionLabel: string
  readonly action: unknown
  /** ms it stays; `0`: until closed. */
  readonly stay: number
}

const POSITION_STYLE: Record<ToastPosition, React.CSSProperties> = {
  'bottom-end': { insetBlockEnd: '16px', insetInlineEnd: '16px', alignItems: 'flex-end' },
  'bottom-start': { insetBlockEnd: '16px', insetInlineStart: '16px', alignItems: 'flex-start' },
  'bottom-center': { insetBlockEnd: '16px', insetInlineStart: '50%', transform: 'translateX(-50%)', alignItems: 'center' },
  'top-end': { insetBlockStart: '16px', insetInlineEnd: '16px', alignItems: 'flex-end' },
  'top-start': { insetBlockStart: '16px', insetInlineStart: '16px', alignItems: 'flex-start' },
  'top-center': { insetBlockStart: '16px', insetInlineStart: '50%', transform: 'translateX(-50%)', alignItems: 'center' },
}

/**
 * The region's own CSS. The entrance follows the theme's motion tokens like
 * the banner's; a visitor who asks for reduced motion gets none.
 */
const REGION_CSS =
  TOAST_KEYFRAMES +
  PRESS_CSS +
  TOAST_TOUCH_CSS +
  '[data-pw-toast-item]{animation:pw-toast-in ' + MOTION.enter + ' both}' +
  '@media (prefers-reduced-motion: reduce){[data-pw-toast-item]{animation:none !important}}' +
  '[data-pw-toast-act]:focus-visible,[data-pw-toast-x]:focus-visible{outline:2px solid var(--pw-color-focus, var(--pw-color-primary, #2563eb));outline-offset:2px}'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const wordOf = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

const ToastRegion: BlockComponent = ({ props, block }) => {
  const appWords = useAppMessages()
  const bus = React.useContext(SurfaceEventContext)
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  const p = props as unknown as ToastProps

  const position: ToastPosition = (TOAST_POSITIONS as readonly string[]).includes(p.position as string)
    ? (p.position as ToastPosition)
    : 'bottom-end'
  const duration = typeof p.duration === 'number' && p.duration >= 0 ? p.duration : 5000
  const max = typeof p.max === 'number' && p.max >= 1 ? Math.floor(p.max) : 5

  const [shown, setShown] = React.useState<readonly ShownToast[]>([])
  const [hovered, setHovered] = React.useState(false)
  const [focusIn, setFocusIn] = React.useState(false)
  const nextKey = React.useRef(0)

  // Read each time a post arrives: the region's rules as they are now.
  const rules = React.useRef({ duration, max })
  rules.current = { duration, max }

  // `withAction`: only a post that block code sends (`toast:show`) may carry
  // an action. A toast read through the bindable `toasts` prop is data (a
  // source anyone can write to may be bound there): its `action` is dropped,
  // and its button sends only `toastId`, so a behaviour the author wrote on
  // `toast:action` decides what runs. Data never makes the app act.
  const show = React.useCallback((raw: unknown, withAction = false): void => {
    if (!isRecord(raw)) return
    const message = wordOf(raw['message'])
    const title = wordOf(raw['title'])
    // A post with no words draws nothing: the block writes none of its own.
    if (!message && !title) return
    const tone: ToastVariant = (TOAST_VARIANTS as readonly string[]).includes(raw['tone'] as string) ? (raw['tone'] as ToastVariant) : 'info'
    const actionLabel = wordOf(raw['actionLabel'])
    const own = raw['duration']
    const stay =
      typeof own === 'number' && own >= 0
        ? own
        : tone === 'error'
          ? 0
          : actionLabel
            ? rules.current.duration * 2
            : rules.current.duration
    const key = ++nextKey.current
    const id = raw['id']
    const toast: ShownToast = {
      key,
      toastId: typeof id === 'string' || typeof id === 'number' ? id : `${block.id}-${key}`,
      message,
      title,
      tone,
      actionLabel,
      action: withAction ? raw['action'] : undefined,
      stay,
    }
    setShown((list) => [...list, toast].slice(-rules.current.max))
  }, [block.id])

  // POSTING BY EVENT: any block on the page sends `toast:show`.
  React.useEffect(() => {
    if (!bus) return undefined
    return bus.on(TOAST_SHOW_EVENT, (event) => show(event.payload, true))
  }, [bus, show])

  // POSTING BY STATE: `toasts` bound to a page state key. A list (filled by
  // `addToState`) shows each item appended since the last render, once; an
  // object (written by `setState`) shows when it changes.
  const taken = React.useRef<{ count: number; last: string }>({ count: 0, last: '' })
  const posted = p.toasts
  React.useEffect(() => {
    if (Array.isArray(posted)) {
      const seen = taken.current
      // A list emptied or shortened starts over from its new end.
      if (posted.length < seen.count) seen.count = posted.length
      const fresh = posted.slice(seen.count)
      seen.count = posted.length
      fresh.forEach((item) => show(item))
    } else if (isRecord(posted)) {
      const key = JSON.stringify(posted)
      if (key !== taken.current.last) {
        taken.current.last = key
        show(posted)
      }
    }
  }, [posted, show])

  const remove = React.useCallback((key: number): void => setShown((list) => list.filter((t) => t.key !== key)), [])

  const close = (t: ShownToast): void => {
    emit({ type: 'toast:dismiss', surfaceId, blockId: block.id, payload: { toastId: t.toastId } })
    remove(t.key)
  }

  const act = (t: ShownToast): void => {
    emit({
      type: 'toast:action',
      surfaceId,
      blockId: block.id,
      payload: t.action === undefined ? { toastId: t.toastId } : { action: t.action, toastId: t.toastId },
    })
    remove(t.key)
  }

  const label = messageOf(appWords, 'ui.notifications', '')
  const dismissLabel = messageOf(appWords, 'ui.dismiss', '')

  return (
    <section
      id={block.id}
      data-block-id={block.id}
      data-block-type="toast"
      data-pw-toast-region=""
      {...(label ? { 'aria-label': label } : {})}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocusIn(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false)
      }}
      style={{
        position: 'fixed',
        zIndex: 'var(--pw-z-toast)',
        display: 'flex',
        flexDirection: 'column',
        width: 'min(360px, calc(100vw - 32px))',
        pointerEvents: 'none',
        ...POSITION_STYLE[position],
        ...block.style,
      }}
    >
      {shown.length > 0 ? <style>{REGION_CSS}</style> : null}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}
      >
        {shown.map((t) => (
          <RegionToast
            key={t.key}
            toast={t}
            paused={hovered || focusIn}
            dismissLabel={dismissLabel}
            onExpire={remove}
            onClose={close}
            onAct={act}
          />
        ))}
      </div>
    </section>
  )
}

interface RegionToastProps {
  readonly toast: ShownToast
  readonly paused: boolean
  readonly dismissLabel: string
  readonly onExpire: (key: number) => void
  readonly onClose: (t: ShownToast) => void
  readonly onAct: (t: ShownToast) => void
}

function RegionToast({ toast: t, paused, dismissLabel, onExpire, onClose, onAct }: RegionToastProps): React.ReactElement {
  // The time left, kept across pauses: hovering or focusing the stack stops
  // every toast's clock, leaving resumes it where it stopped.
  const left = React.useRef(t.stay)
  React.useEffect(() => {
    if (t.stay === 0 || paused) return undefined
    const started = Date.now()
    const timer = setTimeout(() => onExpire(t.key), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (Date.now() - started))
    }
  }, [paused, t.stay, t.key, onExpire])

  const token = VARIANT_TOKEN[t.tone] ?? VARIANT_TOKEN.info
  const iconPaths = ICON_PATHS[DEFAULT_ICON[t.tone] ?? 'bell'] ?? FALLBACK_ICON_PATHS
  const ink = 'var(--pw-color-text-on-card, var(--pw-color-text, #09090b))'

  return (
    <div
      data-pw-toast-item=""
      data-tone={t.tone}
      {...(t.tone === 'error' ? { role: 'alert' } : {})}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose(t)
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '12px',
        width: '100%',
        boxSizing: 'border-box',
        pointerEvents: 'auto',
        padding: '12px 14px 12px 16px',
        borderRadius: 'var(--pw-border-radius, 8px)',
        border: `1px solid color-mix(in srgb, ${token} 30%, var(--pw-color-border, #e4e4e7))`,
        borderLeft: `4px solid ${token}`,
        backgroundColor: `color-mix(in srgb, ${token} 10%, var(--pw-color-card, #ffffff))`,
        boxShadow: 'var(--pw-shadow-lg, 0 8px 24px rgba(0,0,0,.12))',
        color: ink,
      }}
    >
      <svg
        width={18}
        height={18}
        viewBox="0 0 24 24"
        fill="none"
        stroke={token}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ flexShrink: 0, marginTop: '1px' }}
        dangerouslySetInnerHTML={{ __html: iconPaths.join('') }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        {t.title ? (
          <div style={{ fontWeight: 600, fontSize: 'var(--pw-font-size-sm, 14px)', marginBottom: '2px' }}>{t.title}</div>
        ) : null}
        {t.message ? (
          <div
            data-pw-toast-message=""
            style={{ fontSize: 'var(--pw-font-size-sm, 14px)', lineHeight: 1.4, color: `color-mix(in srgb, ${ink} 80%, transparent)` }}
          >
            {t.message}
          </div>
        ) : null}
      </div>
      {t.actionLabel ? (
        <button
          data-pw-press=""
          data-pw-toast-act=""
          type="button"
          onClick={() => onAct(t)}
          style={{
            flexShrink: 0,
            alignSelf: 'center',
            minHeight: '24px',
            padding: '2px 8px',
            border: 'none',
            background: 'transparent',
            color: token,
            fontWeight: 600,
            fontSize: 'var(--pw-font-size-sm, 14px)',
            cursor: 'pointer',
            borderRadius: 'var(--pw-border-radius-sm, 6px)',
          }}
        >
          {t.actionLabel}
        </button>
      ) : null}
      <button
        data-pw-press=""
        type="button"
        aria-label={dismissLabel}
        data-pw-toast-x=""
        onClick={() => onClose(t)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          width: '20px',
          height: '20px',
          padding: 0,
          border: 'none',
          background: 'transparent',
          color: `color-mix(in srgb, ${ink} 80%, transparent)`,
          cursor: 'pointer',
          borderRadius: 'var(--pw-border-radius-sm, 6px)',
          lineHeight: 0,
        }}
      >
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: (ICON_PATHS.x ?? []).join('') }}
        />
      </button>
    </div>
  )
}
