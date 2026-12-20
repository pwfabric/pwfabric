/**
 * ONE SIGN-IN, SEVERAL TABS (session-protocol §3.3).
 *
 * A duplicated tab starts with a copy of `sessionStorage`, so several tabs can
 * hold one refresh token. An issuer that rotates retires the token it is given,
 * and one that detects reuse ends the sign-in for every tab. So a tab must never
 * send a token another tab has already used, also when it was not there to hear
 * of it: it loads for the first time while the other reloads.
 *
 * Each sign-in has a random id and counts its rotations, kept beside the refresh
 * token in `sessionStorage` (the same copy, the same life). How far each sign-in
 * has come is noted in `localStorage`, where every tab sees it: a tab whose count
 * is behind holds a used token, and asks the other tabs for the new one over the
 * channel the rotation is announced on.
 *
 * WHAT `localStorage` HOLDS, AND WHY THERE. Two notes, no token, no name: the
 * rotation count of the last sign-ins, under a short digest of their random id,
 * and when the person last signed out. They have to outlive the tab that writes
 * them, or a tab that loads a moment later sends a used token, or signs a person
 * in again who signed out in another tab. No token is ever put there.
 *
 * Without `localStorage` or a channel a tab only knows less: it sends the token
 * it has, as every tab did before.
 *
 * @module @pwfabric/runner/auth-tabs
 */

/** A sign-in as a tab holds it, beside its refresh token. */
export interface SignInRecord {
  /** Random, made at sign-in. Never leaves the tabs that share the sign-in. */
  readonly id: string
  /** How many times its refresh token was rotated. */
  readonly turn: number
  /** When the person signed in (ms); 0 for a sign-in older than this record. */
  readonly at: number
  /** A digest of who signed in, salted with `id`: a silent sign-in must bring back the same person. */
  readonly who?: string
}

interface Held {
  readonly record: SignInRecord
  readonly token: string
}

/** The sign-ins whose count is kept: enough for the tabs of one person. */
const MAX_NOTED = 20
/** How long a tab waits for another one to hand it the new token (ms), and how often it asks meanwhile. */
const ASK_FOR_MS = 1000
const ASK_EVERY_MS = 100

export function newSignIn(): SignInRecord {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return { id: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''), turn: 0, at: Date.now() }
}

/** The digest of a person in one sign-in. */
export async function digestOf(record: Pick<SignInRecord, 'id'>, sub: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${record.id}|${sub}`)))
  return btoa(String.fromCharCode(...bytes))
}

/** 32 bits of a 128-bit random id (FNV-1a): enough to tell 20 sign-ins apart, nothing to learn the id from. */
function shortOf(id: string): string {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

function storageOf(kind: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    return (globalThis as unknown as Record<string, Storage | undefined>)[kind]
  } catch {
    return undefined // a browser that forbids it throws on the read
  }
}

function readJson(storage: Storage | undefined, key: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function writeJson(storage: Storage | undefined, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value))
  } catch {
    /* full or forbidden: the other tabs know less, nothing else */
  }
}

export interface AuthTabs {
  /** The record beside the stored refresh token. */
  stored(): SignInRecord | undefined
  store(record: SignInRecord): void
  forget(): void
  /** Notes that `record` rotated `from` into `to`, and tells the other tabs. */
  rotated(record: SignInRecord, from: string, to: string): void
  /** Whether another tab has rotated this sign-in further than `record`. */
  behind(record: SignInRecord): boolean
  /** Asks the other tabs for a newer token of the sign-in; undefined when none answers in time. */
  ask(record: SignInRecord): Promise<Held | undefined>
  /** The person signed out here: noted for every tab, told to those that share the sign-in. */
  signedOut(record: SignInRecord | undefined): void
  /** Whether the person signed out of this very sign-in, in any tab. */
  signedOutOf(record: Pick<SignInRecord, 'id'>): boolean
  /**
   * Whether the person is known not to have signed out of the app, in any tab
   * and of any sign-in, since `at`. False where `localStorage` cannot be used:
   * then nobody knows.
   */
  stayedSince(at: number): boolean
}

export function createAuthTabs(
  scopeKey: string,
  hooks: {
    /** What this tab holds now: its session's, or while it boots its storage's. */
    readonly held: () => Held | undefined
    /** Another tab rotated the token this tab holds. */
    readonly onRotated: (from: string, to: string, turn: number | undefined) => void
    /** The person signed out of this sign-in in another tab. */
    readonly onSignedOut: (id: string) => void
    /** A host brokers the tokens: nothing is stored, told or asked. */
    readonly off: () => boolean
  }
): AuthTabs {
  const recordKey = `pwapp_pkce_signin:${scopeKey}`
  const turnsKey = `pwapp_pkce_turns:${scopeKey}`
  const outKey = `pwapp_pkce_out:${scopeKey}`
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`pwapp-auth:${scopeKey}`) : null
  let waiting: ((held: Held) => void) | undefined

  const tell = (message: Record<string, unknown>): void => {
    if (hooks.off()) return
    try {
      channel?.postMessage(message)
    } catch {
      /* a closed channel: the other tabs are on their own */
    }
  }

  channel?.addEventListener('message', (event: MessageEvent) => {
    const m = event.data as { type?: unknown; from?: unknown; to?: unknown; id?: unknown; turn?: unknown; token?: unknown } | null
    if (!m || hooks.off()) return
    const turn = typeof m.turn === 'number' ? m.turn : undefined
    if (m.type === 'rotated' && typeof m.from === 'string' && typeof m.to === 'string') hooks.onRotated(m.from, m.to, turn)
    else if (typeof m.id !== 'string') return
    else if (m.type === 'signed-out') hooks.onSignedOut(m.id)
    else if (m.type === 'ask' && turn !== undefined) {
      // Only a tab that knows the sign-in's id asks for it, and only a newer token is an answer.
      const held = hooks.held()
      if (held && held.record.id === m.id && held.record.turn > turn) tell({ type: 'have', id: m.id, turn: held.record.turn, token: held.token })
    } else if (m.type === 'have' && turn !== undefined && typeof m.token === 'string') {
      const record = hooks.held()?.record
      if (record && record.id === m.id && turn > record.turn) waiting?.({ record: { ...record, turn }, token: m.token })
    }
  })

  const outOf = (): string[] => {
    const of = readJson(storageOf('localStorage'), outKey)?.['of']
    return Array.isArray(of) ? of.filter((id): id is string => typeof id === 'string') : []
  }
  const turns = (): Record<string, unknown> => readJson(storageOf('localStorage'), turnsKey) ?? {}

  return {
    stored() {
      const r = readJson(storageOf('sessionStorage'), recordKey)
      if (!r || typeof r['id'] !== 'string' || typeof r['turn'] !== 'number' || typeof r['at'] !== 'number') return undefined
      return { id: r['id'], turn: r['turn'], at: r['at'], ...(typeof r['who'] === 'string' ? { who: r['who'] } : {}) }
    },
    store: (record) => writeJson(storageOf('sessionStorage'), recordKey, record),
    forget() {
      try {
        storageOf('sessionStorage')?.removeItem(recordKey)
      } catch {
        /* nothing stored */
      }
    },
    rotated(record, from, to) {
      if (hooks.off()) return
      // [turn, when]: the oldest go first.
      const kept = Object.entries(turns())
        .filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && typeof e[1][0] === 'number' && typeof e[1][1] === 'number' && e[0] !== shortOf(record.id))
        .sort((a, b) => b[1][1] - a[1][1])
        .slice(0, MAX_NOTED - 1)
      writeJson(storageOf('localStorage'), turnsKey, Object.fromEntries([[shortOf(record.id), [record.turn, Date.now()]], ...kept]))
      tell({ type: 'rotated', from, to, turn: record.turn })
    },
    behind(record) {
      const noted = turns()[shortOf(record.id)]
      return Array.isArray(noted) && typeof noted[0] === 'number' && noted[0] > record.turn
    },
    ask(record) {
      if (!channel || hooks.off()) return Promise.resolve(undefined)
      return new Promise((resolve) => {
        const ask = (): void => tell({ type: 'ask', id: record.id, turn: record.turn })
        const done = (held: Held | undefined): void => {
          clearInterval(again)
          clearTimeout(end)
          waiting = undefined
          resolve(held)
        }
        // Asked again: the tab that has it may be loading its page just now.
        const again = setInterval(ask, ASK_EVERY_MS)
        const end = setTimeout(() => done(undefined), ASK_FOR_MS)
        waiting = done
        ask()
      })
    },
    signedOut(record) {
      if (hooks.off()) return
      const before = outOf().filter((id) => !record || id !== shortOf(record.id))
      writeJson(storageOf('localStorage'), outKey, { at: Date.now(), of: [...(record ? [shortOf(record.id)] : []), ...before].slice(0, MAX_NOTED) })
      if (record) tell({ type: 'signed-out', id: record.id })
    },
    signedOutOf: (record) => outOf().includes(shortOf(record.id)),
    stayedSince(at) {
      const storage = storageOf('localStorage')
      try {
        if (!storage) return false
        storage.setItem(`${outKey}:probe`, '1')
        storage.removeItem(`${outKey}:probe`)
      } catch {
        return false
      }
      const out = readJson(storage, outKey)
      return !(typeof out?.['at'] === 'number' && out['at'] >= at)
    },
  }
}
