/**
 * The visitor's session for an app's `sessionState` keys (runtime
 * render/session-state.ts): the tab's `sessionStorage`, under one key per app.
 *
 * @module @pwfabric/runner/session-state
 */
import type { SurfaceSessionState } from '@pwfabric/runtime'

/** The most a session may hold, in characters of JSON: a basket, not a database. */
export const SESSION_STATE_MAX_CHARS = 64_000

/**
 * A session kept in the visitor's tab under `key`. A browser that refuses
 * storage (private mode, a sandboxed frame, a quota) leaves the page working
 * without it: read gives nothing, write keeps nothing.
 */
/** Where an app's session is kept in the tab, and beside it who wrote it. */
export const sessionStateKey = (appId: string): string => `pwapp_state:${appId}`
const ownerKeyOf = (key: string): string => `${key}:owner`

/**
 * Forgets an app's session and its owner in `storage` (an expired sign-in
 * read back from the tab is no one's: app-session.ts calls it).
 */
export function forgetSessionState(storage: Pick<Storage, 'removeItem'> | undefined, appId: string): void {
  try {
    storage?.removeItem(sessionStateKey(appId))
    storage?.removeItem(ownerKeyOf(sessionStateKey(appId)))
  } catch {
    // Storage refused: there is nothing it kept.
  }
}

/**
 * THE SESSION BELONGS TO WHOEVER WROTE IT. `ownerOf` names the person signed
 * in (`''` for nobody); each write by a signed-in person records them beside
 * the session. `claim(person)` clears it when it was written by someone else:
 * a session that expired, or a tab closed without signing out, left one
 * person's basket for the next person who signed in on that computer. A
 * session written by nobody carries into the first sign-in, on purpose.
 */
export function browserSessionState(
  key: string,
  storage: Storage | undefined = globalThis.sessionStorage,
  ownerOf: () => string = () => ''
): SurfaceSessionState & { clear(): void; claim(person: string): void } {
  const load = (): Record<string, unknown> => {
    try {
      const raw = storage?.getItem(key)
      if (!raw) return {}
      const value = JSON.parse(raw) as unknown
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }
  return {
    read: load,
    write(changes) {
      const next = { ...load() }
      for (const [k, v] of Object.entries(changes)) {
        if (v === undefined || v === null) delete next[k]
        else next[k] = v
      }
      try {
        const text = JSON.stringify(next)
        if (text.length > SESSION_STATE_MAX_CHARS) return
        if (Object.keys(next).length === 0) {
          storage?.removeItem(key)
          storage?.removeItem(ownerKeyOf(key))
        } else {
          storage?.setItem(key, text)
          const person = ownerOf()
          if (person) storage?.setItem(ownerKeyOf(key), person)
        }
      } catch {
        // Storage refused or a value is not JSON: the page goes on without it.
      }
    },
    /**
     * Forgets the whole session. Called on sign-out: a basket, a draft, a step
     * of a form belong to the person who made them, and the next person at a
     * shared computer must not find them in the same tab.
     */
    clear() {
      try {
        storage?.removeItem(key)
        storage?.removeItem(ownerKeyOf(key))
      } catch {
        // Storage refused: there is nothing it kept.
      }
    },
    claim(person) {
      try {
        const owner = storage?.getItem(ownerKeyOf(key))
        if (owner !== null && owner !== undefined && owner !== person) {
          storage?.removeItem(key)
          storage?.removeItem(ownerKeyOf(key))
        }
      } catch {
        // Storage refused: there is nothing it kept.
      }
    },
  }
}

