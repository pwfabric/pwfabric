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

import { announceLocation, writeHistory } from './location-event.js'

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
  /** Takes down what the adapter put on `window` and forgets its subscribers. The adapter starts again on the next `subscribe`. */
  dispose?(): void
}

/**
 * The subscribers of an adapter. `onFirst` runs when the first one arrives and
 * returns what takes down what it started; that runs when the last one leaves
 * (or on `clear`), so a window listener lives only while someone listens.
 */
function listeners(onFirst?: () => () => void): { add(l: () => void): () => void; fire(): void; clear(): void } {
  const set = new Set<() => void>()
  let release: (() => void) | null = null
  const clear = (): void => {
    set.clear()
    release?.()
    release = null
  }
  return {
    add: (l) => {
      set.add(l)
      if (!release && onFirst) release = onFirst()
      return () => {
        set.delete(l)
        if (set.size === 0) {
          release?.()
          release = null
        }
      }
    },
    fire: () => {
      for (const l of [...set]) l()
    },
    clear,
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
    dispose: subs.clear,
    href: (address) => `#${normalise(address)}`,
    parse: (href) => (href.startsWith('#/') ? href.slice(1) : null),
  }
}

/** The page's `location.hash` as `#<prefix><address>`; history entries via `pushState`, never a reload. */
export function hashAddress(prefix = ''): AddressAdapter {
  const subs = listeners(() => {
    const onHash = (): void => subs.fire()
    const onPop = (): void => {
      announceLocation()
      subs.fire()
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('popstate', onPop)
    }
  })
  const read = (): string => {
    const m = /^#(\/.*)$/.exec(location.hash)
    return m ? (below(m[1] as string, prefix) ?? '/') : '/'
  }
  return {
    read,
    write(address, how) {
      const url = `${location.pathname}${location.search}#${prefix}${address === '/' ? '' : normalise(address)}`
      writeHistory(how, null, url)
      subs.fire()
    },
    subscribe: subs.add,
    dispose: subs.clear,
    href: (address) => `#${prefix}${address === '/' ? '' : normalise(address)}`,
    parse: (href) => (href.startsWith('#/') ? below(href.slice(1), prefix) : null),
  }
}

/** The page's path below `base` and `prefix` (`<base><prefix><address>`), with the query and hash after it. */
export function pathAddress(base: string, prefix = ''): AddressAdapter {
  const subs = listeners(() => {
    const onPop = (): void => {
      announceLocation()
      subs.fire()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })
  const root = base.replace(/\/+$/, '')
  const full = (address: string): string => `${root}${prefix}${address === '/' ? '' : normalise(address)}` || '/'
  const read = (): string => {
    const own = below(location.pathname + location.search + location.hash, `${root}${prefix}`)
    return own ?? '/'
  }
  return {
    read,
    write(address, how) {
      writeHistory(how, null, full(address))
      subs.fire()
    },
    subscribe: subs.add,
    dispose: subs.clear,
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
