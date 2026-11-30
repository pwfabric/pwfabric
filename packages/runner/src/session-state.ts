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
export function browserSessionState(key: string, storage: Storage | undefined = globalThis.sessionStorage): SurfaceSessionState {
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
        if (Object.keys(next).length === 0) storage?.removeItem(key)
        else storage?.setItem(key, text)
      } catch {
        // Storage refused or a value is not JSON: the page goes on without it.
      }
    },
  }
}

