import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { useSurfaceEvents, useSurfaceId } from '../../../lib/hooks.js'
import { HIT_AREA_CSS, OVERLAY_DISMISS_EVENT, OVERLAY_OPEN_EVENT, OVERLAY_SCRIM, TRIGGER_VARIANTS, lockBodyScroll, PRESS_CSS } from '../../../lib/_shared-utils.js'
import { useAppMessage } from '@pwfabric/runtime'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/** On a phone or touch screen the trigger and the close button are REAL 44px boxes. */
const MODAL_TOUCH_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-modal-touch] { min-height: 44px; min-width: 44px; } }'

export const MODAL_SIZES = ['sm', 'md', 'lg', 'xl', 'full'] as const
export const MODAL_PRESENTATIONS = ['auto', 'dialog', 'sheet'] as const

/**
 * THE SHEET. On a phone a centred dialog leaves a strip of page above and
 * below and puts its buttons out of the thumb's reach; a sheet rises from the
 * bottom edge, full width (the drawer's `bottom` placement). `auto` is a sheet
 * up to 640px and a centred dialog above; `sheet` is one at every width;
 * `dialog` never. CSS, so the first frame is already right; focus trap,
 * Escape and the scrim are the dialog's own.
 */
const SHEET_RULES = (scope: string): string =>
  `${scope} [data-pw-modal-overlay] { align-items: flex-end !important; }` +
  ` ${scope} [data-pw-modal-dialog] { max-width: none !important; max-height: 90dvh !important; border-radius: var(--pw-border-radius-2xl, 16px) var(--pw-border-radius-2xl, 16px) 0 0 !important; padding-bottom: env(safe-area-inset-bottom, 0px); transform: none !important; }` +
  ` ${scope} [data-pw-modal-overlay][aria-hidden="true"] [data-pw-modal-dialog] { transform: translateY(100%) !important; }`
export const MODAL_SHEET_CSS =
  `@media (max-width: 640px) { ${SHEET_RULES('[data-pw-sheet="auto"]')} }` + ` ${SHEET_RULES('[data-pw-sheet="always"]')}`

export interface ModalProps {
  readonly title?: string
  /** Text of the button that opens the dialog. Falls back to the title; no button without either. */
  readonly triggerLabel?: string
  readonly size: (typeof MODAL_SIZES)[number]
  readonly defaultOpen: boolean
  readonly closeOnOverlayClick: boolean
  readonly closeOnEscape: boolean
  readonly showCloseButton: boolean
  /**
   * Whether the modal draws its own button: "button" (default; its label is
   * triggerLabel, else the title) or "none" (opened by the page only: a bound
   * `open`, `openOnQuery`, `defaultOpen`, or an action writing the state key).
   */
  readonly trigger?: 'button' | 'none'
  /** Look of the built-in trigger button — the same variants as control.button. */
  readonly triggerVariant: 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'destructive' | 'search'
  /** With triggerVariant "search": the shortcut shown in the trigger ("Ctrl K"); it is also its aria-keyshortcuts. */
  readonly triggerShortcut?: string
  /**
   * Open state from the page: bind `"open": "{{state.<key>}}"` and a button
   * elsewhere opens the dialog with `{type:'setState', key, value:true}`; a
   * form's success can close it by writing false. A changed `open` wins over
   * the last click, like toggle's `checked`. A string ("true", "", an
   * unresolved binding) is read here.
   */
  readonly open?: boolean | string
  /** State key the open state is written to on open and close — `{{state.<key>}}` then reads it. */
  readonly stateKey?: string
  /** `auto` (default): a sheet from the bottom edge on a phone, a centred dialog above. */
  readonly presentation?: (typeof MODAL_PRESENTATIONS)[number]
  /**
   * An address parameter that opens the dialog: open while the page address
   * carries it (`openOnQuery: "new"` opens on `?new=1`, any value). Closing
   * removes it from the address (replaceState; the other parameters and the
   * hash stay). Unset, the address plays no part.
   */
  readonly openOnQuery?: string
}

/** Dispatched on window by the runtime (engine 4.2+) on every in-app navigation, detail { href }; popstate covers back and forward. */
export const LOCATION_CHANGE_EVENT = 'pw-locationchange'

/** Whether the page address carries the parameter (any value, also empty). */
export function addressHasParam(key: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return new URLSearchParams(window.location.search).has(key)
  } catch {
    return false
  }
}

/** Takes the parameter out of the address with replaceState; the other parameters, the hash and the history state stay. */
export function removeAddressParam(key: string): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(key)) return
    url.searchParams.delete(key)
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  } catch {
    /* the address stays as it is */
  }
}

// ============================================================
// DEFINITION
// ============================================================

export const modalDefinition: BlockDefinition = {
  type: 'modal',
  name: 'Modal',
  category: 'overlay',
  icon: '◻',
  defaultProps: {
    size: 'md',
    closeOnOverlayClick: true,
    closeOnEscape: true,
    showCloseButton: true,
    triggerVariant: 'primary',
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: true,
}

// ============================================================
// COMPONENT
// ============================================================

/** "Ctrl K" as aria-keyshortcuts writes it: "Control+K". */
function keyShortcutsOf(text: string): string {
  const names: Record<string, string> = { ctrl: 'Control', control: 'Control', cmd: 'Meta', '⌘': 'Meta', meta: 'Meta', alt: 'Alt', option: 'Alt', shift: 'Shift' }
  return text
    .split(/[\s+]+/)
    .filter(Boolean)
    .map((k) => names[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k))
    .join('+')
}

export const ModalBlock: BlockComponent = ({ props, children, block, context }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  // THE OPEN STATE WAS PRIVATE: no
  // action on the page could open the dialog or close it after a save. A bound
  // `open` now drives it; `stateKey` reports the modal's own open/close back.
  const p = props as unknown as ModalProps
  const boundOpen = p.open === undefined || p.open === null || p.open === '' ? undefined : p.open === true || p.open === 'true'
  const [isOpen, setIsOpen] = React.useState(boundOpen ?? p.defaultOpen)
  const lastBoundOpen = React.useRef(boundOpen)
  if (lastBoundOpen.current !== boundOpen) {
    lastBoundOpen.current = boundOpen
    if (boundOpen !== undefined) setIsOpen(boundOpen)
  }
  const stateKey = typeof p.stateKey === 'string' && p.stateKey ? p.stateKey : undefined
  const queryKey = typeof p.openOnQuery === 'string' && p.openOnQuery.trim() ? p.openOnQuery.trim() : undefined
  const isInert = context?.interactionMode === 'inert'

  const title = typeof p.title === 'string' && p.title ? p.title : undefined
  // A modal opened from state (a bound `open`) is opened by a button elsewhere,
  // so its title does not also become a trigger — only an explicit triggerLabel.
  // `trigger: "none"`: the page opens it (a bound `open`, openOnQuery, an
  // action writing the state key), and it draws no button of its own.
  const triggerLabel =
    p.trigger === 'none'
      ? undefined
      : typeof p.triggerLabel === 'string' && p.triggerLabel ? p.triggerLabel : boundOpen === undefined ? title : undefined
  const dialogRef = React.useRef<HTMLDivElement | null>(null)
  const returnFocusRef = React.useRef<HTMLElement | null>(null)
  const size = p.size
  // A full-size dialog already fills the screen: no sheet.
  const sheet = size === 'full' || p.presentation === 'dialog' ? undefined : p.presentation === 'sheet' ? 'always' : 'auto'
  const closeOnOverlayClick = p.closeOnOverlayClick
  const closeOnEscape = p.closeOnEscape
  const showCloseButton = p.showCloseButton
  // The close button's name is the app's word (ui.close).
  const closeName = useAppMessage('ui.close', '')

  const sizeMap: Record<string, string> = {
    sm: '400px',
    md: '500px',
    lg: '700px',
    xl: '900px',
    full: '100%',
  }

  // A BLOCK INSIDE ASKS TO OPEN (`pw:overlay-open`, bubbling): a command
  // palette's shortcut opens the dialog around it, with no state key.
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const openRef = React.useRef<() => void>(() => undefined)
  React.useEffect(() => {
    const root = rootRef.current
    if (!root || isInert) return undefined
    const onOpen = (): void => openRef.current()
    root.addEventListener(OVERLAY_OPEN_EVENT, onOpen)
    return () => root.removeEventListener(OVERLAY_OPEN_EVENT, onOpen)
  }, [isInert])

  const openModal = (): void => {
    returnFocusRef.current = (document.activeElement as HTMLElement | null) ?? null
    setIsOpen(true)
    emit({
      type: SURFACE_EVENTS.BLOCK_CLICK,
      surfaceId,
      blockId: block.id,
      payload: { state: 'open', action: stateKey ? { type: 'setState', key: stateKey, value: true } : 'open' },
    })
  }

  openRef.current = (): void => {
    if (!isOpen) openModal()
  }
  // The address parameter as last seen (openOnQuery, below).
  const lastPresent = React.useRef<boolean | undefined>(undefined)
  const closeModal = React.useCallback((): void => {
    setIsOpen(false)
    if (queryKey) {
      removeAddressParam(queryKey)
      lastPresent.current = false
    }
    emit({
      type: SURFACE_EVENTS.BLOCK_CLICK,
      surfaceId,
      blockId: block.id,
      payload: { state: 'close', action: stateKey ? { type: 'setState', key: stateKey, value: false } : 'close' },
    })
    // Focus goes back where it was when the dialog opened.
    // (restored by the open-state effect below, whichever way the dialog closes)
  }, [emit, surfaceId, block.id, stateKey, queryKey])

  // OPEN WHILE THE ADDRESS CARRIES THE PARAMETER (openOnQuery). Read after the
  // first paint (the static first frame has no address), then followed on
  // back/forward and on in-app navigation. Closing takes the parameter out of
  // the address (closeModal), which fires neither event: no loop.
  // ONLY A CHANGE OF THE ADDRESS moves it (5.3): the watcher ran again
  // whenever `emit` was a new function, found no parameter, and closed a
  // dialog a button had just opened through `open` / `stateKey` (about 5 ms
  // later; pressing again then did nothing). It now acts only when the
  // parameter appears or goes, and reads the latest emit through a ref.
  const emitRef = React.useRef(emit)
  emitRef.current = emit
  React.useEffect(() => {
    if (!queryKey || typeof window === 'undefined') return undefined
    const sync = (): void => {
      const present = addressHasParam(queryKey)
      const before = lastPresent.current
      lastPresent.current = present
      // The first look opens on the parameter only; nothing it did not open is closed.
      if (before === undefined ? !present : before === present) return
      if (present) {
        returnFocusRef.current = returnFocusRef.current ?? ((document.activeElement as HTMLElement | null) ?? null)
      }
      setIsOpen((was) => {
        if (was !== present && stateKey) {
          emitRef.current({
            type: SURFACE_EVENTS.BLOCK_CLICK,
            surfaceId,
            blockId: block.id,
            payload: { state: present ? 'open' : 'close', action: { type: 'setState', key: stateKey, value: present } },
          })
        }
        return present
      })
    }
    sync()
    window.addEventListener('popstate', sync)
    window.addEventListener(LOCATION_CHANGE_EVENT, sync)
    return (): void => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener(LOCATION_CHANGE_EVENT, sync)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, stateKey, surfaceId, block.id])

  // FOCUS GOES BACK TO WHAT OPENED THE DIALOG — however it opened (its own
  // trigger, or a button elsewhere writing `open` through state) and however
  // it closed (Esc, the close button, the scrim, a state write). It returned
  // only when the modal's own trigger had opened it, so Esc from a modal opened
  // by a page button (or holding a command-palette) left focus on <body>.
  const wasOpen = React.useRef(isOpen)
  React.useEffect(() => {
    if (isOpen && !wasOpen.current && !returnFocusRef.current && typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null
      if (active && active !== document.body && !dialogRef.current?.contains(active)) returnFocusRef.current = active
    }
    if (!isOpen && wasOpen.current) {
      const back = returnFocusRef.current
      returnFocusRef.current = null
      if (back && typeof back.focus === 'function' && back.isConnected) back.focus()
    }
    wasOpen.current = isOpen
  }, [isOpen])

  /**
   * The manifest promised "traps focus" and
   * nothing did — focus stayed behind the scrim, Tab walked the page under it,
   * and Escape closed without the 'close' event a behavior listens for. Now:
   * focus moves into the dialog, Tab cycles inside it, Escape goes through
   * closeModal, and body scrolling is locked through the shared ref-counted lockBodyScroll.
   */
  React.useLayoutEffect(() => {
    if (!isOpen || isInert) return
    if (!returnFocusRef.current && typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null
      if (active && active !== document.body && !dialogRef.current?.contains(active)) returnFocusRef.current = active
    }
    const dialog = dialogRef.current
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'
    const items = (): HTMLElement[] => (dialog ? Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)) : [])
    // Initial focus: the first control in the content, else the close button, else the dialog.
    const list = items()
    // The close button is known by its own marker, never by its (app-worded) name.
    const firstContent = list.find((el) => !el.hasAttribute('data-pw-modal-close'))
    ;(firstContent ?? list[0] ?? dialog)?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault()
        closeModal()
        return
      }
      if (event.key === 'Tab' && dialog) {
        const all = items()
        if (all.length === 0) {
          event.preventDefault()
          dialog.focus()
          return
        }
        const first = all[0]!
        const last = all[all.length - 1]!
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    // A block inside (a command-palette result that navigates) asks to close.
    const onDismiss = (): void => closeModal()
    dialog?.addEventListener(OVERLAY_DISMISS_EVENT, onDismiss)
    // Ref-counted and shared: released on close AND on unmount, and dropped on
    // a route change when the dialog has left the document.
    const unlock = lockBodyScroll(dialog)
    return (): void => {
      document.removeEventListener('keydown', onKey)
      dialog?.removeEventListener(OVERLAY_DISMISS_EVENT, onDismiss)
      unlock()
    }
  }, [isOpen, isInert, closeOnEscape, closeModal])

  const handleOverlayClick = (e: React.MouseEvent): void => {
    if (closeOnOverlayClick && e.target === e.currentTarget) {
      closeModal()
    }
  }

  const overlayStyle: React.CSSProperties = {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: OVERLAY_SCRIM,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 'var(--pw-z-modal)',
    opacity: isOpen ? 1 : 0,
    visibility: isOpen ? 'visible' : 'hidden',
    // Opening, visibility turns on AT ONCE: a visibility transition starts at
    // "hidden", and focus() on a hidden control is ignored — the first control
    // (a command palette's search) did not get focus on open. Closing, it
    // waits for the fade.
    transition: isOpen ? 'opacity var(--pw-duration-fast)' : 'opacity var(--pw-duration-fast), visibility var(--pw-duration-fast)',
  }

  const dialogStyle: React.CSSProperties = {
    width: '100%',
    maxWidth: sizeMap[size] ?? sizeMap.md,
    maxHeight: size === 'full' ? '100%' : '90vh',
    backgroundColor: 'var(--pw-color-card)',
    borderRadius: size === 'full' ? '0' : 'var(--pw-border-radius-2xl, 16px)',
    boxShadow: 'var(--pw-shadow-xl)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    transform: isOpen ? 'scale(1)' : 'scale(0.95)',
    transition: 'transform var(--pw-duration-normal) var(--pw-easing-bounce)',
  }

  const headerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 20px',
    borderBottom: '1px solid var(--pw-color-border)',
  }

  const titleStyle: React.CSSProperties = {
    fontSize: 'var(--pw-font-size-lg, 18px)',
    fontWeight: 600,
    margin: 0,
  }

  const closeButtonStyle: React.CSSProperties = {
    backgroundColor: 'transparent',
    border: 'none',
    cursor: 'pointer',
    padding: '4px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--pw-color-text-muted)',
    borderRadius: 'var(--pw-border-radius-sm)',
  }

  const contentStyle: React.CSSProperties = {
    padding: '20px',
    overflowY: 'auto',
    flex: 1,
  }

  // The trigger speaks control.button's variants (shared with the drawer), or
  // looks like a search field (`search`): an icon, the label as its
  // placeholder and a shortcut chip, as an app launcher's search reads.
  const searchLook = p.triggerVariant === 'search'
  const triggerVariant = searchLook ? 'search' : TRIGGER_VARIANTS[p.triggerVariant] ? p.triggerVariant : 'primary'
  const shortcut = typeof p.triggerShortcut === 'string' && p.triggerShortcut.trim() ? p.triggerShortcut.trim() : undefined
  const triggerBtnStyle: React.CSSProperties = searchLook
    ? {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--pw-space-sm, 8px)',
        width: '100%',
        minWidth: 0,
        padding: '8px 10px 8px 12px',
        backgroundColor: 'var(--pw-color-card)',
        color: 'var(--pw-color-text-muted)',
        border: 'var(--pw-border-width, 1px) solid var(--pw-control-border, var(--pw-color-border))',
        borderRadius: 'var(--pw-border-radius, 6px)',
        cursor: 'text',
        fontWeight: 400,
        fontFamily: 'inherit',
        fontSize: 'var(--pw-font-size-sm)',
        textAlign: 'start',
      }
    : {
        padding: '10px 16px',
        ...TRIGGER_VARIANTS[triggerVariant],
        borderRadius: 'var(--pw-border-radius, 6px)',
        cursor: 'pointer',
        fontWeight: 'var(--pw-font-weight-heading, 600)',
        fontFamily: 'inherit',
        fontSize: 'var(--pw-font-size-sm)',
      }

  return (
    <div
      ref={rootRef}
      id={block.id}
      data-block-id={block.id}
      data-block-type="modal"
      data-pw-sheet={sheet}
      style={{ maxWidth: sizeMap[size] ?? sizeMap['md'], width: '100%', ...block.style }}
    >
      <style>{PRESS_CSS + (showCloseButton ? HIT_AREA_CSS : '') + MODAL_TOUCH_CSS + (sheet ? MODAL_SHEET_CSS : '')}</style>
      {triggerLabel ? (
        <button data-pw-press=""
          type="button"
          style={triggerBtnStyle}
          onClick={openModal}
          aria-haspopup="dialog"
          data-block-type="modal-trigger"
          data-pw-modal-touch=""
          {...(searchLook ? { 'data-pw-trigger-look': 'search' } : {})}
          {...(searchLook && shortcut ? { 'aria-keyshortcuts': keyShortcutsOf(shortcut) } : {})}
        >
          {searchLook ? (
            <>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: '0 0 auto' }}>
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <span data-pw-trigger-placeholder="" style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{triggerLabel}</span>
              {shortcut ? (
                <kbd style={{ flex: '0 0 auto', fontFamily: 'inherit', fontSize: 'var(--pw-font-size-xs, 0.75rem)', padding: '1px 6px', borderRadius: 'var(--pw-border-radius-sm, 4px)', border: '1px solid var(--pw-color-border)', color: 'var(--pw-color-text-muted)' }}>{shortcut}</kbd>
              ) : null}
            </>
          ) : (
            triggerLabel
          )}
        </button>
      ) : null}
      {isInert && children && (
        <div
          style={{
            marginTop: '8px',
            padding: '16px',
            border: '1px dashed var(--pw-color-border)',
            borderRadius: 'var(--pw-border-radius-lg)',
          }}
        >
          {children}
        </div>
      )}
      {/* Closed: out of the accessibility tree AND out of the heading outline —
          the title renders only while open, so a closed modal leaves no empty h2. */}
      <div data-pw-modal-overlay="" style={overlayStyle} onClick={handleOverlayClick} aria-hidden={isOpen ? undefined : true} {...(isOpen ? {} : { inert: true })}>
        <div
          data-pw-modal-dialog=""
          ref={dialogRef}
          style={dialogStyle}
          role="dialog"
          aria-modal="true"
          tabIndex={-1}
          {...(title ? { 'aria-labelledby': `${block.id}-title` } : triggerLabel ? { 'aria-label': triggerLabel } : {})}
        >
          {isOpen && (title || showCloseButton) && (
            <div style={headerStyle}>
              {title && (
                <h2 id={`${block.id}-title`} style={titleStyle}>
                  {title}
                </h2>
              )}
              {showCloseButton && (
                <button data-pw-press="" type="button" style={closeButtonStyle} onClick={closeModal} aria-label={closeName} data-pw-modal-close="" data-pw-hit="" data-pw-modal-touch="">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          )}
          <div style={contentStyle}>{children}</div>
        </div>
      </div>
    </div>
  )
}
