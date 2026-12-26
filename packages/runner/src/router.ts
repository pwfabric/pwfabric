/**
 * Router — hash mode (`#/<key>`, zero-config on every static host) and path
 * mode (`<base>/<key>` with pushState + popstate + link interception, for
 * hosts that serve an SPA fallback).
 *
 * ONE RULE, BOTH MODES: the location either names a page this app has, or it
 * names nothing. `current()` returns `null` for the second case and the caller
 * renders a not-found page. It does NOT fall back to the entry surface.
 *
 * That fallback is why a published four-page app rendered its home page at
 * every URL: `/services` did not match a page key, resolved to entry, and the
 * breakage was invisible — no error, no 404, just the wrong page. A router
 * that cannot say "no" turns every routing defect into silent wrong output.
 *
 * ANCHORS ARE THIS ROUTER'S BUSINESS, IN BOTH MODES. The browser scrolls to a
 * fragment only on a real navigation, and neither mode performs one: hash mode
 * puts the route in the fragment, so `#/api#auth` makes the browser look for an
 * element whose id is the whole string `/api#auth` and find nothing; path mode
 * intercepts the click and calls `pushState`, which never scrolls at all. So
 * without help an in-page link would do nothing in path mode and render the
 * NOT-FOUND page in hash mode. `applyScroll()` is that help.
 *
 * Base-independence rule: nothing about the deploy path is baked into the
 * package. In path mode the base is DECLARED by the shell's `<base href>`
 * (which is what serves the app at `/` on a subdomain or under a host's
 * sub-path). Deriving it from the current location instead would make an
 * unknown deep link unfalsifiable: `/nope` has no page key to strip, so the
 * whole path would become "the base" and the router would conclude the
 * location WAS the base — i.e. entry.
 *
 * @module @pwfabric/runner/router
 */

import type { RouterMode } from './types.js'
import { announceLocation, SCROLL_KEY, writeHistory } from './location-event.js'
import type { ToHref } from './helpers.js'
import { strayPageKeyOf, trimBase } from './helpers.js'
import { focusJumpTarget } from './page-arrival.js'
// A subpath, so it is bundled: the runner imports no host specifier at load.
import { addressedPage, type AddressTable, type LocaleDeclaration } from '@pwfabric/contracts/app-locales'

/** The languages of an app in several (envelope §2.3), as the router reads addresses with them. */
export interface RouterLocales {
  readonly declaration: LocaleDeclaration
  readonly addresses: AddressTable
}

export interface RouterHandle {
  readonly mode: 'hash' | 'path'
  /**
   * The app's absolute base path, always ending in `/`. This is the ONE
   * stable path per deploy — page navigation never changes it — so it is
   * what the PKCE flow registers as the redirect URI (an issuer may need exactly
   * one SPA redirect URI per app, not one per page).
   */
  readonly base: string
  /**
   * Page key addressed by the current location, or `null` when the location
   * names a page this app does not have. Never guesses.
   */
  current(): string | null
  /** Check the address without consuming a pending navigation. */
  isCurrent?(key: string): boolean
  /**
   * The query the current location carries, without the `?` — `location.search`
   * in path mode, the `?…` inside `#/<key>?…` in hash mode. The runner seeds
   * page state from it.
   */
  query(): string
  /** The in-page anchor the current location carries, without the `#` (`''` when none): where {@link query}'s page is read. */
  fragment(): string
  /**
   * Put `query` (without the `?`) in the current location's query, keeping
   * the page and the anchor — `#/<key>?<query>#<anchor>` in hash mode,
   * `<path>?<query>#<anchor>` in path mode. `push` adds a history entry,
   * `replace` does not. No location-change event fires: the page wrote its own
   * address and already shows it.
   */
  writeQuery(query: string, how: 'push' | 'replace'): void
  /**
   * Build an href for a page key in this router's form — in an app with
   * locales, the page's address in the locale drawn (envelope §3); an
   * address of the table is kept as that address.
   */
  toHref: ToHref
  /** The locale the current location names (envelope §3); undefined in a single-language app. */
  locale(): string | undefined
  /** A page's href in a given locale (a language switch's link); `toHref` in a single-language app. */
  hrefIn(locale: string, key: string): string
  /**
   * Put the reader where the address says: at the element its in-page anchor
   * names, or at the top when it names none. Called after a route renders.
   *
   * Never falls back to the top when the anchor names nothing FOUND — a reader
   * who asked for a section is better left where they are than thrown to the
   * top of the page. And because the surface paints before its data fills in,
   * the element may not exist on the frame the route resolves; this looks
   * again for a few frames before giving up.
   *
   * Leaves a reader who scrolled the first frame before the runner started
   * where they are.
   */
  applyScroll(): void
  /**
   * The element the address anchors (`#/faq#prices`, `/faq/#prices`) on the
   * page drawn, found as `applyScroll` finds it; null when it names none or
   * the page has no such element (yet).
   */
  anchored(): HTMLElement | null
  /**
   * Register location-change listeners; `onChange` re-renders the route.
   * `queryOnly` says the page stayed the same and only its query changed —
   * the runner then re-renders only if the change reaches page state.
   */
  start(onChange: (change?: RouteChange) => void): void
  /**
   * Follow `href` exactly as a click on a link to it is followed — an in-page
   * anchor scrolls and is written onto the page shown, one of the app's pages
   * is routed to — and say whether it was taken. A `navigate` action goes
   * through here: left to `location.assign`, a bare `#anchor` replaced the
   * hash route. Only a same-origin http(s) address is taken; `false` leaves
   * any other to the caller (which refuses an unsafe one).
   */
  follow(href: string): boolean
  /** Removes the listeners `start` added. Only a router that does not own the page's location has one (the hosted router). */
  /** The page key a link's href names in this router's own form; `null` for anything else (another origin, an unknown page). Only the hosted router has it. */
  readonly keyOf?: (href: string) => string | null
  readonly stop?: () => void
}

/** What a location change changed, when the router can tell. */
export interface RouteChange {
  readonly queryOnly?: boolean
}

// ============================================================
// ANCHOR SCROLLING
// ============================================================

/**
 * BACK TO A PAGE, WHERE IT WAS LEFT. A `popstate` names an entry the reader
 * has been on; the scroll it was left at (writeHistory) is put back once the
 * page is drawn and long enough — the list fills in after the route resolves,
 * so it is tried again as the page changes, until it is reached, the reader
 * scrolls, or ANCHOR_WATCH_MS runs out. Without it Back from a record put the
 * reader at the top of the list.
 */
let restoreY: number | null = null
function notePopped(): void {
  const y = (history.state as Record<string, unknown> | null)?.[SCROLL_KEY]
  restoreY = typeof y === 'number' && Number.isFinite(y) && y > 0 ? y : null
}
/** The scroll of the entry shown, kept in it (Back to it puts it back). */
function stampScroll(): void {
  const kept = history.state !== null && typeof history.state === 'object' ? (history.state as Record<string, unknown>) : {}
  try {
    history.replaceState({ ...kept, [SCROLL_KEY]: window.scrollY }, '')
  } catch {
    // not cloneable: no scroll kept
  }
}

/**
 * The runner puts the scroll back itself (restoreScroll): the browser's would
 * land before the page is drawn. Also when the page was LEFT by a document
 * load (a link the runner does not take): the scroll is kept as it goes
 * (`pagehide`), and a document opened by Back reads it.
 */
let scrollKept = false
function manualScrollRestoration(): void {
  try {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
  } catch {
    // not settable here
  }
  if (scrollKept) return
  scrollKept = true
  window.addEventListener('pagehide', stampScroll)
  const nav = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function' ? (performance.getEntriesByType('navigation')[0] as { type?: string } | undefined) : undefined
  if (nav?.type === 'back_forward') notePopped()
}
function restoreScroll(): boolean {
  const y = restoreY
  restoreY = null
  if (y === null) return false
  const attempt = (): boolean => {
    window.scrollTo(0, y)
    return Math.abs(window.scrollY - y) < 2
  }
  if (attempt() || typeof MutationObserver !== 'function') return true
  const observer = new MutationObserver(() => {
    if (attempt()) stop()
  })
  const stop = (): void => {
    observer.disconnect()
    for (const ev of USER_SCROLL_EVENTS) window.removeEventListener(ev, stop)
  }
  observer.observe(document.body, { childList: true, subtree: true })
  for (const ev of USER_SCROLL_EVENTS) window.addEventListener(ev, stop, { once: true, passive: true })
  window.setTimeout(stop, ANCHOR_WATCH_MS)
  return true
}

/** How long an anchor keeps being honoured while the surface fills in. */
const ANCHOR_WATCH_MS = 3000

/**
 * The element an anchor names: the one with that id, else the block with that
 * id. A block's component renders its id on its own root; the renderer's
 * wrapper carries only `data-block-id` (one id per element in the page), so a
 * block that renders no id of its own is still reachable by its block id.
 */
function elementFor(anchor: string): HTMLElement | null {
  // A non-ASCII anchor travels percent-encoded in the address but is authored
  // decoded in the receipt, so the id on the page is the decoded form.
  let decoded = anchor
  try {
    decoded = decodeURIComponent(anchor)
  } catch {
    // a malformed escape: the anchor as written is all there is
  }
  const names = decoded === anchor ? [anchor] : [anchor, decoded]
  for (const name of names) {
    const byId = document.getElementById(name)
    if (byId) return byId
  }
  for (const name of names) {
    const block = document.querySelector<HTMLElement>(`[data-block-id="${cssString(name)}"]`)
    if (block) return block
  }
  return null
}

/** The element a (possibly absent) anchor names. */
function anchoredBy(anchor: string | null): HTMLElement | null {
  return anchor === null || anchor === '' ? null : elementFor(anchor)
}

/** `value` safe inside a double-quoted CSS attribute selector. */
function cssString(value: string): string {
  return value.replace(/["\\]/g, '\\$&')
}

/**
 * How a jump WITHIN the page already shown moves: smoothly, so the reader sees
 * where they went — instantly when they asked the system for reduced motion.
 * A route render always lands instantly (`'auto'`): there is no "from" to show.
 */
function jumpBehaviour(): ScrollBehavior {
  if (typeof window.matchMedia !== 'function') return 'auto'
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

function scrollToAnchor(anchor: string | null, behavior: ScrollBehavior = 'auto'): void {
  if (anchor === null || anchor === '') {
    if (behavior === 'auto') window.scrollTo(0, 0)
    else window.scrollTo({ top: 0, left: 0, behavior })
    return
  }
  /**
   * WHY AN OBSERVER AND NOT A FRAME LOOP. The surface renders asynchronously
   * and in main-thread bursts, so a frame loop with a time budget spends the
   * whole budget before the anchored element exists — measured on a cross-page
   * anchor: zero scroll attempts, the element appearing about a second after
   * the route resolved. A DOM observer wakes when the page actually changes, so
   * a busy main thread cannot outrun it.
   *
   * It keeps re-honouring the anchor while the page keeps changing, because
   * data filling in ABOVE the anchor ("PAINT FIRST, FILL IN AFTER") pushes it
   * back down after the first scroll.
   */
  const honour = (): void => elementFor(anchor)?.scrollIntoView({ behavior })
  honour()
  if (typeof MutationObserver !== 'function') return

  const observer = new MutationObserver(honour)
  const stop = (): void => {
    observer.disconnect()
    for (const ev of USER_SCROLL_EVENTS) window.removeEventListener(ev, stop)
  }
  observer.observe(document.body, { childList: true, subtree: true })
  // A reader who takes over wins immediately — re-honouring the anchor under
  // someone who is already scrolling away would fight them for three seconds.
  for (const ev of USER_SCROLL_EVENTS) window.addEventListener(ev, stop, { once: true, passive: true })
  window.setTimeout(stop, ANCHOR_WATCH_MS)
}

/**
 * Puts a page just drawn where its address says: a kept position, the anchor, else the top.
 *
 * THE READER SCROLLED BEFORE THIS CODE WAS HERE. The build's first frame can be
 * read, and scrolled, while the runner is still on its way; the first draw then
 * took the reader back to the anchor (or the top). `window.scrollY` cannot tell:
 * the browser goes to an anchor by itself. The shell's first-paint script can,
 * as it runs before the first paint: it leaves `data-pw-scrolled` on `<html>`,
 * empty while it watches and the page's address once the reader has scrolled.
 * Taken once, which also ends the script's watch; an address that has changed
 * since is another place, and is honoured. Without the script (a host's own
 * shell) nothing is known, and the address is honoured.
 */
function arriveAt(anchor: string | null): void {
  const html = document.documentElement
  const scrolledAt = html.getAttribute('data-pw-scrolled')
  html.removeAttribute('data-pw-scrolled')
  if (scrolledAt === location.href) restoreY = null
  else if (anchor || !restoreScroll()) scrollToAnchor(anchor)
}

/**
 * A JUMP WITHIN THE PAGE SHOWN — a followed `#anchor` link, in either router
 * mode: the scroll (smooth unless reduced motion is asked for) and focus on
 * the element the anchor names (page-arrival `focusJumpTarget`), so the next
 * Tab goes on from there. A hand-made skip link (a link block to
 * `#<main id>`) works as the navbar's does. `#` alone goes to the top and
 * moves no focus.
 */
function jumpToAnchor(anchor: string | null): void {
  scrollToAnchor(anchor, jumpBehaviour())
  const target = anchoredBy(anchor)
  if (target) focusJumpTarget(target)
}

/** Reader input that means "I am driving now" — it ends the anchor watch. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown'] as const

/** Options a caller may declare; everything here is read from the DOCUMENT, not guessed. */
export interface RouterOptions {
  /**
   * The app's base path, from the shell's `<base href>`. Path mode only.
   * When absent the base is derived from the current location, which cannot
   * distinguish a deep link to an unknown page from a sub-path deploy — so
   * the shell is expected to declare it and `runApp` reads it for us.
   */
  readonly basePath?: string | undefined
  /** The app's languages and address table (envelope §2.3); absent for a single-language app. */
  readonly locales?: RouterLocales | undefined
}

/**
 * How an app's addresses map to its pages. A single-language app's page is
 * its key; an app with locales reads the address table (envelope §3).
 */
export interface PageAddresses {
  /** The page and locale `rest` (the route, or the path below the base) names. */
  lookup(rest: string): { key: string | null; locale: string | undefined }
  /** The address of `key` in `locale`, from the base, without slashes at its ends (`de/preise`, `''`). */
  addressOf(key: string, locale: string | undefined): string
}

export function pageAddresses(pages: readonly string[], entry: string, locales: RouterLocales | undefined): PageAddresses {
  if (!locales) {
    return {
      lookup: (rest) => {
        const key = rest.replace(/^\/+|\/+$/g, '')
        return { key: key === '' ? entry : pages.includes(key) ? key : null, locale: undefined }
      },
      addressOf: (key) => key,
    }
  }
  const { declaration, addresses } = locales
  return {
    lookup: (rest) => {
      const found = addressedPage(addresses, declaration, rest)
      if (found.key !== null) return found
      // The entry's key opens the entry in every locale (`#/menu`, `#/de/menu`), as in a single-language app.
      const trimmed = rest.replace(/^\/+|\/+$/g, '')
      const own = found.locale === declaration.defaultLocale ? trimmed : trimmed.replace(/^[^/]+\/?/, '')
      return own === entry ? { ...found, key: entry } : found
    },
    addressOf: (key, locale) => {
      // Own entries only: a link in a data row may be `/constructor`, a name every object answers to.
      const row = addresses[locale ?? declaration.defaultLocale] ?? {}
      if (Object.hasOwn(row, key)) return (row[key] as string).replace(/\/+$/, '')
      // An address of the table (`de/preise/`, a language switch's link) is kept, as is a page the app does not have.
      return key.replace(/^\/+|\/+$/g, '')
    },
  }
}

/** One page in one locale: what a location change compares. */
const pageId = (key: string | null, locale: string | undefined): string | null => (key === null ? null : `${locale ?? ''}\u0000${key}`)

// ============================================================
// MODE RESOLUTION
// ============================================================

/**
 * `'auto'` promotes to `'path'` only when `history.pushState` is usable AND
 * the server declared SPA fallback via `<meta name="pw-router" content="path">`
 * — otherwise hash (safe on any static host).
 */
export function resolveRouterMode(requested: RouterMode): 'hash' | 'path' {
  if (requested === 'hash' || requested === 'path') return requested
  const canPush = typeof history !== 'undefined' && typeof history.pushState === 'function'
  const meta = document.querySelector('meta[name="pw-router"]')
  return canPush && meta?.getAttribute('content') === 'path' ? 'path' : 'hash'
}

// ============================================================
// HASH ROUTER
// ============================================================

/**
 * A route reference is `#/<key>` — the slash is REQUIRED. `#contact-form` is
 * an in-page anchor, never a route: following one scrolls the page shown and
 * writes the anchor onto its route (`inPageAddress`).
 *
 * The slash used to be optional (`/^#\/?/`), which made the two forms
 * indistinguishable: clicking an in-page anchor on a sub-page fired
 * `hashchange`, resolved "contact-form" as a page key, failed, and bounced
 * the reader back to the entry page. An app could not have both routes and
 * anchors.
 *
 * THE ROUTE ENDS AT THE SECOND '#'. A link may name a page AND a place in it
 * — `#/api-reference#authentication` — which is what an authored path href
 * (`/api-reference#authentication`) becomes once rewritten for this mode, and
 * is the same compound form Vue Router, Angular's HashLocationStrategy and
 * React Router's HashRouter all produce. It used to be captured greedily, so
 * the page key became the literal `api-reference#authentication`, matched no
 * page, and every in-page link rendered the not-found page.
 */
/*
 * THE ROUTE ALSO ENDS AT '?'. `#/product?id=12` is page `product` with the
 * query `id=12`. `[^#]*` swallowed the `?`, the key
 * became `product?id=12`, and every detail link rendered the not-found page.
 * Order is route, query, anchor: `#/product?id=12#reviews`.
 */
const ROUTE_HASH = /^#\/([^#?]*)(?:\?([^#]*))?(?:#(.*))?$/

/** The anchor part of a compound `#/route#anchor`, or null for a plain route. */
function hashAnchorOf(hash: string): string | null {
  return ROUTE_HASH.exec(hash)?.[3] ?? null
}

/** The query part of `#/route?query`, `''` when there is none. */
function hashQueryOf(hash: string): string {
  return ROUTE_HASH.exec(hash)?.[2] ?? ''
}

function createHashRouter(pages: readonly string[], entry: string, locales?: RouterLocales): RouterHandle {
  const book = pageAddresses(pages, entry, locales)
  /** The locale of the last location read. */
  let shownLocale: string | undefined = locales?.declaration.defaultLocale
  /** `#/<address>` of a page in a locale; a single-language app's is `#/<key>` (hashHref). */
  const hrefIn = (locale: string | undefined, key: string): string => (locales ? `#/${book.addressOf(key, locale)}` : hashHref(key))
  /**
   * The last hash that actually named a page. An anchor-only hash change must
   * leave the reader where they are, so "no route in the location" answers
   * with the page we are already on rather than with entry.
   */
  let resolved: string | null = null
  /** The query of the location `resolved` was read from. */
  let resolvedQuery = ''
  /**
   * The ROUTE PART (`#/<key>?<query>`, no anchor) of the last location that
   * named a route — known page or not. An in-page anchor is written onto it.
   */
  let shownRoute = '#/'

  /** The page and locale a route names, as one id (see pageId); a single-language app's unknown key is still its own id. */
  const routeOf = (hash: string): string | null => {
    const match = ROUTE_HASH.exec(hash)
    if (!match) return null
    const route = (match[1] ?? '').replace(/\/+$/, '')
    if (!locales) return route === '' ? entry : route
    const found = book.lookup(route)
    return pageId(found.key, found.locale) ?? `\u0001${route}`
  }
  /** What `routeOf` answers for the page last resolved. */
  const resolvedId = (): string | null => (locales ? pageId(resolved, shownLocale) : resolved)

  const noteRoute = (match: RegExpExecArray): void => {
    shownRoute = `#/${match[1] ?? ''}${match[2] !== undefined ? `?${match[2]}` : ''}`
  }

  /**
   * AN IN-PAGE ANCHOR KEEPS THE PAGE. `#rsvp` names no route, so left in the
   * address as the browser writes it (`/#rsvp`) the page was gone from the
   * URL: the scroll happened, but a reload or a shared link opened the entry
   * page. The anchor is written onto the page shown instead —
   * `#/session?id=4#rsvp`, the compound form this router already reads back,
   * so a reload lands on the same page at the same place. `#` alone names the
   * top of the page.
   */
  const inPageAddress = (anchor: string): string => (anchor === '' ? shownRoute : `${shownRoute}#${anchor}`)

  let detach: (() => void) | undefined
  return {
    mode: 'hash',
    isCurrent(key) {
      if (!location.hash) return key === entry
      const target = routeOf(location.hash)
      return resolved === key && (target === null || target === resolvedId())
    },
    // Hash mode: the pathname IS the shell and never changes per page.
    base: location.pathname,
    current() {
      const match = ROUTE_HASH.exec(location.hash)
      if (!match) {
        // No hash at all is the shell's own address: the entry (in the default
        // locale). A bare anchor (`#rsvp`) keeps the page shown.
        if (location.hash !== '' && resolved !== null) return resolved
        shownRoute = '#/'
        resolvedQuery = ''
        if (locales) shownLocale = locales.declaration.defaultLocale
        resolved = entry
        return entry
      }
      noteRoute(match)
      resolvedQuery = match[2] ?? ''
      const key = (match[1] ?? '').replace(/\/+$/, '')
      if (locales) {
        const found = book.lookup(key)
        shownLocale = found.locale
        if (found.key !== null) resolved = found.key
        return found.key
      }
      if (key === '') {
        resolved = entry
        return entry
      }
      if (pages.includes(key)) {
        resolved = key
        return key
      }
      return null
    },
    locale: () => (locales ? shownLocale : undefined),
    hrefIn: (locale, key) => hrefIn(locale, key),
    query: () => (ROUTE_HASH.test(location.hash) ? hashQueryOf(location.hash) : resolvedQuery),
    fragment: () => hashAnchorOf(location.hash) ?? '',
    writeQuery(query, how) {
      const key = resolved ?? entry
      const anchor = hashAnchorOf(location.hash)
      const hash = `${locales ? hrefIn(shownLocale, key) : `#/${key}`}${query ? `?${query}` : ''}${anchor ? `#${anchor}` : ''}`
      // The query this page now shows: a Back to the old one is a change.
      resolvedQuery = query
      writeLocation(location.pathname + location.search + hash, how)
    },
    toHref: locales ? (key) => hrefIn(shownLocale, key) : hashHref,
    applyScroll() {
      arriveAt(hashAnchorOf(location.hash))
    },
    anchored: () => anchoredBy(hashAnchorOf(location.hash)),
    follow: followAsLink,
    stop() { detach?.(); detach = undefined },
    start(onChange) {
      detach?.()
      const onLocation = () => {
        // A BARE in-page anchor (`#contact-form`) that did not come from a
        // click — a `navigate` action's `location.assign`, a typed fragment.
        // It is not a route, so nothing re-renders (that would discard the
        // scroll); the address is rewritten onto the page shown, in place of
        // the entry the browser just made. An EMPTY hash is a step back to the
        // shell's own address, not an anchor: the entry page, drawn again
        // unless it is the page shown (Back from `#/team` to `/` left the team
        // page on screen under the entry's address).
        if (!ROUTE_HASH.test(location.hash)) {
          const anchor = location.hash.slice(1)
          if (anchor === '') {
            announceLocation()
            if (resolvedId() !== (locales ? pageId(entry, locales.declaration.defaultLocale) : entry)) onChange()
            return
          }
          writeHistory('replace', history.state, inPageAddress(anchor))
          jumpToAnchor(anchor)
          return
        }
        announceLocation()
        noteRoute(ROUTE_HASH.exec(location.hash) as RegExpExecArray)
        // A COMPOUND `#/route#anchor` on the page already shown changed the
        // address, not the surface. Re-rendering would replace the DOM under
        // the reader — and the browser cannot scroll here, because the
        // fragment it sees is the whole `/route#anchor`.
        if (routeOf(location.hash) === resolvedId()) {
          // Same page, NEW QUERY (`#/product?id=12` → `?id=13`): the page
          // state may have changed, so the runner decides whether to re-render.
          if (hashQueryOf(location.hash) !== resolvedQuery) {
            onChange({ queryOnly: true })
            return
          }
          jumpToAnchor(hashAnchorOf(location.hash))
          return
        }
        onChange()
      }
      const onClick = (ev: MouseEvent) => {
        const link = ownLinkFromClick(ev)
        if (link === null) return
        const written = link.getAttribute('href') ?? ''
        // An in-page anchor link: one history entry naming page AND anchor
        // (see `inPageAddress`), then the scroll — `pushState` never scrolls.
        if (written.startsWith('#') && !written.startsWith('#/')) {
          ev.preventDefault()
          const anchor = written.slice(1)
          const address = inPageAddress(anchor)
          if (address === location.hash) writeHistory('replace', history.state, address)
          else writeHistory('push', null, address)
          jumpToAnchor(anchor)
          return
        }
        // A root-relative link naming one of our pages (`/people/`) is ours even
        // though the rewriter never saw it — data rows render such hrefs. Left to
        // the browser it walks off the app to `<origin>/people/`.
        const stray = strayLinkOf(written, pages)
        if (stray === null) return
        ev.preventDefault()
        // The query and fragment ride along: `/records/5#top` names a place in
        // that page, and dropping it is how a row link lands at the top of a
        // record the reader asked one section of.
        location.hash = `${locales ? hrefIn(shownLocale, stray.key) : `#/${stray.key}`}${stray.suffix}`
      }
      // A hash route is followed by the browser (no writeHistory): the entry
      // being left is stamped with its scroll as the link is pressed.
      const stamp = (ev: MouseEvent): void => {
        if (ownLinkFromClick(ev) !== null) stampScroll()
      }
      manualScrollRestoration()
      window.addEventListener('popstate', notePopped)
      window.addEventListener('hashchange', onLocation)
      document.addEventListener('click', stamp, true)
      document.addEventListener('click', onClick)
      detach = () => {
        window.removeEventListener('popstate', notePopped)
        document.removeEventListener('click', stamp, true)
        window.removeEventListener('hashchange', onLocation)
        document.removeEventListener('click', onClick)
      }
    },
  }
}

/** Moves the address without a navigation; a no-op when it would not change. */
function writeLocation(url: string, how: 'push' | 'replace'): void {
  if (url === location.pathname + location.search + location.hash) return
  writeHistory(how, how === 'push' ? null : history.state, url)
}

// ============================================================
// PATH ROUTER
// ============================================================

/**
 * A page's address under path routing, for an app whose base path is `base`
 * (`/shop/`, or `/`): the entry page is the base itself, every other page the
 * folder `<base><key>/`. That is the address a static host serves the page's
 * own document at (`<key>/index.html`, pwapp-format §1) without a redirect,
 * and the one the build writes into the page's links and canonical address.
 * `<base><key>` without the slash names the same page.
 */
export function pathHref(base: string, entry: string): ToHref {
  const root = trimBase(base)
  return (key) => (key === entry ? `${root}/` : `${root}/${key}/`)
}

/** The hash router's address of a page: `#/<key>`. */
export const hashHref: ToHref = (key) => `#/${key}`

function createPathRouter(
  pages: readonly string[],
  entry: string,
  options: RouterOptions
): RouterHandle {
  const locales = options.locales
  const book = pageAddresses(pages, entry, locales)
  /** The locale of the last location read. */
  let shownLocale: string | undefined = locales?.declaration.defaultLocale
  // The shell declares its own base. Only when it does not do we fall back to
  // reading it off the current location — and that fallback cannot tell a deep
  // link to an unknown page from a deeper deploy path, so it is last resort.
  let base: string
  if (typeof options.basePath === 'string' && options.basePath !== '') {
    base = trimBase(new URL(options.basePath, location.href).pathname)
  } else {
    base = trimBase(location.pathname)
    const lastSegment = base.split('/').pop() ?? ''
    if (pages.includes(lastSegment)) base = base.slice(0, base.length - lastSegment.length - 1)
  }

  /** The page and locale a path names; null outside the base. */
  const pageOfPath = (pathname: string): { key: string | null; locale: string | undefined } | null => {
    const path = trimBase(pathname)
    if (path !== base && !path.startsWith(`${base}/`)) return null
    return book.lookup(path === base ? '' : path.slice(base.length + 1))
  }
  const keyOfPath = (pathname: string): string | null => pageOfPath(pathname)?.key ?? null
  /** `<base>/<address>/` of a page in a locale; the entry at the base. */
  const singleHref = pathHref(base, entry)
  const hrefIn = (locale: string | undefined, key: string): string => {
    if (!locales) return singleHref(key)
    const address = book.addressOf(key, locale)
    return address === '' ? `${base}/` : `${base}/${address}/`
  }

  /** The page this router last resolved — what the DOM currently shows. */
  let resolved: string | null = null

  let detach: (() => void) | undefined
  return {
    mode: 'path',
    isCurrent: key => keyOfPath(location.pathname) === key,
    base: base === '' ? '/' : `${base}/`,
    current() {
      const found = pageOfPath(location.pathname)
      if (locales) shownLocale = found?.locale ?? locales.declaration.defaultLocale
      resolved = found?.key ?? null
      return resolved
    },
    locale: () => (locales ? shownLocale : undefined),
    hrefIn: (locale, key) => hrefIn(locale, key),
    query: () => location.search.replace(/^\?/, ''),
    fragment: () => location.hash.replace(/^#/, ''),
    writeQuery(query, how) {
      writeLocation(location.pathname + (query ? `?${query}` : '') + location.hash, how)
    },
    toHref: locales ? (key) => hrefIn(shownLocale, key) : pathHref(base, entry),
    applyScroll() {
      arriveAt(location.hash.slice(1))
    },
    anchored: () => anchoredBy(location.hash.slice(1)),
    follow: followAsLink,
    stop() { detach?.(); detach = undefined },
    start(onChange) {
      detach?.()
      const onLocation = () => {
        announceLocation()
        onChange()
      }
      // Link interception: a same-origin link naming ONE OF THIS APP'S PAGES
      // (or the base itself, the entry page) navigates via pushState instead
      // of a full document load. Any other address is the browser's — even one
      // under the base: an app at `/` shares its origin with whatever else the
      // site serves (a blog, a sibling app, a file), and taking every path
      // rendered those as this app's not-found page. The host answers them,
      // with its own 404 page when nothing is there.
      const onClick = (ev: MouseEvent) => {
        const anchor = ownLinkFromClick(ev)
        if (anchor === null) return
        const written = anchor.getAttribute('href') ?? ''
        // A FRAGMENT-ONLY link names a place in the page SHOWN. `anchor.href`
        // resolves it against the shell's `<base href>` — the app root, i.e.
        // the ENTRY page's address — so on any other page following it as
        // resolved left the page the reader was on. The fragment goes onto the
        // current address instead.
        if (written.startsWith('#')) {
          ev.preventDefault()
          writeHistory('push', null, location.pathname + location.search + written)
          jumpToAnchor(written.slice(1) || null)
          return
        }
        const url = new URL(anchor.href, location.href)
        if (url.origin !== location.origin) return
        const key = keyOfPath(url.pathname)
        if (key === null) {
          // Not one of our pages at the base — but a root-relative `/people/`
          // that names one is still ours (see strayPageKeyOf). Route it under
          // the base instead of letting the document walk to `<origin>/people/`.
          const stray = strayLinkOf(written, pages)
          if (stray === null) return
          ev.preventDefault()
          writeHistory('push', null, `${locales ? hrefIn(shownLocale, stray.key) : `${base}/${stray.key}`}${stray.suffix}`)
          // AN ANCHOR ON THE SAME PAGE DOES NOT RE-RENDER HERE EITHER. The
          // sibling branch below guards this with `sameSurface`; without the
          // guard here, a `/people#top` link on `/people` would fetch the
          // receipt again, replace the DOM, and throw the reader to the top.
          if (stray.key === resolved && stray.suffix.startsWith('#')) {
            jumpToAnchor(stray.suffix.slice(1) || null)
            return
          }
          onChange(stray.key === resolved ? { queryOnly: true } : undefined)
          return
        }
        ev.preventDefault()
        // In an app with locales the same page in another locale is another page.
        const sameSurface = key === resolved && (!locales || pageOfPath(url.pathname)?.locale === shownLocale)
        const sameQuery = url.search === location.search
        writeHistory('push', null, url.pathname + url.search + url.hash)
        // SAME PAGE, NEW QUERY (`/product?id=12` → `?id=13`). Comparing only
        // the page key would make this a mere scroll: the address would say
        // 13 and the page keep showing 12.
        if (sameSurface && !sameQuery) {
          onChange({ queryOnly: true })
          return
        }
        // An in-page anchor on the page already shown: the address changed,
        // the surface did not. `pushState` NEVER scrolls to a fragment — that
        // is the browser's behaviour for a real navigation only — so honouring
        // the anchor is ours, and re-rendering would replace the DOM the
        // reader is looking at and send them back to the top.
        if (sameSurface) {
          jumpToAnchor(url.hash.startsWith('#') ? url.hash.slice(1) : null)
          return
        }
        onChange()
      }
      const onPop = (): void => {
        notePopped()
        onLocation()
      }
      manualScrollRestoration()
      window.addEventListener('popstate', onPop)
      document.addEventListener('click', onClick)
      detach = () => {
        window.removeEventListener('popstate', onPop)
        document.removeEventListener('click', onClick)
      }
    },
  }
}

/**
 * ONE WAY TO FOLLOW AN ADDRESS: the way a link is. The address goes on a
 * link that is clicked, so the router's own click handling decides — the
 * same code an authored `<a href>` meets — and what it does not take, the
 * browser follows as it would that link.
 */
function followAsLink(href: string): boolean {
  let url: URL
  try {
    url = new URL(href, document.baseURI)
  } catch {
    return false
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== location.origin) return false
  const link = document.createElement('a')
  link.setAttribute('href', href)
  link.hidden = true
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
  }
  return true
}

/**
 * The link a plain left-click follows in this tab, else null — a click
 * something already handled, a modified or middle click, or a link opening
 * elsewhere is the browser's.
 */
function ownLinkFromClick(ev: MouseEvent): HTMLAnchorElement | null {
  if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return null
  const target = ev.target as Element | null
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!anchor || (anchor.target && anchor.target !== '_self')) return null
  return anchor
}

/** A stray link split into the page it names and the query/fragment riding along. */
interface StrayLink {
  readonly key: string
  /** `''`, or the `?…`/`#…` tail exactly as authored. */
  readonly suffix: string
}

function strayLinkOf(href: string, pages: readonly string[]): StrayLink | null {
  const key = strayPageKeyOf(href, pages)
  if (key === null) return null
  const tail = /[?#]/.exec(href)
  return { key, suffix: tail ? href.slice(tail.index) : '' }
}

// ============================================================
// FACTORY
// ============================================================

export function createRouter(
  mode: 'hash' | 'path',
  pages: readonly string[],
  entry: string,
  options: RouterOptions = {}
): RouterHandle {
  return mode === 'path' ? createPathRouter(pages, entry, options) : createHashRouter(pages, entry, options.locales)
}
