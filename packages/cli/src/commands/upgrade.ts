/**
 * `pwf upgrade [--check] [--from <pack build>]... [--to <id>@<version>]` —
 * moves the app's pinned packs to newer builds it is given.
 *
 * pwf keeps no registry of pack versions: the newer builds are the ones
 * `--from` names (a `.pwpack`, a pack folder, or a folder holding several).
 * For each pinned pack with a newer build there, it reports whether the
 * build runs on this engine (its `runtime`, or `engines.pwfabric` when it
 * declares no runtime), whether its major changed,
 * the blocks and props the newer build no longer has (by comparing the two
 * builds' manifests) and where the app's receipts still use them, the words
 * the newer build asks this app for and the app does not set, and the
 * build's CHANGELOG between the two versions when it carries one. Without
 * `--check` it re-pins each to the newest build this engine can run (or the
 * one `--to` names), exactly as `pwf add` installs a build.
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { placedBlockWords, validatePack, type PackFolder, type PlacedBlockWord } from '@pwfabric/pack'
import { judgeCompatibility, loadSources, type LoadedSources } from '../dev/sources.js'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { boolFlag, guard, stringFlag, stringFlags, UsageError } from './lib/flags.js'
import { CommandFailure } from './lib/failure.js'
import { cacheDir, readCachedPack, readPackSource, resolveFrom } from './lib/project.js'
import { engineVersion, pinsOf, readIdentityFile, type PackPin } from './lib/identity.js'
import { addPack } from './add.js'
import { compareVersions, parseVersion } from './lib/semver.js'
import { printable } from './lib/printable.js'
import { isObject, receiptRel, surfaceOrderOf, readJsonObject } from './lib/app-files.js'
import { blockSourcesOf, injectedProps, messagesOf } from './lib/report.js'

export { compareVersions }


/** A block's props from its manifest: `definition.props[].name`. */
function blockProps(pack: PackFolder): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const [path, bytes] of pack.files) {
    const m = /^(?:atoms\/)?blocks\/(.+)\/manifest\.json$/.exec(path)
    if (!m) continue
    let doc: unknown
    try {
      doc = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      continue
    }
    const id = isObject(doc) && typeof doc['id'] === 'string' ? doc['id'] : (m[1] as string).replace(/\//g, '.')
    const def = isObject(doc) && isObject(doc['definition']) ? doc['definition'] : {}
    const props = Array.isArray(def['props']) ? def['props'].filter(isObject).map((p) => p['name']).filter((n): n is string => typeof n === 'string') : []
    out.set(id, new Set(props))
  }
  return out
}

/** Patterns a pack ships, by name. */
function patternNames(pack: PackFolder): Set<string> {
  return new Set([...pack.files.keys()].map((p) => /^(?:atoms\/)?patterns\/([^/]+)\.json$/.exec(p)?.[1]).filter((n): n is string => !!n))
}

/** The sections of a CHANGELOG.md for versions after `from` up to `to`. */
export function changelogBetween(text: string, from: string, to: string): string[] {
  const lines = text.split(/\r?\n/)
  const out: string[] = []
  let keep = false
  for (const line of lines) {
    const head = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?/.exec(line)
    if (head) keep = compareVersions(head[1] as string, from) > 0 && compareVersions(head[1] as string, to) <= 0
    else if (/^##\s/.test(line)) keep = false
    if (keep) out.push(line)
  }
  while (out.length > 0 && out[out.length - 1]?.trim() === '') out.pop()
  return out
}

/** Where the app's receipts use a block type (by its id or its last name) with a prop. */
async function usesOf(root: string, keys: readonly string[], blockId: string, prop?: string): Promise<string[]> {
  const short = blockId.split('.').pop()
  const hits: string[] = []
  for (const key of keys) {
    const receipt = await readJsonObject(root, receiptRel(key)).catch(() => undefined)
    const walk = (nodes: unknown): void => {
      for (const n of Array.isArray(nodes) ? nodes : []) {
        if (!isObject(n)) continue
        if ((n['type'] === blockId || n['type'] === short) && (prop === undefined || (isObject(n['props']) && prop in n['props']))) {
          hits.push(`${key}#${String(n['id'] ?? '?')}`)
        }
        walk(n['children'])
      }
    }
    walk(receipt?.['blocks'])
  }
  return hits
}

/** A word the newer build's blocks read and the app's messages do not set, with every placed block that reads it. */
export interface MissingWord {
  readonly id: string
  readonly usedAt: readonly Pick<PlacedBlockWord, 'atomId' | 'block' | 'path'>[]
}

/**
 * What `pwf validate` would report as MESSAGES_MISSING of `build`'s blocks
 * once the app pins it: the app's sources with this build in the place of the
 * pinned one, judged by the same rules.
 */
function missingWords(root: string, loaded: LoadedSources, pin: PackPin, build: PackFolder): MissingWord[] {
  if (!loaded.app) return []
  const { unset } = messagesOf(root)
  const own = blockSourcesOf(loaded)
  const next = { folder: build, atoms: validatePack(build).atoms, label: `${pin.id} (newer build)` }
  // The app is first, then its packs in pin order: the first that defines a type draws it.
  const at = loaded.packs.findIndex((s) => s.id === pin.id)
  const sources = at < 0 ? [...own, next] : own.map((s, i) => (i === at + 1 ? next : s))
  const ofBuild = new Set(next.atoms.map((a) => a.id))
  const byId = new Map<string, PlacedBlockWord[]>()
  for (const w of placedBlockWords(sources, injectedProps(root))) {
    if (ofBuild.has(w.atomId) && unset(w.id)) byId.set(w.id, [...(byId.get(w.id) ?? []), w])
  }
  return [...byId].map(([id, words]) => ({ id, usedAt: words.map(({ atomId, block, path }) => ({ atomId, block, path })) }))
}

export interface Candidate {
  readonly version: string
  /** The `.pwpack` or folder it was read from (absolute). */
  readonly source: string
  readonly engines?: string
  readonly runtime?: string
  readonly runsOnThisEngine: boolean
  readonly major: boolean
  readonly removedBlocks: readonly string[]
  readonly removedProps: readonly { readonly block: string; readonly prop: string; readonly usedAt: readonly string[] }[]
  readonly removedPatterns: readonly string[]
  readonly usedRemovedBlocks: readonly string[]
  /** The words this build's blocks read of the app's that the app does not set (`pwf validate`: MESSAGES_MISSING). */
  readonly missingWords: readonly MissingWord[]
  readonly changelog: readonly string[]
}

export interface PackUpgrade {
  readonly id: string
  readonly pinned: string
  /** The cached build of the pinned version was there to compare with. */
  readonly compared: boolean
  readonly candidates: readonly Candidate[]
  /** The version pwf re-pins to (or would, under --check); none when no candidate fits. */
  readonly chosen?: string
  readonly repinned?: boolean
  readonly note?: string
}

/** Every pack build under the `--from` paths: a `.pwpack` / `.tgz`, a pack folder, or a folder of either. */
async function sourcesOf(paths: readonly string[]): Promise<{ path: string; pack: PackFolder; id: string; version: string; engines?: string; runtime?: string }[]> {
  const out: { path: string; pack: PackFolder; id: string; version: string; engines?: string; runtime?: string }[] = []
  const read = async (path: string): Promise<boolean> => {
    const pack = await readPackSource(path).catch(() => null)
    const identity = pack ? validatePack(pack).identity : undefined
    if (!pack || !identity) return false
    out.push({ path, pack, id: identity.id, version: identity.version, ...(identity.engines?.pwfabric ? { engines: identity.engines.pwfabric } : {}), ...(identity.runtime ? { runtime: identity.runtime } : {}) })
    return true
  }
  for (const p of paths) {
    const st = await stat(p).catch(() => null)
    if (!st) throw new UsageError(`--from ${p}: no such file or folder`)
    if (st.isFile() || (await stat(join(p, 'pwpack.json')).catch(() => null))) {
      if (!(await read(p))) throw new CommandFailure('PACK_INVALID', `${p} is not a readable pack build`)
      continue
    }
    for (const name of await readdir(p)) {
      const child = join(p, name)
      const cst = await stat(child)
      if (cst.isDirectory() ? await stat(join(child, 'pwpack.json')).catch(() => null) : /\.(?:pwpack|tgz)$/.test(name)) await read(child)
    }
  }
  return out
}

export interface UpgradeOptions {
  readonly from: readonly string[]
  readonly check: boolean
  readonly to?: { readonly id: string; readonly version: string }
  readonly engine?: string
  /** Move only these pack ids; every other pin stays whatever the builds under `from` hold. */
  readonly only?: readonly string[]
}

export async function upgradePacks(root: string, options: UpgradeOptions): Promise<PackUpgrade[]> {
  const identity = await readIdentityFile(root)
  const pins = pinsOf(identity as { packs?: PackPin[] })
  if (options.to && !pins.some((p) => p.id === options.to?.id)) throw new UsageError(`--to ${options.to.id}: the app pins no such pack`)
  const engine = options.engine ?? engineVersion()
  const builds = await sourcesOf(options.from)
  const app = isObject(identity['app']) ? identity['app'] : {}
  const keys = [...surfaceOrderOf(app), ...['notFound', 'signIn'].map((k) => app[k]).filter((k): k is string => typeof k === 'string')]
  const loaded = builds.length > 0 ? await loadSources(root) : undefined
  const results: PackUpgrade[] = []
  for (const pin of pins) {
    if (options.to && options.to.id !== pin.id) continue
    if (options.only && !options.only.includes(pin.id)) continue
    let pinned: PackFolder | undefined
    try {
      pinned = await readCachedPack(cacheDir(root, pin.id, pin.version))
    } catch {
      pinned = undefined
    }
    const oldBlocks = pinned ? blockProps(pinned) : new Map<string, Set<string>>()
    const oldPatterns = pinned ? patternNames(pinned) : new Set<string>()
    const newer = builds.filter((b) => b.id === pin.id && compareVersions(b.version, pin.version) > 0).sort((a, b) => compareVersions(b.version, a.version))
    const seen = new Set<string>()
    const candidates: Candidate[] = []
    for (const b of newer) {
      if (seen.has(b.version)) continue
      seen.add(b.version)
      const blocks = blockProps(b.pack)
      const removedBlocks = [...oldBlocks.keys()].filter((id) => !blocks.has(id))
      const removedProps: Candidate['removedProps'][number][] = []
      for (const [id, props] of oldBlocks) {
        const now = blocks.get(id)
        if (!now) continue
        for (const prop of props) if (!now.has(prop)) removedProps.push({ block: id, prop, usedAt: await usesOf(root, keys, id, prop) })
      }
      const usedRemovedBlocks: string[] = []
      for (const id of removedBlocks) usedRemovedBlocks.push(...(await usesOf(root, keys, id)))
      const patterns = patternNames(b.pack)
      const log = b.pack.files.get('CHANGELOG.md')
      candidates.push({
        version: b.version,
        source: b.path,
        ...(b.engines ? { engines: b.engines } : {}),
        ...(b.runtime ? { runtime: b.runtime } : {}),
        // `runtime` decides when declared (5.0); `engines.pwfabric` only for a build without it.
        runsOnThisEngine: judgeCompatibility({ ...(b.runtime ? { runtime: b.runtime } : {}), ...(b.engines ? { engines: { pwfabric: b.engines } } : {}) }, engine).ok,
        major: parseVersion(b.version)?.[0] !== parseVersion(pin.version)?.[0],
        removedBlocks,
        removedProps,
        removedPatterns: [...oldPatterns].filter((n) => !patterns.has(n)),
        usedRemovedBlocks,
        missingWords: loaded ? missingWords(root, loaded, pin, b.pack) : [],
        changelog: log ? changelogBetween(new TextDecoder().decode(log), pin.version, b.version) : [],
      })
    }
    const wanted = options.to?.version
    let chosen: Candidate | undefined
    let note: string | undefined
    if (wanted !== undefined) {
      chosen = candidates.find((c) => c.version === wanted)
      if (!chosen) note = compareVersions(wanted, pin.version) <= 0 ? `${wanted} is not newer than the pinned ${pin.version}` : `no build of ${pin.id}@${wanted} under --from`
      else if (!chosen.runsOnThisEngine) {
        note = chosen.runtime
          ? `${pin.id}@${wanted} declares runtime "${chosen.runtime}", which this engine does not implement (${engine})`
          : `${pin.id}@${wanted} declares engines.pwfabric "${chosen.engines}", which excludes this engine (${engine})`
        chosen = undefined
      }
    } else {
      chosen = candidates.find((c) => c.runsOnThisEngine)
      if (!chosen && candidates.length > 0) note = `every newer build excludes this engine (${engine})`
    }
    let repinned: boolean | undefined
    if (chosen && !options.check) {
      await addPack(root, chosen.source, { id: pin.id, version: chosen.version })
      repinned = true
    }
    results.push({ id: pin.id, pinned: pin.version, compared: pinned !== undefined, candidates, ...(chosen ? { chosen: chosen.version } : {}), ...(repinned ? { repinned } : {}), ...(note ? { note } : {}) })
  }
  return results
}

function parseTo(value: string | undefined): UpgradeOptions['to'] {
  if (value === undefined) return undefined
  const at = value.lastIndexOf('@')
  if (at <= 0 || !parseVersion(value.slice(at + 1))) throw new UsageError(`--to takes <pack id>@<version>, e.g. @pwpack/acme/kit@2.1.0 (not "${value}")`)
  return { id: value.slice(0, at), version: value.slice(at + 1) }
}

/** Prints what {@link upgradePacks} found, pack by pack; `where` says where newer builds were looked for. */
export function printUpgrades(real: CommandIO, results: readonly PackUpgrade[], where: string): void {
  // Block ids, props and changelog lines come from pack files: data, printed without control characters.
  const io: CommandIO = { ...real, out: (l) => real.out(printable(l)), err: (l) => real.err(printable(l)) }
  for (const r of results) {
    io.out(`${r.id}@${r.pinned}`)
    if (r.candidates.length === 0) io.out(`  no newer build${where}`)
    for (const c of r.candidates) {
      io.out(`  ${c.version}${c.major ? ' (new major: expect breaking changes)' : ''}${c.runsOnThisEngine ? '' : c.runtime ? ` — not for this engine (runtime "${c.runtime}")` : ` — excludes this engine (engines.pwfabric "${c.engines}")`}`)
      if (!r.compared) io.out(`    the pinned build is not cached, so nothing was compared (pwf add ${r.id}@${r.pinned})`)
      for (const id of c.removedBlocks) io.out(`    block removed: ${id}`)
      if (c.usedRemovedBlocks.length > 0) io.out(`      used at ${c.usedRemovedBlocks.join(', ')}`)
      for (const p of c.removedProps) io.out(`    prop removed: ${p.block} ${p.prop}${p.usedAt.length ? ` — set at ${p.usedAt.join(', ')}` : ''}`)
      for (const n of c.removedPatterns) io.out(`    pattern removed: ${n}`)
      if (c.missingWords.length > 0) io.out('    words it asks the app for, not set in its messages (pwf validate refuses the app without them):')
      for (const w of c.missingWords) io.out(`      ${w.id} — ${w.usedAt.map((u) => `${u.atomId}, ${u.block} in ${u.path}`).join('; ')}`)
      if (c.changelog.length > 0) for (const line of c.changelog) io.out(`    | ${line}`)
      else io.out('    (no CHANGELOG.md in this build: changed behaviour, renamed values and new required props are not known to pwf)')
    }
    if (r.note) io.err(`  ${r.note}`)
    if (r.chosen) io.out(r.repinned ? `  re-pinned to ${r.chosen}` : `  would re-pin to ${r.chosen} (run without --check)`)
  }
}

export async function runUpgrade(args: ParsedArgs, io: CommandIO): Promise<number> {
  if (args.positionals.length > 0) throw new UsageError(`unexpected argument "${args.positionals[0]}"`)
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const from = stringFlags(args, 'from').map((p) => resolveFrom(io.cwd, p))
  const check = boolFlag(args, 'check')
  const to = parseTo(stringFlag(args, 'to'))
  const results = await upgradePacks(root, { from, check, ...(to ? { to } : {}) })
  if (boolFlag(args, 'json')) {
    io.out(JSON.stringify({ check, packs: results }, null, 2))
    return results.some((r) => r.note && to) ? 1 : 0
  }
  if (from.length === 0) {
    io.out('pwf upgrade moves packs to builds you have: name the newer builds with --from <.pwpack|folder>.')
    io.out('Packs of the PhiWebs market are checked and moved with `pwf outdated` and `pwf update`.')
  }
  printUpgrades(io, results, from.length ? ' under --from' : '')
  if (results.length === 0) io.out(to ? `the app pins no ${to.id}` : 'the app pins no packs')
  return results.some((r) => r.note && to) ? 1 : 0
}

export const upgrade: Command = {
  name: 'upgrade',
  summary: "Move the app's pinned packs to newer builds, reporting what changed between them",
  usage: `pwf upgrade [--check] [--from <.pwpack|folder>]... [--to <pack id>@<version>] [--dir <app>] [--json]

  --from <path>  a newer pack build: a .pwpack, a pack folder, or a folder
                 holding several (repeatable)
  --to <ref>     upgrade only this pack, to exactly this version
  --check        report only; change nothing
  --dir <path>   the app folder (default: the current folder)

pwf upgrade looks at no registry: the newer builds are the ones --from
names. Packs of the PhiWebs market are checked with \`pwf outdated\` and
moved (with these same checks) by \`pwf update\`. For each pinned pack with a newer
build: whether it runs on this engine (its runtime, or engines.pwfabric
when it declares no runtime), whether its major
changed, the blocks, props (definition.props) and patterns the pinned build
has and the newer one does not, with the receipts that still use them (e.g.
a navbar's sticky), the words the newer build's blocks read of the app's
that its messages do not set, with the blocks that read them (pwf validate
reports them as MESSAGES_MISSING once the pack is moved), and the build's
CHANGELOG.md between the two versions when it carries one. What pwf cannot know is said so: a changed default, a
renamed enum value or a new behaviour shows only in a changelog.

Without --check each pack is re-pinned to its newest build this engine runs
(or the --to version), as \`pwf add\` installs it (cache, pin, requires
^<major>.0.0). Exit 1 when --to names a version that cannot be used.`,
  run: (args, io) => guard('upgrade', io, () => runUpgrade(args, io)),
}
