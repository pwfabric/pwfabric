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
  if (how === 'push') history.pushState(state, '', url)
  else history.replaceState(state, '', url)
  announceLocation()
}
