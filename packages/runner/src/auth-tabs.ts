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
 * and how often the person signed out, and of which of them. They have to
 * outlive the tab that writes them, or a tab that loads a moment later sends a
 * used token, or signs a person in again who signed out in another tab. No token
 * is ever put there.
 *
 * THE SIGN-OUT NOTE MUST NOT GET LOST. It counts, so no clock matters. It has
 * one length from the sign-in on, so there is room for it when the storage has
 * filled up since; if it still cannot be written it is taken away. Each note has
 * a random mark, and a sign-in remembers the one it began with: at a page start
 * a note that is gone, or is another one, reads as a sign-out.
 *
 * An app may empty `localStorage` in the middle of a visit. That signs nobody
 * out: every tab remembers the note as it last knew it, with the sign-outs it
 * heard of, and writes that back. So a note written back names whoever signed
 * out, and a tab that could not have heard (no channel) writes none.
 *
 * Without `localStorage` or a channel a tab only knows less: it sends the token
 * it has, as every tab did before, and never signs in silently.
 *
 * @module @pwfabric/runner/auth-tabs
 */

/** A sign-in as a tab holds it, beside its refresh token. */
export interface SignInRecord {
  /** Random, made at sign-in. Never leaves the tabs that share the sign-in. */
  readonly id: string
  /** How many times its refresh token was rotated. */
  readonly turn: number
  /**
   * The mark of the sign-out note when this sign-in began, and how often the
   * person had signed out of the app by then. Absent when there could be no
   * note: then nobody knows later either.
   */
  readonly mark?: string
  readonly outs?: number
  /** A digest of who signed in, salted with `id`: a silent sign-in must bring back the same person. */
  readonly who?: string
}

interface Held {
  readonly record: SignInRecord
  readonly token: string
}

/** The sign-ins whose count is kept: enough for the tabs of one person. */
const MAX_NOTED = 20
/** The length each note is written at: that of a full one, whatever it holds. */
const OUT_ROOM = 320
const TURNS_ROOM = 900
/** How long a tab waits for another one to hand it the new token (ms), and how often it asks meanwhile. */
const ASK_FOR_MS = 1000
const ASK_EVERY_MS = 100

const randomHex = (bytes: number): string => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

export const newSignIn = (): SignInRecord => ({ id: randomHex(16), turn: 0 })

/** The sign-out note: which one it is, how often the person signed out, and of which sign-ins last. */
interface SignOutNote {
  readonly mark: string
  readonly count: number
  readonly of: readonly string[]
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

/** Whether it was written: a full or forbidden storage refuses. */
function writeJson(storage: Storage | undefined, key: string, value: object, room = 0): boolean {
  try {
    if (!storage) return false
    const bare = JSON.stringify({ ...value, room: '' })
    storage.setItem(key, room > 0 ? JSON.stringify({ ...value, room: ' '.repeat(Math.max(0, room - bare.length)) }) : JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function drop(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key)
  } catch {
    /* nothing to drop */
  }
}

export interface AuthTabs {
  /** The record beside the stored refresh token. */
  stored(): SignInRecord | undefined
  store(record: SignInRecord): void
  forget(): void
  /** Notes that `record` rotated `from` into `to`, and tells the other tabs. */
  rotated(record: SignInRecord, from: string, to: string): void
  /** Notes and tells that `token` is the sign-in's now, whatever token another tab holds: it was signed in anew, silently. */
  renewed(record: SignInRecord, token: string): void
  /** Whether another tab has rotated this sign-in further than `record`. */
  behind(record: SignInRecord): boolean
  /** The highest rotation count noted for the sign-in; 0 without a note. */
  turnOf(id: string): number
  /** Asks the other tabs for the newest token of the sign-in; undefined when no tab that has it answers in time. */
  ask(record: SignInRecord): Promise<Held | undefined>
  /** The person signed out here: noted for every tab, told to those that share the sign-in. */
  signedOut(record: SignInRecord | undefined): void
  /** Makes sure there is a sign-out note, with its room, and answers what a sign-in that begins now remembers of it; nothing when it cannot be kept. */
  reserve(): Pick<SignInRecord, 'mark' | 'outs'>
  /** Writes back what this tab knows of the sign-out note and the storage has lost. For a page with a live session. */
  keep(): void
  /** Whether the person signed out of this very sign-in, in any tab. What ends a visit. */
  signedOutOf(record: SignInRecord): boolean
  /**
   * Whether an answer, or a page, that comes late finds this sign-in over: signed out of, so many sign-outs ago that
   * the note no longer names it, or begun with another note than the one there is.
   */
  ended(record: SignInRecord): boolean
  /**
   * Whether a page that starts, or wakes up, may no longer go on with this sign-in: it has ended, or the note that
   * would say so is gone. Such a page heard nothing: only the storage counts, and what it knew is dropped.
   */
  over(record: SignInRecord | undefined): boolean
  /** Whether the person is known not to have signed out of the app, in any tab and of any sign-in, since this one began. */
  stayed(record: SignInRecord): boolean
}

export function createAuthTabs(
  scopeKey: string,
  hooks: {
    /** What this tab holds now: its session's, or while it boots its storage's. */
    readonly held: () => Held | undefined
    /** Another tab rotated the token this tab holds. */
    readonly onRotated: (from: string, to: string, turn: number | undefined) => void
    /** Another tab signed this sign-in in anew. */
    readonly onRenewed: (id: string, token: string, turn: number) => void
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

  /** A tab that waits for an answer may be told the newest token in the ordinary way meanwhile: then it has it. */
  const caughtUp = (): void => {
    const held = waiting ? hooks.held() : undefined
    if (held && !behind(held.record)) waiting?.(held)
  }

  channel?.addEventListener('message', (event: MessageEvent) => {
    const m = event.data as { type?: unknown; from?: unknown; to?: unknown; id?: unknown; turn?: unknown; token?: unknown } | null
    if (!m || hooks.off()) return
    const turn = typeof m.turn === 'number' && Number.isInteger(m.turn) && m.turn >= 0 ? m.turn : undefined
    if (m.type === 'rotated' && typeof m.from === 'string' && typeof m.to === 'string') {
      hooks.onRotated(m.from, m.to, turn)
      caughtUp()
    } else if (typeof m.id !== 'string') return
    else if (m.type === 'signed-out') {
      heardOf(m.id)
      hooks.onSignedOut(m.id)
    }
    else if (m.type === 'renewed' && turn !== undefined && typeof m.token === 'string') {
      hooks.onRenewed(m.id, m.token, turn)
      caughtUp()
    }
    else if (m.type === 'ask' && turn !== undefined) {
      // Only a tab that knows the sign-in's id asks for it, and only the newest token is an answer: a tab in the middle holds a used one itself.
      const held = hooks.held()
      if (held && held.record.id === m.id && held.record.turn > turn && !behind(held.record)) tell({ type: 'have', id: m.id, turn: held.record.turn, token: held.token })
    } else if (m.type === 'have' && turn !== undefined && typeof m.token === 'string') {
      const record = hooks.held()?.record
      // Anything older than what is noted is used: go on waiting.
      if (record && record.id === m.id && turn > record.turn && !behind({ ...record, turn })) waiting?.({ record: { ...record, turn }, token: m.token })
    }
  })

  /** The sign-out note as this tab last knew it, with what it heard. */
  let known: SignOutNote | undefined
  const readNote = (): SignOutNote | undefined => {
    const note = readJson(storageOf('localStorage'), outKey)
    if (!note || typeof note['mark'] !== 'string' || typeof note['count'] !== 'number' || !Array.isArray(note['of'])) return undefined
    return { mark: note['mark'], count: note['count'], of: note['of'].filter((id): id is string => typeof id === 'string') }
  }
  /** The stored note, and nothing this tab knows of it left out; undefined when there is none. */
  const note = (): SignOutNote | undefined => {
    const stored = readNote()
    if (!stored) return undefined
    known = known?.mark === stored.mark ? { ...stored, count: Math.max(stored.count, known.count), of: [...new Set([...stored.of, ...known.of])].slice(0, MAX_NOTED) } : stored
    return known
  }
  const writeNote = (next: SignOutNote): boolean => {
    known = next
    return writeJson(storageOf('localStorage'), outKey, next, OUT_ROOM)
  }
  /** The note with one more sign-out. */
  const withSignOut = (before: SignOutNote, ids: readonly string[]): SignOutNote => ({
    mark: before.mark,
    count: before.count + 1,
    of: [...ids, ...before.of.filter((id) => !ids.includes(id))].slice(0, MAX_NOTED),
  })
  /** Another tab signed out and noted it; should the note have been lost since, this tab knows it still. */
  const heardOf = (id: string): void => {
    const before = note() ?? known
    if (before && !before.of.includes(shortOf(id))) writeNote(withSignOut(before, [shortOf(id)]))
    else keep()
  }
  const keep = (): void => {
    if (!channel || hooks.off()) return
    const stored = readNote()
    const whole = note() ?? known
    if (whole && (!stored || stored.count < whole.count || whole.of.some((id) => !stored.of.includes(id)))) writeNote(whole)
  }
  const turns = (): Record<string, unknown> => readJson(storageOf('localStorage'), turnsKey) ?? {}
  const turnOf = (id: string): number => {
    const noted = turns()[shortOf(id)]
    return Array.isArray(noted) && typeof noted[0] === 'number' ? noted[0] : 0
  }
  const behind = (record: SignInRecord): boolean => turnOf(record.id) > record.turn
  const noteTurn = (record: SignInRecord): void => {
    // [turn, when]: the oldest go first.
    const kept = Object.entries(turns())
      .filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && typeof e[1][0] === 'number' && typeof e[1][1] === 'number' && e[0] !== shortOf(record.id))
      .sort((a, b) => b[1][1] - a[1][1])
      .slice(0, MAX_NOTED - 1)
    writeJson(storageOf('localStorage'), turnsKey, Object.fromEntries([[shortOf(record.id), [record.turn, Date.now()]], ...kept]), TURNS_ROOM)
  }

  const ended = (record: SignInRecord): boolean => {
    const now = note()
    if (!now) return false
    if (now.of.includes(shortOf(record.id))) return true
    return record.mark !== undefined && (now.mark !== record.mark || now.count - (record.outs ?? 0) >= MAX_NOTED)
  }

  return {
    stored() {
      const r = readJson(storageOf('sessionStorage'), recordKey)
      if (!r || typeof r['id'] !== 'string' || typeof r['turn'] !== 'number') return undefined
      return { id: r['id'], turn: r['turn'], ...(typeof r['mark'] === 'string' && typeof r['outs'] === 'number' ? { mark: r['mark'], outs: r['outs'] } : {}), ...(typeof r['who'] === 'string' ? { who: r['who'] } : {}) }
    },
    store: (record) => void writeJson(storageOf('sessionStorage'), recordKey, record),
    forget: () => drop(storageOf('sessionStorage'), recordKey),
    rotated(record, from, to) {
      if (hooks.off()) return
      noteTurn(record)
      tell({ type: 'rotated', from, to, turn: record.turn })
    },
    renewed(record, token) {
      if (hooks.off()) return
      noteTurn(record)
      tell({ type: 'renewed', id: record.id, turn: record.turn, token })
    },
    behind,
    turnOf,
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
      const next = withSignOut(note() ?? known ?? { mark: randomHex(4), count: 0, of: [] }, record ? [shortOf(record.id)] : [])
      if (!writeNote(next)) {
        // No room after all: the other note makes some; else this one goes, and no page starts with a sign-in it was kept for.
        drop(storageOf('localStorage'), turnsKey)
        if (!writeNote(next)) drop(storageOf('localStorage'), outKey)
      }
      if (record) tell({ type: 'signed-out', id: record.id })
    },
    reserve() {
      if (hooks.off()) return {}
      const now = note() ?? { mark: randomHex(4), count: 0, of: [] }
      return readNote() || writeNote(now) ? { mark: now.mark, outs: now.count } : {}
    },
    keep,
    ended,
    signedOutOf: (record) => (note() ?? known)?.of.includes(shortOf(record.id)) === true,
    over(record) {
      known = undefined
      const now = note()
      return record !== undefined && (ended(record) || (record.mark !== undefined && !now))
    },
    stayed(record) {
      const now = note()
      return now !== undefined && now.mark === record.mark && now.count === record.outs && !now.of.includes(shortOf(record.id))
    },
  }
}
