/**
 * SESSION STATE: page state the visitor carries from page to page.
 *
 * A page's state is its own and ends with it; `urlState` keeps a key in the
 * page's address. Neither carries a basket from the product page to the cart
 * and on to checkout. The page declares the keys that live in the visitor's
 * session — `sessionState` in its persistence config — and every page of the
 * app that declares the same key reads and writes one value: seeded from the
 * session when the page opens (the host does that, the way it seeds the
 * address), written back whenever it changes.
 *
 * The session is the visitor's tab (`sessionStorage`), scoped by the host to
 * the app: no account, no record, nothing sent anywhere. Closing the tab ends
 * it. Any JSON value, lists and objects too — a basket is a list of lines.
 *
 * @module @pwfabric/runtime/render/session-state
 */
import * as React from 'react'
import type { BlockInteractionMode } from './types.js'

/** Where a page's session keys are kept, as its host provides it. */
export interface SurfaceSessionState {
  /** The stored values of the app's session keys. */
  read(): Readonly<Record<string, unknown>>
  /** Stores the changed keys; `undefined` or `null` removes one. */
  write(changes: Readonly<Record<string, unknown>>): void
}

/** Writes the declared `sessionState` keys to the session whenever they change. */
export function useSessionStateSync(
  keys: readonly string[] | undefined,
  state: Readonly<Record<string, unknown>>,
  session: SurfaceSessionState | undefined,
  interactionMode: BlockInteractionMode
): void {
  const watched = keys && keys.length > 0 ? keys : undefined
  // The values as last seen, so only a CHANGE is written: the first render
  // holds what the session seeded.
  const seen = React.useRef<Record<string, string> | null>(null)
  const values = watched ? watched.map((k) => jsonOf(state[k])) : []
  const signature = JSON.stringify(values)
  React.useEffect(() => {
    if (!watched || !session || interactionMode === 'inert') return
    const now: Record<string, string> = {}
    watched.forEach((k, i) => (now[k] = values[i] as string))
    const before = seen.current
    seen.current = now
    if (before === null) return
    const changed: Record<string, unknown> = {}
    for (const k of watched) if (now[k] !== before[k]) changed[k] = state[k]
    if (Object.keys(changed).length > 0) session.write(changed)
    // `values` is captured through `signature`, the keys through their join.
  }, [signature, session, interactionMode, watched?.join('\n')])
}

const jsonOf = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? 'undefined'
  } catch {
    return 'unserialisable'
  }
}
