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
/**
 * A short digest of a session token (FNV-1a, two lanes): names a person whose
 * id is not known yet without keeping the token itself beside the state.
 */
export function tokenDigest(token: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x811c9dc5) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/**
 * The owner an app session gives the tab's state, from its raw parts: its
 * person's id, never a joined string an id with ":" could collide in; a person
 * whose id is not known yet is known by a digest of their own token, so two
 * such people never share an owner.
 */
export function appSessionOwner(session: { readonly token: string; readonly principal?: { readonly id?: string } | undefined }): string {
  const id = session.principal?.id
  return id ? JSON.stringify(['app', id]) : JSON.stringify(['app-token', tokenDigest(session.token)])
}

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
): SurfaceSessionState & { clear(): void; claim(person: string): void; rebind(from: string, to: string): void } {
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
          return
        }
        // State nobody owned (written signed out) is now this person's: a
        // later, different person clears it.
        if (person && storage?.getItem(key) !== null && storage?.getItem(key) !== undefined) storage?.setItem(ownerKeyOf(key), person)
      } catch {
        // Storage refused: there is nothing it kept.
      }
    },
    rebind(from, to) {
      try {
        if (from && to && storage?.getItem(ownerKeyOf(key)) === from) storage?.setItem(ownerKeyOf(key), to)
      } catch {
        // Storage refused: there is nothing it kept.
      }
    },
  }
}

