/**
 * The account control a published app's SHELL wears — one implementation for
 * `navbar`, `bottom-bar` and `app-rail`.
 *
 * WHY IT LIVES IN THE SHELL. Sign-in, the session
 * pill and sign-out used to be DOM overlays the runner drew on top of the app:
 * the pill (fixed, bottom-right) covered the bottom bar's last tab, and the
 * navbar "avatar" was a bare <span> — no menu, no profile, no way out. The
 * account is part of the app's chrome, so it is drawn by the chrome, with the
 * same appearance tokens as everything around it.
 *
 * THE CONTRACT (shared with the runner and the catalogue). The runner injects
 * an `account` prop into whichever shell block the app declares, and handles
 * two actions that leave through the block's ordinary event channel — the same
 * `payload.action` path `pagination`/`segmented-control` use:
 *
 *     { type: 'auth:signIn' }     { type: 'auth:signOut' }
 *
 * Neither is a renderer `SurfaceAction`, so the renderer's dispatcher lets them
 * through untouched and they reach the host's `onEvent`, which is the runner.
 *
 * ONE COMPONENT, not three, because the part that is easy to get wrong — the
 * WAI-ARIA menu-button pattern (aria-haspopup/expanded, arrow keys, Escape
 * returning focus, outside-press dismissal) — must behave the same in every
 * shell. Each block only decides what its TRIGGER looks like.
 *
 * Not exported from the public barrel — internal to blocks/ only.
 */

import * as React from 'react'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { useSurfaceEvents, useSurfaceId } from './hooks.js'
import { useAppMessage } from '@pwfabric/runtime'
import { safeHref, safeRenderValue } from './_shared-utils.js'

// ============================================================
// THE ACCOUNT PROP
// ============================================================

export interface AccountLink {
  readonly label: string
  readonly href: string
}

export interface AccountInfo {
  readonly state: 'signed-in' | 'signed-out'
  /** Display name — falls back to `email`. */
  readonly name?: string
  readonly email?: string
  readonly avatarSrc?: string
  /** App route of the profile page, already rewritten by the runner. */
  readonly profileHref?: string
  /** Localised label of the Profile entry — default "Profile". */
  readonly profileLabel?: string
  /** Extra menu entries, listed after Profile. */
  readonly links?: readonly AccountLink[]
  readonly signInLabel?: string
  readonly signOutLabel?: string
}

export const ACCOUNT_SIGN_IN = 'auth:signIn' as const
export const ACCOUNT_SIGN_OUT = 'auth:signOut' as const

const ACCOUNT_STRINGS = ['name', 'email', 'avatarSrc', 'profileHref', 'profileLabel', 'signInLabel', 'signOutLabel'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The prop as it arrives — checked, never trusted. A malformed value (a
 * binding that has not resolved yet, a hand-edited receipt) renders as "no
 * account" rather than taking the shell down. Only the members above are
 * kept; each optional member, when present, must be a string (`links`: a list
 * of `{ label, href }` strings).
 */
export function readAccount(value: unknown): AccountInfo | undefined {
  if (!isRecord(value)) return undefined
  const state = value['state']
  if (state !== 'signed-in' && state !== 'signed-out') return undefined
  const out: Record<string, unknown> = { state }
  for (const key of ACCOUNT_STRINGS) {
    const v = value[key]
    if (v === undefined) continue
    if (typeof v !== 'string') return undefined
    out[key] = v
  }
  const links = value['links']
  if (links !== undefined) {
    if (!Array.isArray(links)) return undefined
    const read: AccountLink[] = []
    for (const l of links) {
      if (!isRecord(l) || typeof l['label'] !== 'string' || typeof l['href'] !== 'string') return undefined
      read.push({ label: l['label'], href: l['href'] })
    }
    out['links'] = read
  }
  return out as unknown as AccountInfo
}

// ============================================================
// HELPERS
// ============================================================

/**
 * Route identity, not string identity. The catalogue writes `/profile/`, the
 * runner rewrites through `router.toHref`, a hand-authored item says
 * `/profile` — all the same destination. Query and anchor are not part of it.
 *
 * A hash route IS the route: in hash mode the runner rewrites `/profile` (and
 * `activeHref` with it) to `#/profile`, so a `#` followed by `/` is read as the
 * path it carries — cutting there left nothing on either side and no item was
 * ever active. A `#` followed by anything else is an in-page anchor and is cut.
 */
export function normalizeHref(href: string | undefined): string | undefined {
  if (typeof href !== 'string') return undefined
  const raw = href.trim()
  const hashAt = raw.indexOf('#')
  const route = hashAt >= 0 && raw.charAt(hashAt + 1) === '/' ? raw.slice(hashAt + 1) : raw
  const path = route.split(/[?#]/)[0] ?? ''
  if (!path) return undefined
  const stripped = path.length > 1 ? path.replace(/\/+$/, '') : path
  return stripped || '/'
}

export function sameRoute(a: string | undefined, b: string | undefined): boolean {
  const na = normalizeHref(a)
  return na !== undefined && na === normalizeHref(b)
}

/**
 * How a navigation item matches the page in view: `exact` (the default) only
 * its own address; `prefix` also every page below it, so a "/guides" item
 * marks its section on "/guides/records". The root `/` is never a prefix of
 * anything (it would mark every page); nor is the app's root under a base
 * path ("/shop/"), when the caller passes it as `root`.
 */
export type RouteMatch = 'exact' | 'prefix'

/**
 * Where the page in view stands to an item: `page` when the item routes to it
 * (the only state that carries aria-current="page"), `section` when the item
 * matches by `prefix` and the page lies below it, else null.
 */
export function routeState(href: string | undefined, activeHref: string | undefined, match?: unknown, root?: string): 'page' | 'section' | null {
  if (sameRoute(href, activeHref)) return 'page'
  if (match !== 'prefix') return null
  const item = normalizeHref(href)
  const page = normalizeHref(activeHref)
  if (item === undefined || page === undefined || item === '/' || item === normalizeHref(root)) return null
  return page.startsWith(`${item}/`) ? 'section' : null
}

export function accountDisplayName(account: AccountInfo): string {
  return account.name?.trim() || account.email?.trim() || ''
}

/**
 * The initials of an account's DISPLAY NAME, or '' when it has none. An
 * account that only has an e-mail address (or whose display name is an
 * address) draws the neutral person glyph instead: letters taken from an
 * address read as somebody's initials, and they are not (HS-6).
 */
export function accountInitials(account: AccountInfo): string {
  const name = account.name?.trim() ?? ''
  if (!name || name.includes('@')) return ''
  return name
    .split(/[\s._-]+/)
    .map((part) => part[0])
    .filter(Boolean)
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

/**
 * The account trigger's accessible name: the app's `ui.account.menu` word with
 * the signed-in name in it. A word that already carries the name (its `{name}`)
 * is used as is; one that does not gets the name after it; no word, the name.
 */
export function accountMenuName(word: string, name: string): string {
  const w = word.trim()
  const n = name.trim()
  if (!w) return n
  if (!n || w.includes(n)) return w
  return `${w}, ${n}`
}

/** The neutral avatar: a head and shoulders, in the avatar's ink. */
function PersonGlyph({ size }: { size: number }): React.ReactElement {
  const s = Math.round(size * 0.6)
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  )
}

/** A tab label has room for one word — the first of the display name. */
export function firstWord(label: string): string {
  return label.split(/\s+/)[0] || label
}

interface BarItem {
  readonly label: string
  readonly href?: string | undefined
  readonly icon?: string | undefined
}

/**
 * Where the account goes in a bar of at most `max` destinations.
 *
 * The account is always the LAST target. If a destination already points at
 * the profile route it is the account's twin — it is removed and its label is
 * kept (it is the app's own, localised word for "Profile"). Otherwise, when the
 * bar is full, the account takes the last slot.
 */
export function placeAccountInBar<T extends BarItem>(
  items: readonly T[],
  account: AccountInfo | undefined,
  max: number
): { items: T[]; accountLabel?: string } {
  if (!account) return { items: items.slice(0, max) }
  const twin =
    account.state === 'signed-in' && account.profileHref
      ? items.findIndex((item) => sameRoute(item.href, account.profileHref))
      : -1
  if (twin >= 0) {
    const rest = items.filter((_, i) => i !== twin)
    const label = items[twin]?.label
    return { items: rest.slice(0, max - 1), ...(label ? { accountLabel: label } : {}) }
  }
  return { items: items.slice(0, max - 1) }
}

/**
 * Publishes a fixed bottom bar's height on the document root while it is
 * mounted AND displayed — `--pw-bottom-bar-height: <n>px` and
 * `data-pw-bottom-bar-height` — so anything the host floats above the page
 * (toasts, a chat launcher) can sit above the bar instead of on it.
 *
 * A shell hides its bar from md up (`layout.hideOn`) and shows a navbar there;
 * the hidden bar stays mounted, so being mounted is not enough. With `ref` (the
 * bar's in-flow wrapper) the variable is set only while that element has
 * client rects — none when it, or a wrapper around it, is `display: none` —
 * and rechecked on every resize, which is when a breakpoint is crossed.
 *
 * `height` is the least the bar is tall. With `barRef` (the fixed bar itself)
 * the real height is measured and published, and returned for the room the
 * page keeps: labels at 200% text make the bar taller.
 */
export function useBottomBarHeightVar(
  least: number,
  active: boolean,
  ref?: React.RefObject<HTMLElement | null>,
  barRef?: React.RefObject<HTMLElement | null>
): number {
  const [measured, setMeasured] = React.useState(0)
  const height = Math.max(least, measured)
  React.useEffect(() => {
    const bar = barRef?.current
    if (!active || !bar || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      // The safe-area inset is the bar's bottom padding; readers add it themselves.
      const inset = parseFloat(getComputedStyle(bar).paddingBottom) || 0
      setMeasured(Math.round(bar.getBoundingClientRect().height - inset))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [active, barRef])
  React.useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const root = document.documentElement
    const value = `${height}px`
    let wrote = false
    const write = () => {
      root.style.setProperty('--pw-bottom-bar-height', value)
      root.setAttribute('data-pw-bottom-bar-height', String(height))
      wrote = true
    }
    const undo = () => {
      // Only undo what this bar wrote — a second bar may have replaced it.
      if (wrote && root.style.getPropertyValue('--pw-bottom-bar-height') === value) {
        root.style.removeProperty('--pw-bottom-bar-height')
        root.removeAttribute('data-pw-bottom-bar-height')
      }
      wrote = false
    }
    if (!ref) {
      write()
      return undo
    }
    const sync = () => {
      const el = ref.current
      const shown = !!el && el.getClientRects().length > 0
      if (shown && !wrote) write()
      else if (!shown && wrote) undo()
    }
    sync()
    window.addEventListener('resize', sync)
    return () => {
      window.removeEventListener('resize', sync)
      undo()
    }
  }, [height, active, ref])
  return height
}

// ============================================================
// ACTIONS
// ============================================================

/**
 * Emits the two auth actions. In an inert (editor/preview) render the click is
 * still reported, but WITHOUT the action — signing someone out of the editor
 * because they clicked a preview is exactly the side-effect `inert` forbids.
 */
function useAccountActions(blockId: string, inert: boolean) {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  return React.useCallback(
    (type: typeof ACCOUNT_SIGN_IN | typeof ACCOUNT_SIGN_OUT) => {
      emit({
        type: SURFACE_EVENTS.BLOCK_CLICK,
        surfaceId,
        blockId,
        payload: inert ? { account: type } : { account: type, action: { type } },
      })
    },
    [emit, surfaceId, blockId, inert]
  )
}

// ============================================================
// AVATAR
// ============================================================

export function AccountAvatar({ account, size }: { account: AccountInfo; size: number }): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: '50%',
        flex: '0 0 auto',
        overflow: 'hidden',
        backgroundColor: 'var(--pw-color-primary)',
        color: 'var(--pw-color-text-on-primary)',
        // Never under 12px: in a 22px bottom-bar avatar 40% was 9px (P-5).
        fontSize: Math.max(12, Math.round(size * 0.4)),
        fontWeight: 600,
        lineHeight: 1,
      }}
    >
      {account.avatarSrc && safeHref(account.avatarSrc) ? (
        <img
          src={safeHref(account.avatarSrc)}
          alt=""
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : (
        accountInitials(account) || <PersonGlyph size={size} />
      )}
    </span>
  )
}

export function AccountGlyph({ kind, size = 16 }: { kind: 'sign-in' | 'sign-out'; size?: number }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: '0 0 auto' }}
    >
      {kind === 'sign-in' ? (
        <>
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
          <polyline points="10 17 15 12 10 7" />
          <line x1="15" y1="12" x2="3" y2="12" />
        </>
      ) : (
        <>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </>
      )}
    </svg>
  )
}

// ============================================================
// THE CONTROL
// ============================================================

/** What a block's trigger receives — spread it onto a <button>. */
export interface AccountTriggerProps {
  readonly ref: React.Ref<HTMLButtonElement>
  readonly type: 'button'
  readonly onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  readonly onKeyDown?: (e: React.KeyboardEvent<HTMLButtonElement>) => void
  readonly 'aria-haspopup'?: 'menu'
  readonly 'aria-expanded'?: boolean
  readonly 'aria-controls'?: string
  readonly 'aria-label': string
  readonly id: string
}

export interface AccountTriggerState {
  readonly account: AccountInfo
  readonly signedIn: boolean
  /** Signed in: the display name. Signed out: the sign-in label. */
  readonly label: string
  readonly open: boolean
}

/**
 * - `popover`: a card anchored to the trigger (`placement` decides the side).
 * - `sheet`: a panel rising from the bottom edge over a scrim — the phone
 *   pattern. A bottom bar's trigger sits at the thumb; a sheet keeps every
 *   entry (profile, extra links AND sign-out) one tap away with 44px targets,
 *   where navigating straight to the profile page would hide sign-out behind
 *   a page the app may not even have.
 */
export type AccountMenuPresentation = 'popover' | 'sheet'
export type AccountMenuPlacement = 'bottom-end' | 'right-end'

export interface AccountControlProps {
  readonly account: AccountInfo
  readonly blockId: string
  readonly inert: boolean
  readonly presentation: AccountMenuPresentation
  readonly placement?: AccountMenuPlacement
  /**
   * The label of a bar tab folded into the account. It wins over
   * `account.profileLabel`: a bottom bar that folded the app's
   * own profile tab into the account passes that tab's (localised) label.
   */
  readonly foldedLabel?: string | undefined
  /** Draws the trigger. Must spread `trigger` onto a <button>. */
  readonly renderTrigger: (trigger: AccountTriggerProps, state: AccountTriggerState) => React.ReactElement
  readonly wrapperStyle?: React.CSSProperties
}

const MENU_TOKENS: React.CSSProperties = {
  // The panel paints CARD, and may be opened from inside a shell that
  // re-pointed the text tokens (a primary-painted navbar sets them to the
  // on-primary ink). Re-point back to the on-card chain with hard fallbacks —
  // the same trap the navbar's own dropdown panels document.
  ['--pw-color-text' as string]: 'var(--pw-color-text-on-card, #09090b)',
  ['--pw-color-text-muted' as string]: 'var(--pw-color-text-muted-on-card, #71717a)',
  color: 'var(--pw-color-text)',
  backgroundColor: 'var(--pw-color-card, #ffffff)',
  border: '1px solid var(--pw-color-border, #e4e4e7)',
  boxShadow: 'var(--pw-shadow-lg, 0 10px 25px rgba(0,0,0,0.15))',
  fontSize: 'var(--pw-font-size-sm, 14px)',
  textAlign: 'left',
}

/**
 * On a phone or touch screen the account trigger ("Sign in", the avatar
 * button) and every menu row are REAL 44px boxes — R3 measures the box; the
 * trigger was 33px tall and a popover row 36px.
 *
 * Both answer the pointer the way every pressable shell control does
 * (`PRESS_CSS`): a faint tint of their own ink on hover — only where a pointer
 * can hover, so a tap leaves no stuck tint — a deeper one while pressed, and the
 * focus ring on keyboard focus. The row a keyboard sits on keeps the hover tint
 * too (the roving focus of the menu-button pattern). The navbar trigger had no
 * hover at all, and the rows painted theirs from mouse events on touch screens.
 */
const ACCOUNT_TINT = 'linear-gradient(color-mix(in srgb, currentColor 10%, transparent) 0 0)'
export const ACCOUNT_CSS =
  '@media (max-width: 640px), (pointer: coarse) {' +
  ' [data-pw-account] > button, [data-pw-account] > a { min-height: 44px; min-width: 44px; justify-content: center; }' +
  ' [data-pw-account] [role="menuitem"] { min-height: 44px !important; } }' +
  ` @media (hover: hover) { [data-pw-account] > button:hover, [data-pw-account] [role="menuitem"]:hover { background-image: ${ACCOUNT_TINT} !important; cursor: pointer; } }` +
  ` [data-pw-account] [role="menuitem"]:focus { background-image: ${ACCOUNT_TINT} !important; }` +
  ' [data-pw-account] > button:active, [data-pw-account] [role="menuitem"]:active { background-image: linear-gradient(color-mix(in srgb, currentColor 18%, transparent) 0 0) !important; }' +
  ' [data-pw-account] > button:focus-visible, [data-pw-account] [role="menuitem"]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary)); outline-offset: var(--pw-focus-ring-offset, 2px); }'

export function AccountControl({
  account,
  blockId,
  inert,
  presentation,
  placement = 'bottom-end',
  foldedLabel,
  renderTrigger,
  wrapperStyle,
}: AccountControlProps): React.ReactElement {
  const dispatch = useAccountActions(blockId, inert)
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  const [open, setOpen] = React.useState(false)
  // React.useId, not a module counter: the build paints the shell and the
  // browser hydrates it, and a counter gives each its own number (the second
  // render of a page, or any other order, drew a different id). useId is the
  // same on both sides, so `aria-labelledby` keeps pointing at the trigger.
  const seq = React.useId()
  // The control's own words are the app's (ui.account.*); an app-given label wins.
  const signInWord = useAppMessage('ui.account.signIn', '')
  const signOutWord = useAppMessage('ui.account.signOut', '')
  const accountWord = useAppMessage('ui.account.name', '')
  const profileWord = useAppMessage('ui.account.profile', '')
  const shownName = account.name?.trim() || account.email?.trim() || accountWord
  // The trigger's name is the app's word AND the signed-in name — on a phone
  // the avatar is all the trigger shows, so this is all it is called. A word
  // that does not place {name} gets the name after it; with no word the name
  // stands alone. Never a built-in (English) fallback: the engine requires the
  // word (declared `when: "account"` in each shell's manifest).
  const menuWord = useAppMessage('ui.account.menu', '', { name: shownName }).trim()
  const menuName = accountMenuName(menuWord, shownName)
  const baseId = `${blockId}-account-${seq}`
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const focusOnOpen = React.useRef<'first' | 'last'>('first')

  const signedIn = account.state === 'signed-in'

  const items = (): HTMLElement[] =>
    panelRef.current ? Array.from(panelRef.current.querySelectorAll<HTMLElement>('[role="menuitem"]')) : []

  const close = React.useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  // Move focus into the menu once it is visible.
  React.useEffect(() => {
    if (!open) return
    const list = items()
    const target = focusOnOpen.current === 'last' ? list[list.length - 1] : list[0]
    target?.focus()
  }, [open])

  // Outside press and Escape. Real document listeners, so only while open.
  React.useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const onPointer = (e: Event): void => {
      const t = e.target as Node | null
      if (t && (rootRef.current?.contains(t) || panelRef.current?.contains(t))) return
      close(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close(true)
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('touchstart', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('touchstart', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  if (!signedIn) {
    const label = account.signInLabel?.trim() || signInWord
    return (
      <div style={{ display: 'inline-flex', ...wrapperStyle }} data-pw-account="signed-out">
        <style>{ACCOUNT_CSS}</style>
        {renderTrigger(
          {
            ref: triggerRef,
            type: 'button',
            id: `${baseId}-trigger`,
            'aria-label': label,
            onClick: () => dispatch(ACCOUNT_SIGN_IN),
          },
          { account, signedIn, label, open: false }
        )}
      </div>
    )
  }

  const displayName = shownName
  const signOutLabel = account.signOutLabel?.trim() || signOutWord
  const profileHref = safeHref(account.profileHref)
  const links = (account.links ?? []).filter((l) => safeHref(l.href))

  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      focusOnOpen.current = e.key === 'ArrowUp' ? 'last' : 'first'
      if (open) {
        const list = items()
        ;(e.key === 'ArrowUp' ? list[list.length - 1] : list[0])?.focus()
      } else {
        setOpen(true)
      }
    }
  }

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const list = items()
    if (list.length === 0) return
    const at = list.indexOf(document.activeElement as HTMLElement)
    let next: number | undefined
    if (e.key === 'ArrowDown') next = (at + 1) % list.length
    else if (e.key === 'ArrowUp') next = (at - 1 + list.length) % list.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = list.length - 1
    else if (e.key === 'Tab') {
      // Tab leaves a menu; it does not walk it.
      close(false)
      return
    }
    if (next !== undefined) {
      e.preventDefault()
      list[next]?.focus()
    }
  }

  const onNavigate = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>): void => {
    if (inert) {
      e.preventDefault()
      emit({ type: SURFACE_EVENTS.BLOCK_CLICK, surfaceId, blockId, payload: { href } })
    }
    close(false)
  }

  const sheet = presentation === 'sheet'
  const itemStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    boxSizing: 'border-box',
    minHeight: sheet ? 44 : 36,
    padding: sheet ? '10px 16px' : '8px 12px',
    border: 'none',
    borderRadius: 'var(--pw-border-radius, 8px)',
    background: 'transparent',
    color: 'var(--pw-color-text)',
    fontFamily: 'inherit',
    fontWeight: 500,
    textDecoration: 'none',
    textAlign: 'left',
    cursor: 'pointer',
  }

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: sheet ? '4px 16px 12px' : '6px 12px 10px' }}>
      <AccountAvatar account={account} size={36} />
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span
          id={`${baseId}-name`}
          style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {safeRenderValue(displayName)}
        </span>
        {account.email && account.email !== displayName && (
          <span
            style={{
              fontSize: 'var(--pw-font-size-xs, 12px)',
              color: 'var(--pw-color-text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {safeRenderValue(account.email)}
          </span>
        )}
      </div>
    </div>
  )

  const menu = (
    <div
      role="menu"
      id={`${baseId}-menu`}
      aria-labelledby={`${baseId}-trigger`}
      onKeyDown={onMenuKeyDown}
      style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      {profileHref && (
        <a
          role="menuitem"
          tabIndex={-1}
          href={profileHref}
          onClick={onNavigate(profileHref)}
          style={itemStyle}
        >
          {foldedLabel?.trim() || account.profileLabel?.trim() || profileWord}
        </a>
      )}
      {links.map((link, i) => {
        const href = safeHref(link.href) as string
        return (
          <a
            key={`${link.label}-${i}`}
            role="menuitem"
            tabIndex={-1}
            href={href}
            onClick={onNavigate(href)}
            style={itemStyle}
          >
            {safeRenderValue(link.label)}
          </a>
        )
      })}
      {(profileHref || links.length > 0) && (
        <div
          role="separator"
          style={{ height: 1, margin: '4px 0', backgroundColor: 'var(--pw-color-border, #e4e4e7)' }}
        />
      )}
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        onClick={() => {
          close(true)
          dispatch(ACCOUNT_SIGN_OUT)
        }}
        style={itemStyle}
      >
        <AccountGlyph kind="sign-out" />
        {signOutLabel}
      </button>
    </div>
  )

  const popoverPosition: React.CSSProperties =
    placement === 'right-end'
      ? { left: 'calc(100% + var(--pw-space-xs, 4px))', bottom: 0 }
      : { right: 0, top: 'calc(100% + var(--pw-space-xs, 4px))' }

  const panel = sheet ? (
    <>
      <div
        aria-hidden="true"
        onClick={() => close(true)}
        style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'color-mix(in srgb, #000 40%, transparent)',
          zIndex: 'var(--pw-z-modal, 500)' as unknown as number,
        }}
      />
      <div
        ref={panelRef}
        data-pw-account-menu="sheet"
        style={{
          ...MENU_TOKENS,
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 'var(--pw-z-modal, 500)' as unknown as number,
          padding: '8px 8px calc(12px + env(safe-area-inset-bottom, 0px))',
          borderRadius: 'var(--pw-border-radius-lg, 12px) var(--pw-border-radius-lg, 12px) 0 0',
          borderBottom: 'none',
          maxHeight: '80vh',
          overflowY: 'auto',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 36,
            height: 4,
            borderRadius: 2,
            margin: '4px auto 12px',
            backgroundColor: 'var(--pw-color-border, #e4e4e7)',
          }}
        />
        {header}
        {menu}
      </div>
    </>
  ) : (
    <div
      ref={panelRef}
      data-pw-account-menu="popover"
      style={{
        ...MENU_TOKENS,
        position: 'absolute',
        ...popoverPosition,
        zIndex: 'var(--pw-z-dropdown, 300)' as unknown as number,
        width: 'max-content',
        minWidth: 220,
        maxWidth: 'min(320px, calc(100vw - 32px))',
        padding: 6,
        borderRadius: 'var(--pw-border-radius-lg, 12px)',
      }}
    >
      {header}
      {menu}
    </div>
  )

  return (
    <div
      ref={rootRef}
      data-pw-account="signed-in"
      style={{ position: 'relative', display: 'inline-flex', ...wrapperStyle }}
    >
      <style>{ACCOUNT_CSS}</style>
      {renderTrigger(
        {
          ref: triggerRef,
          type: 'button',
          id: `${baseId}-trigger`,
          'aria-label': menuName,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          // Only point at the menu while it exists in the DOM.
          ...(open ? { 'aria-controls': `${baseId}-menu` } : {}),
          onClick: () => {
            focusOnOpen.current = 'first'
            setOpen((o) => !o)
          },
          onKeyDown: onTriggerKeyDown,
        },
        { account, signedIn, label: displayName, open }
      )}
      {open && panel}
    </div>
  )
}

/**
 * The shells' shared compact button look for "Sign in" — a bordered ghost
 * button on the shell's own ink, so it reads on a card-painted and a
 * primary-painted bar alike.
 */
export const accountSignInButtonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '6px 14px',
  borderRadius: 'var(--pw-border-radius, 8px)',
  border: '1px solid color-mix(in srgb, currentColor 35%, transparent)',
  background: 'transparent',
  color: 'var(--pw-color-text)',
  fontFamily: 'inherit',
  fontSize: 'var(--pw-font-size-sm, 14px)',
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
}
