/**
 * ARRIVING ON ANOTHER PAGE (WCAG 2.4.3 focus order, 4.1.3 status messages).
 *
 * A pwapp changes pages without a document load, so nothing tells a keyboard
 * or screen-reader visitor that the page changed: focus stayed on the link
 * they followed (or fell to `<body>` when the link went with the old page),
 * and the next Tab started from wherever that was. After a navigation the
 * runner therefore
 *
 * - moves focus to the new page: the element its address anchors, else the
 *   first `<h1>` of its main landmark, else the main landmark, else the first
 *   `<h1>`, else the page's mount. Focus never scrolls (`preventScroll`): the
 *   router has already put the reader where the address says.
 * - says the page's title in a polite live region, so a screen reader hears
 *   where they are even when focus lands on something with no name.
 *
 * Not on the first page of a visit (the document load already said it), not
 * when the query alone changed (a filter writing its state), and not when
 * the visitor clicked or typed while the page was being drawn.
 *
 * @module @pwfabric/runner/page-arrival
 */

/** The attribute that marks the element the runner focused (and its style). */
export const ARRIVAL_ATTR = 'data-pw-arrival'
/** The attribute of the live region that says the page title. */
export const ANNOUNCER_ATTR = 'data-pw-route-announcer'

/** Natively focusable without a `tabindex`. */
const FOCUSABLE = 'a[href],area[href],button,input,select,textarea,iframe,summary,[contenteditable="true"],[tabindex]'

/**
 * The element a page arrival focuses inside `root`: `anchored` (the element
 * the address names) when there is one, else the main landmark's first
 * `<h1>`. Null while neither is drawn, unless `final` (the last try): then
 * the main landmark, the first `<h1>` anywhere, or the root itself.
 */
export function arrivalTarget(root: HTMLElement, anchored: HTMLElement | null, final: boolean): HTMLElement | null {
  if (anchored && root.contains(anchored)) return anchored
  const main = root.querySelector<HTMLElement>('main, [role="main"]')
  const heading = (main ?? root).querySelector<HTMLElement>('h1')
  if (heading) return heading
  if (!final) return null
  return main ?? root
}

/**
 * Whether the runner may take focus by itself. Not inside a frame whose visitor
 * has not touched it yet: the page around the frame has the focus, a browser
 * refuses it there ("focus-without-user-activation is not allowed"), and one
 * that does not would pull the reader out of the page they are on.
 */
export function mayTakeFocus(win: Window = window): boolean {
  return win.parent === win || win.navigator.userActivation?.hasBeenActive !== false
}

/** Focuses `el` without scrolling, giving it `tabindex="-1"` when it cannot take focus by itself. */
export function focusWithoutScroll(el: HTMLElement): void {
  if (!el.matches(FOCUSABLE)) el.setAttribute('tabindex', '-1')
  el.setAttribute(ARRIVAL_ATTR, '')
  el.focus({ preventScroll: true })
}

/**
 * AN IN-PAGE JUMP MOVES FOCUS TOO (WCAG 2.4.1, 2.4.3). Following `#content`
 * scrolled the page but left focus on the link, so the next Tab went on from
 * the link — through the menu a skip link exists to pass. The element the
 * anchor names takes focus, without a second scroll: a control as it is,
 * anything else (a main landmark, a heading) with `tabindex="-1"` and no
 * focus ring, as a page arrival focuses its heading.
 */
export function focusJumpTarget(el: HTMLElement): void {
  if (el.matches(FOCUSABLE) && el.getAttribute('tabindex') !== '-1') {
    el.focus({ preventScroll: true })
    return
  }
  arrivalStyle(el.ownerDocument)
  focusWithoutScroll(el)
}

/** The style that keeps a focus ring off what the runner focused (not a control), made once per document. */
function arrivalStyle(doc: Document): void {
  if (doc.querySelector(`style[${ARRIVAL_ATTR}]`)) return
  const style = doc.createElement('style')
  style.setAttribute(ARRIVAL_ATTR, 'style')
  style.textContent = `[${ARRIVAL_ATTR}]:focus{outline:none}`
  doc.head.appendChild(style)
}

/** The polite live region, made once per document (visually hidden, read by screen readers). */
export function announcer(doc: Document): HTMLElement {
  let region = doc.querySelector<HTMLElement>(`[${ANNOUNCER_ATTR}]`)
  if (region) return region
  region = doc.createElement('div')
  region.setAttribute(ANNOUNCER_ATTR, '')
  region.setAttribute('aria-live', 'polite')
  region.setAttribute('aria-atomic', 'true')
  region.style.cssText =
    'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0'
  doc.body.appendChild(region)
  // A heading focused by the runner is not a control: no focus ring for it.
  arrivalStyle(doc)
  return region
}

/**
 * Says the document's title in the live region, a moment after the page is
 * drawn: a title the renderer resolves (`{{t('…')}}`, a record's name)
 * is written after the commit. Emptied first, so the same title twice is
 * said twice.
 */
export function announceTitle(doc: Document, delay = 250): void {
  const region = announcer(doc)
  region.textContent = ''
  setTimeout(() => {
    region.textContent = doc.title
  }, delay)
}

export interface ArrivalOptions {
  readonly doc: Document
  /** The page's mount: where the target is looked for. */
  readonly root: HTMLElement
  /** The element the address anchors (`#/faq#prices`), looked up as the page fills in. */
  readonly anchored: () => HTMLElement | null
  /** False once another page has been asked for: this arrival is stale. */
  readonly current: () => boolean
  /** How long to wait for the page's heading before settling for the landmark (ms). */
  readonly wait?: number
}

/**
 * Moves focus to the arrived page and says its title, once the page has
 * been drawn. The page renders asynchronously and fills in as its blocks and
 * data arrive, so the target is looked for at once and again on every change
 * of the mount (an observer: a busy main thread cannot outrun it, as it
 * outran a frame loop — router.ts scrollToAnchor), until it is there or
 * `wait` runs out, when the landmark or the mount is taken instead.
 */
export function arrive(opts: ArrivalOptions): void {
  const { doc, root, current } = opts
  const win = doc.defaultView
  // What the page being left would offer: not a target until the last try.
  const left = arrivalTarget(root, null, false)
  let done = false
  let observer: MutationObserver | undefined
  // The last try, when the heading never came.
  const timer = setTimeout(() => attempt(true), opts.wait ?? 1500)
  // The visitor clicked or typed while the page was drawn: where they put
  // focus wins. (Focus moved by script is no sign: the renderer's focus
  // keeper puts it on the first new block when the focused one leaves.)
  const moved = (): void => finish()
  const finish = (): void => {
    done = true
    observer?.disconnect()
    clearTimeout(timer)
    doc.removeEventListener('pointerdown', moved, true)
    doc.removeEventListener('keydown', moved, true)
  }
  doc.addEventListener('pointerdown', moved, true)
  doc.addEventListener('keydown', moved, true)
  const attempt = (final: boolean): void => {
    if (done) return
    if (!current()) return finish()
    const target = arrivalTarget(root, opts.anchored(), final)
    // Still the page the visitor left (the new one not committed yet).
    if (!target || (!final && target === left)) return
    finish()
    focusWithoutScroll(target)
    announceTitle(doc)
  }
  // After the renderer's commit (scheduled, not synchronous), then on every change.
  const MO = win?.MutationObserver
  if (typeof MO === 'function') {
    observer = new MO(() => attempt(false))
    observer.observe(root, { childList: true, subtree: true })
  }
  setTimeout(() => attempt(false), 0)
}
