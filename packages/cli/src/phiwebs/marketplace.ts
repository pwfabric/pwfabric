/**
 * Publishing a pack to the PhiWebs marketplace from a local folder. The folder
 * is validated and packed into its deterministic .pwpack here; the archive
 * then goes up in three steps, as the signed-in workspace's publisher:
 *
 *   1. ask the API for an upload URL for exactly that many bytes;
 *   2. PUT the bytes to that URL (the URL is the credential: no bearer token);
 *   3. ask the API to publish the uploaded archive to the marketplace, where
 *      it lands in review.
 *
 * The API reads the pack's identity and manifest from the pwpack.json inside
 * the archive, so nothing else is sent. The pack id is the folder's own:
 * nothing here rewrites it.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PackIssue } from '@pwfabric/pack'
import { CommandFailure } from '../commands/lib/failure.js'
import { readIdentityFile } from '../commands/lib/identity.js'
import { PWF_DIR } from '../commands/lib/project.js'
import { archiveName, packProject } from '../commands/pack.js'
import type { Fetch } from './oauth.js'

/** The API routes pack publishing calls (each needs `marketplace:publish`). */
export const MARKETPLACE_PATHS = {
  /** The workspace's publisher registration. */
  publisher: '/api/marketplace/publishers/me',
  /** JSON `{ size }` → `{ data: { uploadUrl, key, headers, expiresIn, maxBytes } }`. */
  requestUploadUrl: '/api/uploads/request-url',
  /** JSON `{ key, scope }`: publishes the archive uploaded under `key`. */
  buildPublish: '/api/marketplace/artifacts/build-publish',
} as const

/** The largest .pwpack PhiWebs accepts: 50 MB. */
export const MAX_PACK_BYTES = 50 * 1024 * 1024

const TIMEOUT_MS = 5 * 60_000

export interface MarketplaceOptions {
  /** The API. */
  readonly server: string
  /** An API-audience access token. */
  readonly accessToken: string
  readonly fetch?: Fetch
}

/** What to do about a refusal, by its code. */
export function marketplaceFix(code: string): string {
  switch (code) {
    case 'PUBLISHER_REQUIRED':
      return 'Register the workspace as a publisher first: in your PhiWebs account, or with the register_publisher tool (pwf mcp, signed in). PhiWebs approves a publisher before its packs are listed.'
    case 'PUBLISHER_NOT_APPROVED':
      return 'The workspace publisher is not approved yet. Publish again once PhiWebs has approved it (get_publisher shows its state).'
    case 'SESSION_REFUSED':
    case 'UNAUTHORIZED':
      return 'Run `pwf login` to sign in again.'
    case 'INSUFFICIENT_SCOPE':
    case 'FORBIDDEN':
      return 'Run `pwf login` again and approve publishing packs (marketplace:publish); only workspace editors, admins and owners may publish.'
    case 'VERSION_EXISTS':
    case 'VERSION_ALREADY_PUBLISHED':
    case 'CONFLICT':
      return 'This version is published already: raise "version" in pwpack.json, then publish again.'
    case 'SLUG_TAKEN':
    case 'SLUG_OWNED_BY_OTHER':
      return 'Another publisher owns this pack id. Use an id under your own publisher handle (@pwpack/<handle>/<name>).'
    case 'UNKNOWN_REQUIRES':
    case 'REQUIRES_UNKNOWN':
      return 'The pack requires a pack the marketplace does not have. Publish that one first, or remove the requirement.'
    case 'API_UNREACHABLE':
    case 'UPLOAD_URL_UNAVAILABLE':
    case 'UPLOAD_UNREADABLE':
      return 'Nothing was published. Try again in a moment.'
    case 'PACK_TOO_LARGE':
      return `A pack can be at most ${MAX_PACK_BYTES / 1024 / 1024} MB as a .pwpack. Move large media out of the pack (an app carries its own media), then publish again.`
    case 'UPLOAD_FAILED':
    case 'UPLOAD_UNREACHABLE':
    case 'UPLOAD_NOT_FOUND':
    case 'KEY_NOT_OWNED':
    case 'NO_KEY':
      return 'The upload did not reach PhiWebs, or its upload URL expired (it lives about 5 minutes). Publish again: each publish asks for a fresh URL. If it keeps failing, check that the workspace did not change in between (`pwf whoami`).'
    case 'NO_WORKSPACE':
      return 'A pack is published from a workspace. Switch to one (switch_workspace, or in your PhiWebs account), then publish again.'
    case 'PWPACK_JSON_REQUIRED':
    case 'PWPACK_JSON_INVALID':
    case 'PWPACK_LICENSE_INVALID':
    case 'PWPACK_NAME_MISMATCH':
    case 'PWPACK_VERSION_MISMATCH':
      return "pwpack.json at the pack root is the pack's identity: it must name the pack's id and version (and a valid licence). Fix it, run `pwf validate`, then publish again."
    case 'TGZ_EXTRACT_FAILED':
      return 'PhiWebs could not open the archive. Publish again from the pack folder (pwf packs it afresh); do not edit the .pwpack by hand.'
    case 'ESBUILD_FAILED':
      return 'A block or capability imports something PhiWebs cannot compile; the message names the reason and the file. Import only host modules and files inside the pack, then publish again.'
    case 'NO_ATOMS':
      return 'The pack declares no blocks, patterns, pages or capabilities. Add one, then publish again.'
    case 'PACK_ID_INVALID':
    case 'PACK_ID_NAMESPACE':
      return 'The pack id must be under your own publisher handle: @pwpack/<handle>/<name> (get_publisher shows the handle). Change "id" in pwpack.json, then publish again.'
    default:
      if (/LIMIT|TOO_LARGE/i.test(code)) return 'The pack is over a size limit; the message says which. Make it smaller and publish again.'
      return 'Read the message, fix what it says, and publish again.'
  }
}

export function marketplaceFailure(code: string, message: string): CommandFailure {
  return new CommandFailure(code, message, { lines: [`${code}: ${message}`, `fix: ${marketplaceFix(code)}`] })
}

/**
 * A refusal's `details` worth showing beside its message: a compile refusal
 * names its reason, the import and the file (and line) it stopped at.
 */
function withDetails(message: string, details: unknown): string {
  const d = record(details)
  const parts: string[] = []
  if (typeof d['reason'] === 'string' && !message.includes(d['reason'])) parts.push(`reason ${d['reason']}`)
  if (typeof d['specifier'] === 'string' && !message.includes(`'${d['specifier']}'`)) parts.push(`import '${d['specifier']}'`)
  if (typeof d['file'] === 'string' && !message.includes(d['file'])) parts.push(`in ${d['file']}`)
  return parts.length ? `${message} (${parts.join(', ')})` : message
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

async function request(options: MarketplaceOptions, method: string, path: string, body?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response
  try {
    res = await (options.fetch ?? fetch)(`${options.server}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${options.accessToken}`,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    throw marketplaceFailure('API_UNREACHABLE', `cannot reach ${options.server}: ${(e as Error).message}`)
  }
  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    // not JSON
  }
  const b = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  if (res.status === 401) throw marketplaceFailure('SESSION_REFUSED', `${options.server} no longer accepts the saved session`)
  if (res.ok) return { status: res.status, body: b }
  if (res.status === 404 && path === MARKETPLACE_PATHS.publisher) return { status: 404, body: b }
  const err = b['error'] && typeof b['error'] === 'object' ? (b['error'] as Record<string, unknown>) : b
  const challenge = res.headers.get('www-authenticate') ?? ''
  const code =
    res.status === 403 && /insufficient_scope/.test(challenge)
      ? 'INSUFFICIENT_SCOPE'
      : typeof err['code'] === 'string'
        ? err['code']
        : typeof b['error'] === 'string'
          ? b['error']
          : `HTTP_${res.status}`
  const message =
    typeof err['message'] === 'string' ? err['message'] : typeof b['error_description'] === 'string' ? b['error_description'] : `${method} ${path} answered HTTP ${res.status}`
  throw marketplaceFailure(code, withDetails(message, err['details']))
}

/**
 * PUTs the archive to the presigned upload URL. The URL is the credential and
 * carries the signed length, so no Authorization header goes with it, and the
 * length sent is the archive's own.
 */
async function upload(options: MarketplaceOptions, url: string, bytes: Uint8Array, contentType: string): Promise<void> {
  let res: Response
  try {
    res = await (options.fetch ?? fetch)(url, {
      method: 'PUT',
      headers: { 'content-type': contentType, 'content-length': String(bytes.byteLength) },
      body: bytes,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    throw marketplaceFailure('UPLOAD_UNREACHABLE', `cannot upload the pack: ${(e as Error).message}`)
  }
  // The answer is the storage's, not the API's: drain it and judge the status.
  await res.text().catch(() => '')
  if (!res.ok) throw marketplaceFailure('UPLOAD_FAILED', `the upload URL refused the pack (HTTP ${res.status})`)
}

/** What a marketplace publish answered. */
export interface PackPublished {
  readonly id: string
  readonly version: string
  readonly listingId: string
  /** The version's state (staged until reviewed). */
  readonly state: string
  /** The listing's state (draft, pending review, approved, …). */
  readonly listingStatus: string
  readonly publisher: string
  /** Warnings and notes of the review the API ran on publish. */
  readonly reviewFindings: readonly PackIssue[]
  readonly warnings: readonly PackIssue[]
  readonly file: string
  readonly bytes: number
}

function findings(value: unknown): PackIssue[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({
      severity: f['severity'] === 'error' || f['severity'] === 'info' ? f['severity'] : 'warning',
      code: typeof f['code'] === 'string' ? f['code'] : 'REVIEW',
      message: typeof f['message'] === 'string' ? f['message'] : '',
      ...(typeof f['path'] === 'string' ? { path: f['path'] } : {}),
    }))
}

/**
 * Publishes the pack folder at `root` to the marketplace for review, as the
 * workspace's publisher. Refuses an app folder (that is `pwf publish`'s studio
 * route) and a workspace without an approved publisher, before packing.
 */
export async function publishPackFolder(root: string, options: MarketplaceOptions): Promise<PackPublished> {
  const identity = await readIdentityFile(root)
  if (identity['app'] !== undefined) {
    throw new CommandFailure('NOT_A_PACK', `${root} is an app; publishing to the marketplace is for packs`, {
      lines: [`NOT_A_PACK: ${root} is an app.`, 'fix: Publish an app with `pwf publish` (the studio route); pwf_publish_pack is for pack folders.'],
    })
  }
  const pub = await request(options, 'GET', MARKETPLACE_PATHS.publisher)
  const publisher = pub.body['data'] && typeof pub.body['data'] === 'object' ? (pub.body['data'] as Record<string, unknown>) : null
  if (pub.status === 404 || !publisher) throw marketplaceFailure('PUBLISHER_REQUIRED', 'this workspace is not registered as a publisher')
  const status = typeof publisher['status'] === 'string' ? publisher['status'] : 'unknown'
  if (status !== 'approved') throw marketplaceFailure('PUBLISHER_NOT_APPROVED', `the workspace publisher is ${status}, not approved`)
  const publisherName = typeof publisher['handle'] === 'string' ? publisher['handle'] : typeof publisher['name'] === 'string' ? publisher['name'] : String(publisher['id'] ?? '')

  const id = String(identity['id'])
  const version = String(identity['version'])
  const packed = await packProject(root, join(root, PWF_DIR, 'publish', archiveName(id, version)))
  const bytes = new Uint8Array(await readFile(packed.file))
  if (bytes.byteLength > MAX_PACK_BYTES) {
    throw marketplaceFailure('PACK_TOO_LARGE', `the packed pack is ${bytes.byteLength} bytes; PhiWebs takes at most ${MAX_PACK_BYTES} (${MAX_PACK_BYTES / 1024 / 1024} MB)`)
  }

  // 1. An upload URL signed for exactly these bytes.
  const issued = record((await request(options, 'POST', MARKETPLACE_PATHS.requestUploadUrl, { size: bytes.byteLength })).body['data'])
  const uploadUrl = issued['uploadUrl']
  const key = issued['key']
  if (typeof uploadUrl !== 'string' || !uploadUrl || typeof key !== 'string' || !key) {
    throw marketplaceFailure('UPLOAD_URL_UNAVAILABLE', `${options.server} issued no upload URL`)
  }
  const signedType = record(issued['headers'])['Content-Type']
  // 2. The bytes, straight to storage.
  await upload(options, uploadUrl, bytes, typeof signedType === 'string' && signedType ? signedType : 'application/octet-stream')
  // 3. Publish what was uploaded; the API reads the manifest from its pwpack.json.
  const res = await request(options, 'POST', MARKETPLACE_PATHS.buildPublish, { key, scope: 'marketplace' })
  const data = record(res.body['data'])
  return {
    id,
    version: typeof data['version'] === 'string' ? data['version'] : version,
    listingId: typeof data['listingId'] === 'string' ? data['listingId'] : '',
    state: typeof data['state'] === 'string' ? data['state'] : 'staged',
    listingStatus: typeof data['listingStatus'] === 'string' ? data['listingStatus'] : 'pending',
    publisher: publisherName,
    reviewFindings: findings(data['reviewFindings']),
    warnings: packed.warnings,
    file: packed.file,
    bytes: packed.bytes,
  }
}

/** The lines that say where a published pack stands. */
export function packPublishedLines(p: PackPublished): string[] {
  return [
    `Sent ${p.id}@${p.version} to the PhiWebs marketplace as ${p.publisher || 'your publisher'}`,
    `  listing  ${p.listingId} (${p.listingStatus})`,
    `  version  ${p.version} (${p.state})`,
    p.listingStatus === 'approved' || p.state === 'current'
      ? 'It is listed; workspaces install it from the marketplace.'
      : 'PhiWebs reviews it before it is listed; get_listing shows the review state.',
  ]
}
