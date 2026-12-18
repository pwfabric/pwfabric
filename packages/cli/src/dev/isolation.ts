/**
 * Which pinned packs a build compiles, and how (PWFabric 5.0 trust).
 *
 * The app's own source is always compiled: it is the author's code. A pinned
 * pack is compiled only when its content still matches the pin `pwf add`
 * wrote (`pwpack.json` `packs[].hash`), so a cached build cannot change under
 * the app. On top of that the BUILD OPERATOR (not the app tree) may narrow
 * what runs natively:
 *
 * - `pinned` (no operator policy): every pack whose content matches its pin
 *   is trusted. This is a developer building their own app.
 * - `strict` (`PWF_TRUSTED_PACKS` or `PWF_TRUSTED_PACKS_FILE` set): only the
 *   digests the operator lists run natively. Any other pack is admitted only
 *   when every block it ships has a data-only `view.json` (`view/1`): the
 *   build then compiles a generated display component from the checked text
 *   instead of the pack's code. Anything else is refused.
 */
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { hashPack } from '@pwfabric/pack'
import { decideExecution, type ExecutionDecision, type ExecutionIdentity, type ExecutionPin, type ExecutionProfile } from '@pwfabric/contracts'
import { isRecord, jsonOf, type SourcePack } from './sources.js'
import { bundledFoundationPath, FOUNDATION_ID } from '../commands/lib/foundation-source.js'

/** Who decides which packs run natively. */
export type TrustPolicy =
  | { readonly mode: 'pinned' }
  | { readonly mode: 'strict'; readonly digests: ReadonlySet<string>; readonly source: string }

const DIGEST = /^sha256:[0-9a-f]{64}$/

/** The digests of a list: comma, whitespace or newline separated, or a JSON array of strings. */
export function parseTrustList(text: string): string[] {
  const trimmed = text.trim()
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === 'string')) throw new Error('the trust list must be a JSON array of strings')
    return (parsed as string[]).map((v) => v.trim()).filter(Boolean)
  }
  return trimmed.split(/[\s,]+/).filter(Boolean)
}

/**
 * The operator's policy from the environment. `PWF_TRUSTED_PACKS` holds the
 * digests itself; `PWF_TRUSTED_PACKS_FILE` names a file holding them. Neither
 * set: `pinned`. A malformed digest is an error, never silently dropped.
 */
export function trustPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): TrustPolicy {
  const inline = env['PWF_TRUSTED_PACKS']
  const file = env['PWF_TRUSTED_PACKS_FILE']
  if (inline === undefined && file === undefined) return { mode: 'pinned' }
  const digests = [
    ...(inline !== undefined ? parseTrustList(inline) : []),
    ...(file !== undefined ? parseTrustList(readFileSync(file, 'utf8')) : []),
  ]
  const bad = digests.find((d) => !DIGEST.test(d))
  if (bad !== undefined) throw new Error(`trust list entry "${bad}" is not a pack digest (sha256:<64 hex>, as \`pwf pack\` prints it)`)
  return { mode: 'strict', digests: new Set(digests), source: file !== undefined ? 'PWF_TRUSTED_PACKS_FILE' : 'PWF_TRUSTED_PACKS' }
}

/** The outcome for one pinned pack. */
export type Admission =
  | { readonly ok: true; readonly pack: SourcePack; readonly as: 'native' | 'view' }
  | { readonly ok: false; readonly code: 'PACK_PIN_UNHASHED' | 'PACK_PIN_MISMATCH' | 'PACK_NOT_APPROVED'; readonly message: string }

const encoder = new TextEncoder()

// Turn a closed tree into inert text. No guest JSX, styles, URLs, props or
// expressions are forwarded to the compiler or to the host renderer.
function lines(raw: unknown, budget = { count: 0 }, depth = 1): string[] {
  if (!isRecord(raw) || ++budget.count > 64 || depth > 6 || Object.keys(raw).length !== 2) throw Error('invalid view')
  const text = raw['text']
  const children = raw['children']
  if (raw['kind'] === 'text' && typeof text === 'string' && text.length > 0 && text.length <= 512) return [text]
  if (raw['kind'] === 'stack' && Array.isArray(children) && children.length > 0 && children.length <= 16) {
    return children.flatMap((child: unknown) => lines(child, budget, depth + 1))
  }
  throw Error('unsupported view')
}

/** The pack rewritten to its `view/1` display components, or undefined when any block has none. */
function viewOnly(pack: SourcePack): SourcePack | undefined {
  const files = new Map<string, Uint8Array>()
  if (!pack.validation.atoms.length) return undefined
  const identity = pack.folder.files.get('pwpack.json')
  if (identity) files.set('pwpack.json', identity)
  for (const ref of pack.validation.atoms) {
    if (ref.kind !== 'block' || !ref.relPath.endsWith('/component.tsx')) return undefined
    const dir = posix.dirname(ref.relPath)
    const view = dir + '/view.json'
    const spec = jsonOf(pack.folder, view)
    if (!isRecord(spec) || spec['profile'] !== 'view/1' || Object.keys(spec).length !== 2 ||
      (pack.folder.files.get(view)?.byteLength ?? Infinity) > 8192) return undefined
    const path = dir + '/manifest.json'
    const manifest = jsonOf(pack.folder, path)
    const name = isRecord(manifest) ? manifest['name'] : undefined
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(name)) return undefined
    let values: string[]
    try { values = lines(spec['root']) } catch { return undefined }
    // Numeric code points keep guest strings out of the source grammar.
    const encoded = values.map((s) => Array.from(s, (c) => c.codePointAt(0)))
    files.set(path, encoder.encode(JSON.stringify({ name, definition: { props: [] } })))
    files.set(ref.relPath, encoder.encode(
      'const lines = ' + JSON.stringify(encoded) + '.map(row => String.fromCodePoint(...row))\n' +
      'export default function View({block}) { return <section data-block-id={block.id}>{lines.map((line,i) => <p key={i}>{line}</p>)}</section> }'
    ))
  }
  return { ...pack, folder: { files } }
}

/** Decide how one pinned pack enters the build. */
export function admitDependency(pack: SourcePack, policy: TrustPolicy): Admission {
  const digest = hashPack(pack.folder)
  const name = `${pack.id}@${pack.version}`
  // The foundation ships with pwf: it is added again from there, not from the market.
  const again = pack.id === FOUNDATION_ID ? `pwf add ${bundledFoundationPath() ?? '<the foundation .pwpack>'}` : `pwf add ${name}`
  if (pack.pinnedHash === undefined) {
    return { ok: false, code: 'PACK_PIN_UNHASHED', message: `${name} is pinned without a hash: run \`${again}\` to pin its content (${digest})` }
  }
  if (pack.pinnedHash !== digest) {
    return { ok: false, code: 'PACK_PIN_MISMATCH', message: `${name} in ${pack.label}/ is ${digest}, but pwpack.json pins ${pack.pinnedHash}: the cached build changed. Run \`${again}\` again; never edit the cache` }
  }
  if (policy.mode === 'pinned' || policy.digests.has(digest)) return { ok: true, pack, as: 'native' }
  const view = viewOnly(pack)
  if (view) return { ok: true, pack: view, as: 'view' }
  return { ok: false, code: 'PACK_NOT_APPROVED', message: `${name} (${digest}) is not on the operator's trust list (${policy.source}) and has no view/1 rendering for every block: review it and add its digest to the list` }
}

/**
 * The execution decision for one compiled block, in the engine's one
 * vocabulary (`decideExecution`, @pwfabric/contracts): the build's admission
 * of the block's pack (`native` or `view`) becomes an exact pin on the
 * block's identity — app, pack, version, atom, pack digest, module digest —
 * and the contract decides. What it answers goes into `blocks/manifest.json`
 * (`execution`), which the runner reads as its default.
 */
export function blockExecution(block: {
  readonly appId: string
  readonly packId: string
  readonly packVersion: string
  readonly packDigest: string
  readonly atomId: string
  readonly moduleHex: string
  readonly as: 'native' | 'view'
  /** The atom's kind; default `block`. A capability of a pack drawn from view/1 data is blocked. */
  readonly kind?: 'block' | 'capability'
}): ExecutionDecision {
  const identity: ExecutionIdentity = {
    appId: block.appId,
    packId: block.packId,
    packVersion: block.packVersion,
    atomId: block.atomId,
    kind: block.kind ?? 'block',
    sourceDigest: block.packDigest as `sha256:${string}`,
    closureDigest: block.packDigest as `sha256:${string}`,
    artifactDigest: `sha256:${block.moduleHex}`,
    placementId: 'app',
  }
  const profile: ExecutionProfile = block.as === 'native' ? 'native' : 'view/1'
  const pin: ExecutionPin = { ...identity, mode: block.as === 'native' ? 'trusted' : 'isolated', profile, grants: [], policyEpoch: 1 }
  // The build realizes view/1 itself (a generated display component).
  return decideExecution(identity, { atomId: block.atomId, kind: block.kind ?? 'block', profile, requiredGrants: [] }, [pin], new Set<ExecutionProfile>(['view/1']), 1)
}
