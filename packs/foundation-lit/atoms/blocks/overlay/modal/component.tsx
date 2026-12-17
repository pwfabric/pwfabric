/**
 * overlay.modal, drawn with Lit (foundation's modal: same props, look, words,
 * events, focus trap, Escape, scroll lock, sheet presentation, bound `open`,
 * `openOnQuery`). Its children are the engine's, drawn into the dialog's
 * content box. See foundation's component.tsx for the reasons behind each
 * rule; the comments here say only what differs.
 *
 * Differences:
 * - ONE place for the children (ctx.placeChildren names one element): in an
 *   inert page (editor/preview) foundation drew them twice, in a dashed
 *   preview box under the trigger AND in the (closed) dialog; this block
 *   draws them in the dashed preview box only while the page is inert, and
 *   in the dialog otherwise.
 * - engine gap: no `block.style` (layer-4 overrides).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { HIT_AREA_CSS, OVERLAY_DISMISS_EVENT, OVERLAY_SCRIM, PRESS_CSS, TRIGGER_VARIANTS, lockBodyScroll, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, LIT, render, takeHost, type Kit, type Props, type State, firstFrame, STR } from '../../../lib/lit-kit.js'

const MODAL_TOUCH_CSS = '@media (max-width: 640px), (pointer: coarse) { [data-pw-modal-touch] { min-height: 44px; min-width: 44px; } }'

const SHEET_RULES = (scope: string): string =>
  `${scope} [data-pw-modal-overlay] { align-items: flex-end !important; }` +
  ` ${scope} [data-pw-modal-dialog] { max-width: none !important; max-height: 90dvh !important; border-radius: var(--pw-border-radius-2xl, 16px) var(--pw-border-radius-2xl, 16px) 0 0 !important; padding-bottom: env(safe-area-inset-bottom, 0px); transform: none !important; }` +
  ` ${scope} [data-pw-modal-overlay][aria-hidden="true"] [data-pw-modal-dialog] { transform: translateY(100%) !important; }`
export const MODAL_SHEET_CSS = `@media (max-width: 640px) { ${SHEET_RULES('[data-pw-sheet="auto"]')} }` + ` ${SHEET_RULES('[data-pw-sheet="always"]')}`

const BLOCK_CSS = PRESS_CSS + HIT_AREA_CSS + MODAL_TOUCH_CSS + MODAL_SHEET_CSS

/** Dispatched on window by the runtime on every in-app navigation. */
export const LOCATION_CHANGE_EVENT = 'pw-locationchange'

export function addressHasParam(key: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return new URLSearchParams(window.location.search).has(key)
  } catch {
    return false
  }
}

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

const SIZES: Record<string, string> = { sm: '400px', md: '500px', lg: '700px', xl: '900px', full: '100%' }

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

interface ModalState extends State {
  isOpen: boolean
  lastBound: boolean | undefined
  wasOpen: boolean
  returnFocus: HTMLElement | null
  dialog?: HTMLElement
  dialogCb?: (el: Element | undefined) => void
  /** The open dialog's listeners and scroll lock; undefined while closed. */
  release?: (() => void) | undefined
  props: Props
  ctx: BlockMountContext
}

const boundOf = (p: Props): boolean | undefined => {
  const o = p['open']
  return o === undefined || o === null || o === '' ? undefined : o === true || o === 'true'
}
const stateKeyOf = (p: Props): string | undefined => (typeof p['stateKey'] === 'string' && p['stateKey'] ? p['stateKey'] : undefined)
const queryKeyOf = (p: Props): string | undefined => (typeof p['openOnQuery'] === 'string' && p['openOnQuery'].trim() ? p['openOnQuery'].trim() : undefined)

function openModal(st: ModalState): void {
  st.returnFocus = (document.activeElement as HTMLElement | null) ?? null
  st.isOpen = true
  st.redraw()
  const stateKey = stateKeyOf(st.props)
  st.ctx.emit('block:click', { state: 'open', action: stateKey ? { type: 'setState', key: stateKey, value: true } : 'open' })
}

function closeModal(st: ModalState): void {
  st.isOpen = false
  const q = queryKeyOf(st.props)
  if (q) removeAddressParam(q)
  st.redraw()
  const stateKey = stateKeyOf(st.props)
  st.ctx.emit('block:click', { state: 'close', action: stateKey ? { type: 'setState', key: stateKey, value: false } : 'close' })
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: ModalState): unknown {
  const id = ctx.blockId
  const isOpen = st.isOpen
  const isInert = !ctx.interactive
  const title = typeof p['title'] === 'string' && p['title'] ? p['title'] : undefined
  const triggerLabel = typeof p['triggerLabel'] === 'string' && p['triggerLabel'] ? p['triggerLabel'] : boundOf(p) === undefined ? title : undefined
  const size = String(p['size'] ?? 'md')
  const sheet = size === 'full' || p['presentation'] === 'dialog' ? undefined : p['presentation'] === 'sheet' ? 'always' : 'auto'
  const showCloseButton = p['showCloseButton'] !== false
  const closeName = ctx.word('ui.close')

  const overlayStyle: Style = {
    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: OVERLAY_SCRIM, display: 'flex',
    alignItems: 'center', justifyContent: 'center', zIndex: 'var(--pw-z-modal)', opacity: isOpen ? 1 : 0,
    visibility: isOpen ? 'visible' : 'hidden',
    transition: isOpen ? 'opacity var(--pw-duration-fast)' : 'opacity var(--pw-duration-fast), visibility var(--pw-duration-fast)',
  }
  const dialogStyle: Style = {
    width: '100%', maxWidth: SIZES[size] ?? SIZES['md'], maxHeight: size === 'full' ? '100%' : '90vh',
    backgroundColor: 'var(--pw-color-card)', borderRadius: size === 'full' ? '0' : 'var(--pw-border-radius-2xl, 16px)',
    boxShadow: 'var(--pw-shadow-xl)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
    transform: isOpen ? 'scale(1)' : 'scale(0.95)', transition: 'transform var(--pw-duration-normal) var(--pw-easing-bounce)',
  }
  const headerStyle: Style = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--pw-color-border)' }
  const titleStyle: Style = { fontSize: 'var(--pw-font-size-lg, 18px)', fontWeight: 600, margin: 0 }
  const closeStyle: Style = { backgroundColor: 'transparent', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--pw-color-text-muted)', borderRadius: 'var(--pw-border-radius-sm)' }
  const contentStyle: Style = { padding: '20px', overflowY: 'auto', flex: 1 }
  const variant = typeof p['triggerVariant'] === 'string' && TRIGGER_VARIANTS[p['triggerVariant']] ? p['triggerVariant'] : 'primary'
  const triggerStyle: Style = {
    padding: '10px 16px', ...TRIGGER_VARIANTS[variant], borderRadius: 'var(--pw-border-radius, 6px)', cursor: 'pointer',
    fontWeight: 'var(--pw-font-weight-heading, 600)', fontFamily: 'inherit', fontSize: 'var(--pw-font-size-sm)',
  }

  const onOverlayClick = (e: Event): void => {
    if (st.props['closeOnOverlayClick'] !== false && e.target === e.currentTarget) closeModal(st)
  }
  st.dialogCb ??= (el) => {
    if (el) st.dialog = el as HTMLElement
  }
  const slot = childSlot(k, ctx, st)
  const dialogName = title ? { by: `${id}-title`, label: k.nothing } : { by: k.nothing, label: triggerLabel ?? k.nothing }

  return k.html`<div data-pwl="" id=${id} data-block-id=${id} data-block-type="modal" data-pw-sheet=${sheet ?? k.nothing} style=${css({ maxWidth: SIZES[size] ?? SIZES['md'], width: '100%' })}>${
    triggerLabel
      ? k.html`<button data-pw-press="" type="button" style=${css(triggerStyle)} @click=${() => openModal(st)} aria-haspopup="dialog" data-block-type="modal-trigger" data-pw-modal-touch="">${triggerLabel}</button>`
      : k.nothing
  }${
    isInert
      ? k.html`<div style="margin-top: 8px; padding: 16px; border: 1px dashed var(--pw-color-border); border-radius: var(--pw-border-radius-lg)" ${slot}></div>`
      : k.nothing
  }<div data-pw-modal-overlay="" style=${css(overlayStyle)} @click=${onOverlayClick} aria-hidden=${isOpen ? k.nothing : 'true'} ?inert=${!isOpen}><div data-pw-modal-dialog="" ${k.ref(st.dialogCb)} style=${css(dialogStyle)} role="dialog" aria-modal="true" tabindex="-1" aria-labelledby=${dialogName.by} aria-label=${dialogName.label}>${
    isOpen && (title || showCloseButton)
      ? k.html`<div style=${css(headerStyle)}>${title ? k.html`<h2 id=${`${id}-title`} style=${css(titleStyle)}>${title}</h2>` : k.nothing}${
          showCloseButton
            ? k.html`<button data-pw-press="" type="button" style=${css(closeStyle)} @click=${() => closeModal(st)} aria-label=${closeName || k.nothing} data-pw-modal-close="" data-pw-hit="" data-pw-modal-touch=""><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"></path></svg></button>`
            : k.nothing
        }</div>`
      : k.nothing
  }${isInert ? k.html`<div style=${css(contentStyle)}></div>` : k.html`<div style=${css(contentStyle)} ${slot}></div>`}</div></div></div>`
}

/** Focus trap, Escape, dismiss and scroll lock while open (foundation's layout effect). */
function trap(st: ModalState): () => void {
  const dialog = st.dialog
  if (!st.returnFocus) {
    const active = document.activeElement as HTMLElement | null
    if (active && active !== document.body && !dialog?.contains(active)) st.returnFocus = active
  }
  const items = (): HTMLElement[] => (dialog ? Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)) : [])
  const list = items()
  const firstContent = list.find((el) => !el.hasAttribute('data-pw-modal-close'))
  ;(firstContent ?? list[0] ?? dialog)?.focus()
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && st.props['closeOnEscape'] !== false) {
      event.preventDefault()
      closeModal(st)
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
  const onDismiss = (): void => closeModal(st)
  dialog?.addEventListener(OVERLAY_DISMISS_EVENT, onDismiss)
  const unlock = lockBodyScroll(dialog)
  return () => {
    document.removeEventListener('keydown', onKey)
    dialog?.removeEventListener(OVERLAY_DISMISS_EVENT, onDismiss)
    unlock()
  }
}

/** After each draw: focus back on close, and the trap/lock while open. */
function settle(st: ModalState): void {
  if (st.isOpen && !st.wasOpen && !st.returnFocus) {
    const active = document.activeElement as HTMLElement | null
    if (active && active !== document.body && !st.dialog?.contains(active)) st.returnFocus = active
  }
  const shouldTrap = st.isOpen && st.ctx.interactive
  if (!shouldTrap && st.release) {
    st.release()
    st.release = undefined
  }
  if (!st.isOpen && st.wasOpen) {
    const back = st.returnFocus
    st.returnFocus = null
    if (back && typeof back.focus === 'function' && back.isConnected) back.focus()
  }
  if (shouldTrap && !st.release) st.release = trap(st)
  st.wasOpen = st.isOpen
}

/** The first frame: the trigger, and the dialog closed (or open when it opens by default or by its bound value). */
export function html(props: Props, ctx: BlockMountContext): string {
  const bound = boundOf(props)
  const isOpen = bound ?? props['defaultOpen'] === true
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, { redraw: () => {}, isOpen, lastBound: bound, wasOpen: isOpen, returnFocus: null, props, ctx }))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  takeHost(el, 'overlay.modal', BLOCK_CSS)
  const bound = boundOf(props)
  const st: ModalState = {
    redraw: () => draw(),
    isOpen: bound ?? props['defaultOpen'] === true,
    lastBound: bound,
    wasOpen: false,
    returnFocus: null,
    props,
    ctx,
  }
  st.wasOpen = st.isOpen
  const draw = (): void => {
    render(view(LIT, st.props, st.ctx, st), el)
    settle(st)
  }
  draw()

  // Open while the address carries the parameter; followed on back/forward and in-app navigation.
  const queryKey = queryKeyOf(props)
  if (queryKey && typeof window !== 'undefined') {
    const sync = (): void => {
      const present = addressHasParam(queryKey)
      if (present) st.returnFocus = st.returnFocus ?? ((document.activeElement as HTMLElement | null) ?? null)
      const stateKey = stateKeyOf(st.props)
      if (st.isOpen !== present && stateKey) {
        st.ctx.emit('block:click', { state: present ? 'open' : 'close', action: { type: 'setState', key: stateKey, value: present } })
      }
      if (st.isOpen !== present) {
        st.isOpen = present
        draw()
      }
    }
    sync()
    window.addEventListener('popstate', sync, { signal: ctx.signal })
    window.addEventListener(LOCATION_CHANGE_EVENT, sync, { signal: ctx.signal })
  }

  return {
    update(next, nextCtx) {
      st.props = next
      st.ctx = nextCtx
      // A changed bound `open` wins over the last click.
      const b = boundOf(next)
      if (b !== st.lastBound) {
        st.lastBound = b
        if (b !== undefined) st.isOpen = b
      }
      draw()
    },
    unmount() {
      st.release?.()
      st.release = undefined
      render(LIT.nothing, el)
    },
  }
}
