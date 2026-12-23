/**
 * The runner's own navigation tells the page. After the address changes through
 * the runner (a link it follows, a route change, `popstate`), `window` gets one
 * `pw-locationchange` event whose `detail.href` is the new `location.href`, so
 * a block can follow the address without patching `history`. Nothing is sent
 * on a server (no `window`), and the global `history` methods are never
 * replaced.
 *
 * @module @pwfabric/runner/location-event
 */

export const LOCATION_CHANGE_EVENT = 'pw-locationchange'

/** Where a history entry was scrolled when it was left (`history.state[SCROLL_KEY]`). */
export const SCROLL_KEY = 'pwScrollY'

/** Tells the page the address changed. A no-op where there is no `window`. */
export function announceLocation(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  // The window's own `CustomEvent`: a page's realm may differ from the module's.
  const Event = (window as { CustomEvent?: typeof CustomEvent }).CustomEvent
  if (typeof Event !== 'function') return
  window.dispatchEvent(new Event(LOCATION_CHANGE_EVENT, { detail: { href: window.location?.href ?? '' } }))
}

/** `history.pushState` / `replaceState`, then the event. */
export function writeHistory(how: 'push' | 'replace', state: unknown, url: string): void {
  // THE ENTRY BEING LEFT KEEPS ITS SCROLL: Back to it puts the reader where
  // they were (router.ts restoreScroll), not at the top of a list.
  if (how === 'push') {
    const kept = history.state !== null && typeof history.state === 'object' ? (history.state as Record<string, unknown>) : {}
    try {
      history.replaceState({ ...kept, [SCROLL_KEY]: window.scrollY }, '')
    } catch {
      // a state that cannot be kept (not cloneable) keeps no scroll
    }
  }
  if (how === 'push') history.pushState(state, '', url)
  else history.replaceState(state, '', url)
  announceLocation()
}
