/**
 * Address adapters: where a mounted app's address lives.
 *
 * `mountApp` never reads `location` itself. The host gives it an adapter: the
 * page's own hash or path (under a prefix, so several apps and the host share
 * one address), or memory (nothing visible). An address here is app-relative:
 * `/<page>?<query>#<anchor>`; `/` is the entry.
 *
 * @module @pwfabric/runner/address-adapters
 */

export type WriteHow = 'push' | 'replace'

export interface AddressAdapter {
  /** The app's own address now (`/orders?x=1#top`; `/` for the entry). */
  read(): string
  /** Makes `address` the app's address. Subscribers (the writer's too) are told. */
  write(address: string, how: WriteHow): void
  /** Called when the address changed, by this adapter or from outside. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** The `href` a link to an app-relative address carries. */
  href(address: string): string
  /** The app-relative address an `href` names, or null when it is not one of this app's. */
  parse(href: string): string | null
}

function listeners(): { add(l: () => void): () => void; fire(): void } {
  const set = new Set<() => void>()
  return {
    add: (l) => {
      set.add(l)
      return () => set.delete(l)
    },
    fire: () => {
      for (const l of [...set]) l()
    },
  }
}

const normalise = (address: string): string => (address === '' || address.startsWith('?') || address.startsWith('#') ? `/${address}` : address)

/** `rest` of `full` below `prefix` (a whole segment), or null when `full` is not below it. */
function below(full: string, prefix: string): string | null {
  if (prefix === '') return full
  if (!full.startsWith(prefix)) return null
  const rest = full.slice(prefix.length)
  return rest === '' || /^[/?#]/.test(rest) ? normalise(rest) : null
}

/** An address kept in memory: invisible to the page, which is what a hosted app inside a hub wants when the hub owns the real one. */
export function memoryAddress(initial = '/'): AddressAdapter {
  let value = normalise(initial)
  const subs = listeners()
  return {
    read: () => value,
    write(address) {
      value = normalise(address)
      subs.fire()
    },
    subscribe: subs.add,
    href: (address) => `#${normalise(address)}`,
    parse: (href) => (href.startsWith('#/') ? href.slice(1) : null),
  }
}

/** The page's `location.hash` as `#<prefix><address>`; history entries via `pushState`, never a reload. */
export function hashAddress(prefix = ''): AddressAdapter {
  const subs = listeners()
  let started = false
  const start = (): void => {
    if (started) return
    started = true
    window.addEventListener('hashchange', () => subs.fire())
    window.addEventListener('popstate', () => subs.fire())
  }
  const read = (): string => {
    const m = /^#(\/.*)$/.exec(location.hash)
    return m ? (below(m[1] as string, prefix) ?? '/') : '/'
  }
  return {
    read,
    write(address, how) {
      const url = `${location.pathname}${location.search}#${prefix}${address === '/' ? '' : normalise(address)}`
      if (how === 'push') history.pushState(null, '', url)
      else history.replaceState(null, '', url)
      subs.fire()
    },
    subscribe(l) {
      start()
      return subs.add(l)
    },
    href: (address) => `#${prefix}${address === '/' ? '' : normalise(address)}`,
    parse: (href) => (href.startsWith('#/') ? below(href.slice(1), prefix) : null),
  }
}

/** The page's path below `base` and `prefix` (`<base><prefix><address>`), with the query and hash after it. */
export function pathAddress(base: string, prefix = ''): AddressAdapter {
  const subs = listeners()
  let started = false
  const start = (): void => {
    if (started) return
    started = true
    window.addEventListener('popstate', () => subs.fire())
  }
  const root = base.replace(/\/+$/, '')
  const full = (address: string): string => `${root}${prefix}${address === '/' ? '' : normalise(address)}` || '/'
  const read = (): string => {
    const own = below(location.pathname + location.search + location.hash, `${root}${prefix}`)
    return own ?? '/'
  }
  return {
    read,
    write(address, how) {
      if (how === 'push') history.pushState(null, '', full(address))
      else history.replaceState(null, '', full(address))
      subs.fire()
    },
    subscribe(l) {
      start()
      return subs.add(l)
    },
    href: full,
    parse(href) {
      let url: URL
      try {
        url = new URL(href, location.href)
      } catch {
        return null
      }
      if (url.origin !== location.origin) return null
      return below(url.pathname + url.search + url.hash, `${root}${prefix}`)
    },
  }
}

/** An app that lives under `prefix` of another address (the hub's `/<appId>`): reads and writes through `outer`. */
export function prefixedAddress(outer: AddressAdapter, prefix: string): AddressAdapter {
  return {
    read: () => below(outer.read(), prefix) ?? '/',
    write: (address, how) => outer.write(`${prefix}${address === '/' ? '' : normalise(address)}`, how),
    subscribe: (l) => outer.subscribe(l),
    href: (address) => outer.href(`${prefix}${address === '/' ? '' : normalise(address)}`),
    parse(href) {
      const o = outer.parse(href)
      return o === null ? null : below(o, prefix)
    },
  }
}
