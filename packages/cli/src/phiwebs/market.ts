/**
 * The PhiWebs market, as far as pwf uses it: the versions of a pack, a
 * short-lived signed download address, and the licence key. The shapes are
 * the market's public API (its contracts package is private; only what pwf
 * reads is mirrored here, with zod). Rights are the server's: pwf never
 * decides who may download, it reports what the market answers.
 *
 * A download address is a credential: it is fetched, never printed.
 */
import { readPwpack, sha256Hex, validatePack, type PackFolder } from '@pwfabric/pack'
import { z } from 'zod'
import { CommandFailure } from '../commands/lib/failure.js'
import { printable } from '../commands/lib/printable.js'
import { compareVersions } from '../commands/lib/semver.js'
import type { Fetch } from './oauth.js'

const TIMEOUT_MS = 5 * 60_000

/** The market's pack id and its strict semver (build metadata included), as its contracts write them. */
const PACK_REF = /^(@pwpack\/(?:([a-z0-9-]+)\/)?([a-z0-9-]+))(?:@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?))?$/

export interface PackRef {
  readonly id: string
  readonly version?: string
}

/** The pack id (and version) an argument names — `@pwpack/<name>` or `@pwpack/<handle>/<name>`, optionally `@<version>` — or null when it is not one. */
export function parsePackRef(arg: string): PackRef | null {
  const m = PACK_REF.exec(arg)
  if (!m) return null
  return { id: m[1] as string, ...(m[4] ? { version: m[4] } : {}) }
}

/** The market path of a pack: `/v1/packs/<name>` or `/v1/packs/<handle>/<name>`. */
function packPath(id: string): string {
  return `/v1/packs/${id.slice('@pwpack/'.length)}`
}

const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
/** Strict semver: a version names a file and a folder, so nothing else may pass. */
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const versionSchema = z.object({
  version: z.string().regex(SEMVER),
  releasedAt: z.string(),
  engines: z.string(),
  /** The version's `runtime` contract major (5.0); when present it decides, not `engines`. */
  runtime: z.string().optional(),
  sha256,
  sizeBytes: z.number(),
  /** null when the caller is not signed in */
  licensed: z.boolean().nullable(),
})
const versionsResponse = z.object({ packId: z.string(), versions: z.array(versionSchema) })
const downloadResponse = z.object({ url: z.string().min(1), sha256, expiresAt: z.string() })
const errorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) })
const licenceKeyResponse = z.object({
  alg: z.literal('Ed25519'),
  keyId: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
  format: z.literal('spki-pem'),
  publicKeyPem: z.string().min(1),
})

export type PackVersion = z.infer<typeof versionSchema>

/** What to do about a refusal, by its code. */
export function marketFix(code: string): string {
  switch (code) {
    case 'NOT_SIGNED_IN':
      return 'Run `pwf login` to sign in to PhiWebs, then try again.'
    case 'SESSION_EXPIRED':
    case 'SESSION_REFUSED':
    case 'UNAUTHENTICATED':
      return 'Run `pwf login` to sign in again.'
    case 'NOT_ENTITLED':
      return 'Your organisation has no licence for this pack. Get one at https://phiwebs.com (a subscription or a one-off purchase), then try again.'
    case 'VERSION_OUTSIDE_WINDOW':
      return 'Your licence does not cover this version (it was released after your licence window). Ask for the newest licensed version with `pwf outdated`, or renew your licence.'
    case 'PACK_SCOPED_TO_APP':
      return 'This pack is licensed for another project (an app you bought). Buy the pack, or the plan that includes it, to use it in this project, then try again.'
    case 'DOWNLOADS_SUSPENDED':
      return 'Downloads are suspended for your organisation (an open payment dispute, for example). Contact PhiWebs support; nothing was installed.'
    case 'FORBIDDEN':
      return 'Run `pwf login` again and approve the access pwf asks for.'
    case 'NOT_FOUND':
      return 'Check the pack id and version (`@pwpack/<name>` or `@pwpack/<handle>/<name>`, then `@<version>`).'
    case 'RATE_LIMITED':
    case 'SERVER_UNREACHABLE':
    case 'PACK_DOWNLOAD_FAILED':
    case 'PACK_HASH_MISMATCH':
      return 'Nothing was installed. Try again in a moment.'
    default:
      return 'Read the message, fix what it says, and try again.'
  }
}

export function marketFailure(code: string, message: string): CommandFailure {
  const c = printable(code)
  const msg = printable(message)
  return new CommandFailure(c, msg, { lines: [`${c}: ${msg}`, `fix: ${marketFix(c)}`] })
}

export interface MarketOptions {
  /** The market API. */
  readonly api: string
  /** An access token for it; absent, calls go out signed out. */
  readonly accessToken?: string
  /** A new access token, asked for once when a call answers 401. */
  readonly refresh?: () => Promise<string>
  readonly fetch?: Fetch
}

/** A downloaded pack, its bytes checked. */
export interface PackSource {
  readonly id: string
  readonly version: string
  readonly sha256: string
  readonly bytes: Uint8Array
}

async function call(options: MarketOptions, method: 'GET' | 'POST', path: string, headers: Record<string, string> = {}): Promise<unknown> {
  const send = async (token: string | undefined): Promise<Response> => {
    try {
      return await (options.fetch ?? fetch)(`${options.api}${path}`, {
        method,
        headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      throw marketFailure('SERVER_UNREACHABLE', `cannot reach ${options.api}: ${(e as Error).message}`)
    }
  }
  let res = await send(options.accessToken)
  if (res.status === 401 && options.accessToken && options.refresh) {
    let token: string
    try {
      token = await options.refresh()
    } catch (e) {
      if (e instanceof CommandFailure) throw marketFailure(e.code, e.message)
      throw e
    }
    res = await send(token)
  }
  const text = await res.text()
  let body: unknown = null
  try {
    body = JSON.parse(text)
  } catch {
    // not JSON
  }
  if (res.ok) return body
  const err = errorBody.safeParse(body)
  if (err.success) throw marketFailure(err.data.error.code, err.data.error.message)
  throw marketFailure(res.status === 401 ? 'UNAUTHENTICATED' : `HTTP_${res.status}`, `${options.api}${path} answered HTTP ${res.status}`)
}

function parsed<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const r = schema.safeParse(value)
  if (!r.success) throw marketFailure('MARKET_UNEXPECTED', `the market's answer for ${what} is not what pwf expects (${z.prettifyError(r.error).split('\n')[0]}); is pwf up to date?`)
  return r.data
}

/** Every version of a pack, newest first (by semver). Signed in, each says whether the organisation's licence covers it. */
export async function packVersions(id: string, options: MarketOptions): Promise<readonly PackVersion[]> {
  const body = parsed(versionsResponse, await call(options, 'GET', `${packPath(id)}/versions`), `${id} versions`)
  return [...body.versions].sort((a, b) => compareVersions(b.version, a.version))
}

/** The newest version the organisation's licence covers, or undefined. */
export function newestLicensed(versions: readonly PackVersion[]): PackVersion | undefined {
  return versions.find((v) => v.licensed === true)
}

/**
 * The version `ref` names, else the newest licensed one. With none licensed
 * the newest is chosen, so that the market's download answer (NOT_ENTITLED,
 * VERSION_OUTSIDE_WINDOW, DOWNLOADS_SUSPENDED) is the one reported.
 */
export function chooseVersion(ref: PackRef, versions: readonly PackVersion[]): PackVersion {
  if (versions.length === 0) throw marketFailure('NOT_FOUND', `${ref.id} has no published version`)
  if (ref.version) {
    const wanted = versions.find((v) => v.version === ref.version)
    if (!wanted) throw marketFailure('NOT_FOUND', `${ref.id} has no version ${ref.version} (it has ${versions.map((v) => v.version).join(', ')})`)
    return wanted
  }
  return newestLicensed(versions) ?? (versions[0] as PackVersion)
}

/**
 * Downloads one version: asks the market for a signed address (registering
 * `projectId` for the organisation's app count), fetches it and checks the
 * bytes against the sha256 the market gave, and against the one the versions
 * list gave.
 */
export async function downloadVersion(id: string, version: PackVersion, projectId: string, options: MarketOptions): Promise<PackSource> {
  const name = `${id}@${version.version}`
  const answer = parsed(downloadResponse, await call(options, 'POST', `${packPath(id)}/versions/${version.version}/download`, { 'x-project-id': projectId }), `${name} download`)
  let target: URL
  let api: URL
  try {
    api = new URL(options.api)
    target = new URL(answer.url, api)
  } catch {
    throw marketFailure('PACK_DOWNLOAD_FAILED', `the market gave no usable download for ${name}`)
  }
  const secure = target.protocol === 'https:' || (target.protocol === 'http:' && api.protocol === 'http:')
  if (!secure) throw marketFailure('PACK_DOWNLOAD_FAILED', `the market gave no usable download for ${name}: not an https address`)
  let bytes: Uint8Array
  try {
    // The address is signed: it carries its own authorization and gets no token.
    const res = await (options.fetch ?? fetch)(target.href, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw marketFailure('PACK_DOWNLOAD_FAILED', `the download of ${name} answered HTTP ${res.status}`)
    bytes = new Uint8Array(await res.arrayBuffer())
  } catch (e) {
    if (e instanceof CommandFailure) throw e
    throw marketFailure('PACK_DOWNLOAD_FAILED', `the download of ${name} did not complete`)
  }
  const got = sha256Hex(bytes)
  if (got !== answer.sha256 || answer.sha256 !== version.sha256) {
    throw marketFailure('PACK_HASH_MISMATCH', `the downloaded ${name} has sha256 ${got}, not the ${version.sha256} the market lists`)
  }
  return { id, version: version.version, sha256: got, bytes }
}

/** The market's licence public key (`/.well-known/licence-public-key`). */
export async function fetchLicenceKey(api: string, fetchImpl: Fetch = fetch): Promise<{ keyId: string; publicKeyPem: string }> {
  const body = parsed(licenceKeyResponse, await call({ api, fetch: fetchImpl }, 'GET', '/.well-known/licence-public-key'), 'the licence key')
  return { keyId: body.keyId, publicKeyPem: body.publicKeyPem }
}

/**
 * Opens a downloaded archive and checks it is the pack that was asked for:
 * the sha256 only proves the server sent the bytes it meant to, so the
 * archive's own identity must be the requested id and version.
 */
export async function openDownloaded(source: PackSource): Promise<PackFolder> {
  const name = `${source.id}@${source.version}`
  const folder = await readPwpack(source.bytes).catch((e: unknown) => {
    throw new CommandFailure('PACK_INVALID', `${name} from PhiWebs is not a readable .pwpack: ${printable((e as Error).message)}`)
  })
  const identity = validatePack(folder).identity
  if (!identity) throw new CommandFailure('PACK_INVALID', `${name} from PhiWebs has no valid pwpack.json`)
  if (identity.id !== source.id || identity.version !== source.version) {
    throw marketFailure('PACK_IDENTITY_MISMATCH', `the download for ${name} holds ${identity.id}@${identity.version}; nothing was installed`)
  }
  return folder
}
