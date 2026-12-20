/**
 * Yesterday's rows while today's load.
 *
 * The runtime renderer accepts a `dataCache` and seeds a page's sources from
 * it on the first frame, then re-fetches (see
 * `@pwfabric/runtime` `SurfaceDataCache`). This is the
 * published app's copy of that cache: sessionStorage, scoped to the app,
 * bounded to the most recent entries, and never a reason for a page to fail —
 * a storage that refuses to write is treated as empty.
 *
 * THE ROWS BELONG TO A PERSON. They were read with somebody's credential, so
 * the cache is used as that person (`as`), and what another one left is dropped
 * first: a sign-out this tab only learns of at its next page start, or somebody
 * else signing in, never shows the last person's rows. An answer still on its
 * way when the person changed writes nothing.
 *
 * sessionStorage on purpose: it lives as long as the tab, which is exactly
 * how long "I was just on that page" is true, and it is dropped with the
 * session the way the visitor's tokens are.
 */
import type { KeyValueStorage } from './pkce.js'

export interface DataCache {
  /** The cache as `person` (`''`: nobody signed in). Good until somebody else uses it, or {@link clear}. */
  as(person: string): { get(key: string): unknown; set(key: string, value: unknown): void }
  /**
   * Drop every entry of this app. Called on sign-out: the rows were read with
   * the previous visitor's credential and must not paint for the next one.
   */
  clear(): void
}

const DEFAULT_MAX_ENTRIES = 40

/**
 * A `blob:` address lives and dies with the document that made it. Rows a
 * connector bound to blob URLs (authenticated pictures) were cached with them,
 * and the next page load painted dead addresses (net::ERR_FILE_NOT_FOUND) on
 * its first frame. They are written empty: the first frame has no picture
 * there, and the fresh read fills it.
 */
function withoutBlobAddresses(json: string): string {
  return json.replace(/blob:[A-Za-z0-9:/._~%-]+/g, '')
}

/** A person as the cache notes them: told apart, not named (FNV-1a). */
function markOf(person: string): string {
  let h = 2166136261
  for (let i = 0; i < person.length; i++) h = Math.imul(h ^ person.charCodeAt(i), 16777619)
  return person === '' ? 'nobody' : (h >>> 0).toString(36)
}

export function sessionDataCache(
  storage: KeyValueStorage,
  appId: string,
  options: { readonly maxEntries?: number } = {}
): DataCache {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const prefix = `pwapp_data:${appId}:`
  const indexKey = `pwapp_data_index:${appId}`

  const readIndex = (): string[] => {
    try {
      const raw = storage.getItem(indexKey)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
    } catch {
      return []
    }
  }

  const ownerKey = `pwapp_data_owner:${appId}`
  /** Whose rows these are, while this page uses them; undefined after {@link DataCache.clear}. */
  let owner: string | undefined

  const rows = {
    get(key: string): unknown {
      try {
        const raw = storage.getItem(prefix + key)
        return raw === null ? undefined : (JSON.parse(raw) as unknown)
      } catch {
        return undefined
      }
    },
    set(key: string, value: unknown): void {
      try {
        const index = readIndex().filter((k) => k !== key)
        index.push(key)
        while (index.length > maxEntries) {
          const evicted = index.shift()
          if (evicted !== undefined) storage.removeItem(prefix + evicted)
        }
        storage.setItem(prefix + key, withoutBlobAddresses(JSON.stringify(value)))
        storage.setItem(indexKey, JSON.stringify(index))
      } catch {
        // A full or refusing storage is an empty cache, not a broken page.
      }
    },
  }

  const cache: DataCache = {
    as(person) {
      const mark = markOf(person)
      if (owner !== mark) {
        let left: string | null | undefined
        try {
          left = storage.getItem(ownerKey)
        } catch {
          /* nothing readable is nobody's */
        }
        if (left !== mark) cache.clear()
        owner = mark
        try {
          storage.setItem(ownerKey, mark)
        } catch {
          // Whose they are cannot be kept: no rows for a next page to mistake.
          cache.clear()
        }
      }
      return {
        get: (key) => (owner === mark ? rows.get(key) : undefined),
        set: (key, value) => {
          if (owner === mark) rows.set(key, value)
        },
      }
    },
    clear() {
      owner = undefined
      // Each removal on its own: one refusal must not leave the rest behind.
      for (const key of readIndex()) {
        try {
          storage.removeItem(prefix + key)
        } catch {
          /* best effort */
        }
      }
      // The owner's mark goes too: on a shared computer it would let a guess at who was here be tested.
      for (const key of [indexKey, ownerKey]) {
        try {
          storage.removeItem(key)
        } catch {
          /* best effort */
        }
      }
    },
  }
  return cache
}
