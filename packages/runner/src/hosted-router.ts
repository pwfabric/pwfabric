/**
 * The hosted router: a {@link RouterHandle} over an {@link AddressAdapter}, for
 * an app mounted into an element instead of owning the page.
 *
 * It reads and writes only through the adapter and listens for link clicks only
 * inside its root element. It never touches `location`, `history` or `document`
 * level listeners (`router.ts` is the one that does, for a standalone app).
 *
 * @module @pwfabric/runner/hosted-router
 */
import type { ToHref } from './helpers.js'
import { pageAddresses, type RouteChange, type RouterHandle, type RouterLocales } from './router.js'
import type { AddressAdapter } from './address-adapters.js'

const split = (address: string): { path: string; query: string; anchor: string | null } => {
  const m = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(address) as RegExpExecArray
  return { path: (m[1] ?? '').replace(/^\/+|\/+$/g, ''), query: m[2] ?? '', anchor: m[3] ?? null }
}

export function createHostedRouter(
  adapter: AddressAdapter,
  pages: readonly string[],
  entry: string,
  root: HTMLElement,
  locales?: RouterLocales,
  /** The host's first refusal on a link: true when it took the link (a link to a sibling app). */
  foreign?: (href: string) => boolean
): RouterHandle {
  const book = pageAddresses(pages, entry, locales)
  let shownLocale: string | undefined = locales?.declaration.defaultLocale
  let lastSeen = adapter.read()
  let lastId: string | null = null
  let off: Array<() => void> = []
  let onChange: ((change?: RouteChange) => void) | null = null

  const lookup = (): { key: string | null; locale: string | undefined } => book.lookup(split(adapter.read()).path)
  const idOf = (): string => {
    const f = lookup()
    return `${f.locale ?? ''}\u0000${f.key ?? `\u0001${split(adapter.read()).path}`}`
  }
  const hrefIn = (locale: string | undefined, key: string): string => adapter.href(`/${book.addressOf(key, locale)}`)

  /** Tells the app the address changed (`address` is what the adapter holds now). */
  const changed = (): void => {
    const now = adapter.read()
    if (now === lastSeen) return
    lastSeen = now
    const id = idOf()
    const queryOnly = id === lastId
    lastId = id
    onChange?.(queryOnly ? { queryOnly: true } : {})
  }
  const go = (address: string, how: 'push' | 'replace'): void => adapter.write(address, how)

  const scrollToAnchor = (anchor: string | null): boolean => {
    if (!anchor) return false
    const el = root.querySelector<HTMLElement>(`[id="${anchor.replace(/"/g, '\\"')}"],[data-block-id="${anchor.replace(/"/g, '\\"')}"]`)
    el?.scrollIntoView?.()
    return Boolean(el)
  }

  /**
   * The app address a link names. A link in its host-level form (`/shop/orders`, `#/orders`) goes through the
   * adapter; one the app authored (`/orders?x=1`: an absolute path of the app, as in a standalone page) is the app's own
   * address as written. Anything else (another origin, `mailto:`) is not this router's.
   */
  const addressOf = (href: string): string | null => {
    const hosted = adapter.parse(href)
    if (hosted !== null) return hosted
    return /^\/(?!\/)/.test(href) ? href : null
  }

  const router: RouterHandle = {
    mode: 'hash',
    base: '/',
    current() {
      const f = lookup()
      if (f.key !== null && locales) shownLocale = f.locale
      return f.key
    },
    query: () => split(adapter.read()).query,
    fragment: () => split(adapter.read()).anchor ?? '',
    writeQuery(query, how) {
      const cur = split(adapter.read())
      const next = `/${cur.path}${query ? `?${query}` : ''}${cur.anchor ? `#${cur.anchor}` : ''}`
      lastSeen = next
      adapter.write(next, how)
      lastSeen = adapter.read()
    },
    toHref: ((key: string) => hrefIn(shownLocale, key)) as ToHref,
    locale: () => shownLocale,
    hrefIn,
    applyScroll() {
      const { anchor } = split(adapter.read())
      if (!scrollToAnchor(anchor)) {
        if (lastId !== null && (root as { scrollIntoView?: () => void }).scrollIntoView && !(root.getBoundingClientRect().top >= 0)) root.scrollIntoView()
      }
    },
    anchored() {
      const { anchor } = split(adapter.read())
      return anchor ? root.querySelector<HTMLElement>(`[id="${anchor.replace(/"/g, '\\"')}"]`) : null
    },
    start(cb) {
      onChange = cb
      lastSeen = adapter.read()
      lastId = idOf()
      off.push(adapter.subscribe(changed))
      const click = (ev: MouseEvent): void => {
        if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return
        const a = (ev.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
        if (!a || !root.contains(a) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
        const href = a.getAttribute('href') as string
        if (href.startsWith('#') && !href.startsWith('#/')) {
          ev.preventDefault()
          scrollToAnchor(href.slice(1))
          return
        }
        if (foreign?.(href)) {
          ev.preventDefault()
          return
        }
        const addr = addressOf(href)
        if (addr === null) return
        ev.preventDefault()
        go(addr, 'push')
      }
      root.addEventListener('click', click)
      off.push(() => root.removeEventListener('click', click))
    },
    keyOf(href) {
      const addr = addressOf(href)
      return addr === null ? null : book.lookup(split(addr).path).key
    },
    follow(href) {
      if (href.startsWith('#') && !href.startsWith('#/')) return scrollToAnchor(href.slice(1)) || true
      if (foreign?.(href)) return true
      const addr = addressOf(href)
      if (addr === null) return false
      go(addr, 'push')
      return true
    },
    stop() {
      for (const f of off) f()
      off = []
      onChange = null
    },
  }
  return router
}
