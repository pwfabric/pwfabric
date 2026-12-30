/**
 * THE APP'S FILES IN A LIBRARY (edit policy).
 *
 * `pwpack/edit-policy.json` names the app's own JSON files an administrator may
 * keep in a document library, and the paths inside them that may change. For
 * each such file the runner reads the library's copy with the visitor's own
 * token (one request per file, revalidated by the browser's HTTP cache), judges
 * it against the bundled copy with `checkEditedFile`, and uses it only if it
 * passes. A file that is missing, unreadable, not JSON, breaks a rule or touches
 * a locked path is IGNORED: the bundled copy stays, and the reason is reported
 * (console warning + `__pwfabric_appfiles`). The library's file history is the
 * audit and the rollback.
 *
 * @module @pwfabric/runner/app-files
 */
import { insecureTokenUrlReason } from '@pwfabric/contracts/secure-url'
import { checkEditedFile } from '@pwfabric/contracts/edit-policy'
import { jwtPartJson } from './helpers.js'
import { tokenDigest } from './session-state.js'
import type { EditManifestEntry, EditPolicy } from '@pwfabric/contracts/edit-policy'

export interface AppFileReport {
  readonly file: string
  readonly source: 'library' | 'bundled'
  readonly reasons: readonly string[]
}

export interface AppFilesOptions {
  readonly policy: EditPolicy | null
  /** The connection's `config` (fills `{name}`-style placeholders of the source URL). */
  readonly config: Readonly<Record<string, unknown>> | undefined
  /** The visitor's access token for the source; `null`: none yet (the bundled copy is used, nothing is remembered). */
  readonly getToken: () => Promise<string | null>
  /** Whether the token may be sent to this address. Absent: yes. */
  readonly authorizeAddress?: (url: string) => boolean
  readonly manifest: readonly EditManifestEntry[]
  /** Families the bundled theme declares (the `font` rule's allow-list). */
  readonly fonts: () => readonly string[]
  readonly fetchImpl?: typeof fetch
  readonly warn?: (message: string) => void
  /**
   * The shipped copy of a declared file (parsed JSON; throws or rejects when it cannot be had). Only needed for `io()`:
   * the host surface for blocks. Without it `io()` is `null`.
   */
  readonly loadBundled?: (file: string) => Promise<unknown>
}

/**
 * THE HOST SURFACE FOR BLOCKS (`globalThis.__pwfabric_appfiles_io`): a block never fetches and never holds a token, so an
 * administration block reaches the app's files only through these four functions. Everything is async and string-typed.
 */
export interface AppFilesIo {
  /** The app's edit policy (what may change, where the library copies live). */
  policy(): Promise<EditPolicy>
  /** The shipped copy of a declared file as JSON text; `null` when the app has no such file or it cannot be read. */
  bundled(file: string): Promise<string | null>
  /** The file as the app uses it now: the library's copy when it passes the policy, else the shipped one (JSON text). `null` for an undeclared file. */
  read(file: string): Promise<string | null>
  /**
   * Saves a new version of a declared file in the library with the signed-in user's own token (the library's permissions
   * decide). The text is judged against the shipped copy and the policy first (`checkEditedFile`); a refusal lists the
   * `reasons` and nothing is sent.
   */
  write(file: string, text: string): Promise<{ ok: boolean; error?: string; reasons?: readonly string[] }>
}

/** Largest file `write` sends (one request; larger files need an upload session the runner does not open). */
export const MAX_WRITE_BYTES = 1_000_000

/** Largest library file a read takes (1 MB, as for a write). A larger one is not read: the bundled copy is used. */
export const MAX_READ_BYTES = 1_000_000

/** The text of a response, refused (thrown) when it is larger than `max` bytes: by its `content-length`, or while it streams. */
async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > max) throw new Error(`the file is larger than ${max} bytes`)
  const reader = res.body?.getReader?.()
  if (!reader) {
    const text = await res.text()
    if (text.length > max) throw new Error(`the file is larger than ${max} bytes`)
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw new Error(`the file is larger than ${max} bytes`)
    }
    chunks.push(value)
  }
  const all = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

export interface AppFiles {
  /** Whether `file` may come from the library. */
  covers(file: string): boolean
  /** The file's content: the library's when it passes, else what `bundled` gives. */
  resolve<T>(file: string, bundled: () => Promise<T>): Promise<T>
  report(): readonly AppFileReport[]
  /** Somebody else is here: what was read, or is on its way, for the person before is not handed out again. */
  forget(): void
  /** The surface for blocks, or `null` when the app declares no app files in a library (no policy, no file, no source address, no bundled loader). */
  io(): AppFilesIo | null
}

export function fillSourceUrl(template: string, config: Readonly<Record<string, unknown>> | undefined, file: string): string {
  return template
    .replace(/\{file\}/g, file.split('/').map(encodeURIComponent).join('/'))
    .replace(/\{(\w+)\}/g, (m, k: string) => (config && typeof config[k] === 'string' ? (config[k] as string) : m))
}

export function createAppFiles(opts: AppFilesOptions): AppFiles {
  const { policy } = opts
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const warn = opts.warn ?? ((m: string) => console.warn(m))
  const reports = new Map<string, AppFileReport>()
  const memo = new Map<string, Promise<unknown>>()
  const publish = (): void => {
    ;(globalThis as { __pwfabric_appfiles?: unknown }).__pwfabric_appfiles = [...reports.values()]
  }
  /** Why the token may not go to `url`, or undefined. */
  const refusalOf = (url: string): string | undefined =>
    insecureTokenUrlReason(url, 'the library address') ?? (opts.authorizeAddress && !opts.authorizeAddress(url) ? 'the host does not send its token to the library address' : undefined)
  const covers = (file: string): boolean => !!policy && Object.prototype.hasOwnProperty.call(policy.files, file)

  async function fromLibrary(file: string, bundledValue: unknown, token: string | null): Promise<{ value: unknown; used: boolean; remember: boolean }> {
    if (!policy || !token) return { value: bundledValue, used: false, remember: false }
    const url = fillSourceUrl(policy.source.url, opts.config, file)
    if (/\{\w+\}/.test(url)) {
      warn(`[pwapp] app file "${file}": the library address still has placeholders; the bundled copy is used`)
      return { value: bundledValue, used: false, remember: true }
    }
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), policy.source.timeoutMs ?? 6000)
    let text: string
    try {
      const refusal = refusalOf(url)
      if (refusal) throw new Error(refusal)
      const res = await doFetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-cache', signal: ctl.signal })
      if (res.status === 404) return { value: bundledValue, used: false, remember: true }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      text = await readCapped(res, MAX_READ_BYTES)
    } catch (err) {
      warn(`[pwapp] app file "${file}" could not be read from the library (${err instanceof Error ? err.message : String(err)}); the bundled copy is used`)
      reports.set(file, { file, source: 'bundled', reasons: ['library file unreadable'] })
      publish()
      return { value: bundledValue, used: false, remember: false }
    } finally {
      clearTimeout(timer)
    }
    let edited: unknown
    try {
      edited = JSON.parse(text)
    } catch {
      warn(`[pwapp] app file "${file}" from the library is not valid JSON; the bundled copy is used`)
      reports.set(file, { file, source: 'bundled', reasons: ['not valid JSON'] })
      publish()
      return { value: bundledValue, used: false, remember: true }
    }
    const verdict = checkEditedFile({ file, bundled: bundledValue, edited, policy, manifest: opts.manifest, fonts: opts.fonts() })
    if (!verdict.ok) {
      warn(`[pwapp] app file "${file}" from the library was REFUSED, the bundled copy is used:\n  - ${verdict.reasons.join('\n  - ')}`)
      reports.set(file, { file, source: 'bundled', reasons: verdict.reasons })
      publish()
      return { value: bundledValue, used: false, remember: true }
    }
    reports.set(file, { file, source: 'library', reasons: [] })
    publish()
    return { value: edited, used: true, remember: true }
  }

  const declared = !!policy && !!policy.source?.url && Object.keys(policy.files).length > 0 && !!opts.loadBundled
  /** A declared path only: an own key of the policy, written as a plain relative path (never `..`, `/x`, `\\`). */
  const safePath = (file: unknown): file is string =>
    typeof file === 'string' && covers(file) && !file.startsWith('/') && !file.includes('\\') && !file.split('/').some((s) => s === '' || s === '.' || s === '..')

  async function bundledOf(file: string): Promise<unknown> {
    return opts.loadBundled!(file)
  }

  async function write(file: string, text: string): Promise<{ ok: boolean; error?: string; reasons?: readonly string[] }> {
    const refuse = (error: string, reasons?: readonly string[]) => ({ ok: false as const, error, ...(reasons ? { reasons } : {}) })
    if (!safePath(file)) return refuse('this file is not one of the app files the package opens')
    if (typeof text !== 'string' || text.length > MAX_WRITE_BYTES) return refuse('the file is not text or is too large')
    let edited: unknown
    try { edited = JSON.parse(text) } catch { return refuse('not valid JSON', ['not valid JSON']) }
    let base: unknown
    try { base = await bundledOf(file) } catch { return refuse('the shipped copy could not be read') }
    const verdict = checkEditedFile({ file, bundled: base, edited, policy: policy!, manifest: opts.manifest, fonts: opts.fonts() })
    if (!verdict.ok) return refuse(verdict.reasons.join('; '), verdict.reasons)
    const token = await opts.getToken()
    if (!token) return refuse('sign in to save')
    const url = fillSourceUrl(policy!.source.url, opts.config, file)
    if (/\{\w+\}/.test(url)) return refuse('the library address is incomplete')
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), policy!.source.timeoutMs ?? 6000)
    try {
      // The body is the text that was judged, byte for byte.
      const refusal = refusalOf(url)
      if (refusal) throw new Error(refusal)
      const res = await doFetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: text, signal: ctl.signal })
      if (!res.ok) return refuse(res.status === 401 || res.status === 403 ? 'the library did not allow this account to save the file' : `the library answered HTTP ${res.status}`)
    } catch (err) {
      return refuse(err instanceof Error && err.name === 'AbortError' ? 'the library did not answer in time' : 'the library could not be reached')
    } finally {
      clearTimeout(timer)
    }
    // The memo of THIS identity now holds what was saved (the next read and the next page load use it).
    memo.set(`${identityOf(token)}|${file}`, Promise.resolve(edited))
    reports.set(file, { file, source: 'library', reasons: [] })
    publish()
    return { ok: true }
  }

  const surface: AppFilesIo = Object.freeze({
    policy: async () => structuredClone(policy!),
    bundled: async (file: string) => {
      if (!safePath(file)) return null
      try { return JSON.stringify(await bundledOf(file)) } catch { return null }
    },
    read: async (file: string) => {
      if (!safePath(file)) return null
      try { return JSON.stringify(await api.resolve(file, () => bundledOf(file))) } catch { return null }
    },
    write,
  })

  const api: AppFiles = {
    io: () => (declared ? surface : null),
    covers,
    report: () => [...reports.values()],
    forget: () => memo.clear(),
    async resolve<T>(file: string, bundled: () => Promise<T>): Promise<T> {
      if (!covers(file)) return bundled()
      // The remembered verdict belongs to one signed-in identity: key it by the token's subject so a sign-out or
      // another user never reuses a file read with someone else's access. A failed job is never remembered.
      const token = await opts.getToken()
      const key = `${identityOf(token)}|${file}`
      const hit = memo.get(key)
      if (hit) return (await hit) as T
      // Only its own entry: after `forget` the key may be the next person's.
      const drop = (): void => void (memo.get(key) === job && memo.delete(key))
      const job: Promise<T> = (async (): Promise<T> => {
        const base = await bundled()
        // With the token the key names: the person may change while the bundled copy is on its way.
        const r = await fromLibrary(file, base, token)
        if (!r.remember) drop()
        return r.value as T
      })()
      memo.set(key, job)
      job.catch(drop)
      return job
    },
  }
  return api
}

/**
 * The token's subject (oid, else sub) for cache keying only — not a security check; `anon` without a token.
 * A token that names nobody (an opaque one) is known by a digest of its own: two people never share a key, and
 * the same person's renewed token only asks the library again.
 */
export function identityOf(token: string | null): string {
  if (!token) return 'anon'
  let subject: unknown
  try {
    const json = jwtPartJson(token.split('.')[1] ?? '') as { oid?: unknown; sub?: unknown }
    subject = json.oid ?? json.sub
  } catch { /* not a JWT */ }
  return subject !== undefined && subject !== null && subject !== '' ? String(subject) : `token:${tokenDigest(token)}`
}
