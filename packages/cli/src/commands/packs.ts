/**
 * `pwf outdated` and `pwf update [pack]` — the pinned packs of an app against
 * the PhiWebs market. `outdated` lists, for each pinned market pack, the
 * pinned version, the newest version, and the newest the organisation's
 * licence covers. `update` downloads the newest licensed build of each pack
 * that is behind and hands it to the checks of `pwf upgrade` (engine
 * compatibility, removed blocks and props), which re-pins it.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { boolFlag, guard, stringFlag, UsageError } from './lib/flags.js'
import { CommandFailure } from './lib/failure.js'
import { resolveFrom } from './lib/project.js'
import { engineVersion, pinsOf, readIdentityFile, type PackPin } from './lib/identity.js'
import { satisfiesSemverRange } from '@pwfabric/contracts/pack'
import { judgeCompatibility } from '../dev/sources.js'
import { compareVersions } from './lib/semver.js'
import { ensureProjectId } from './lib/project-id.js'
import { marketOf, type AddPackDeps } from './add.js'
import { printUpgrades, upgradePacks, type PackUpgrade } from './upgrade.js'
import { downloadVersion, openDownloaded, newestLicensed, packVersions, parsePackRef, type MarketOptions } from '../phiwebs/market.js'
import { printable } from './lib/printable.js'
import { URL_HELP } from './login.js'

/** What `outdated` and `update` reach outside the process; tests replace each. */
export type PacksDeps = Omit<AddPackDeps, 'env' | 'authUrl' | 'apiUrl'>

export interface OutdatedRow {
  readonly id: string
  readonly pinned: string
  /** Absent when the market does not know the pack (a local one). */
  readonly newest?: string
  readonly newestLicensed?: string
  /** A newer licensed version exists. */
  readonly behind: boolean
  readonly note?: string
}

/** The pins that name a market pack (`@pwpack/<name>` or `@pwpack/<handle>/<name>`), all or the one `only` names. */
async function marketPins(root: string, only: string | undefined): Promise<readonly PackPin[]> {
  const pins = pinsOf((await readIdentityFile(root)) as { packs?: PackPin[] }).filter((p) => parsePackRef(p.id))
  if (only === undefined) return pins
  const ref = parsePackRef(only)
  if (!ref || ref.version) throw new UsageError(`"${only}" is not a pack id: use @pwpack/<name> or @pwpack/<handle>/<name> (no version)`)
  if (!pins.some((p) => p.id === ref.id)) throw new CommandFailure('PACK_NOT_PINNED', `the app pins no ${ref.id}`)
  return pins.filter((p) => p.id === ref.id)
}

/** For each pin: where it stands against the market. */
export async function outdated(root: string, market: MarketOptions, only?: string): Promise<OutdatedRow[]> {
  const rows: OutdatedRow[] = []
  for (const pin of await marketPins(root, only)) {
    let versions
    try {
      versions = await packVersions(pin.id, market)
    } catch (e) {
      if (e instanceof CommandFailure && e.code === 'NOT_FOUND') {
        rows.push({ id: pin.id, pinned: pin.version, behind: false, note: 'not on the PhiWebs market' })
        continue
      }
      throw e
    }
    const newest = versions[0]
    const licensed = newestLicensed(versions)
    rows.push({
      id: pin.id,
      pinned: pin.version,
      ...(newest ? { newest: newest.version } : {}),
      ...(licensed ? { newestLicensed: licensed.version } : {}),
      behind: licensed !== undefined && compareVersions(licensed.version, pin.version) > 0,
    })
  }
  return rows
}

function guardArgs(args: ParsedArgs, max: number): void {
  if (args.positionals.length > max) throw new UsageError(`unexpected argument "${args.positionals[max]}"`)
}

function marketArgs(args: ParsedArgs, io: CommandIO, deps: PacksDeps): AddPackDeps {
  const authUrl = stringFlag(args, 'auth-url')
  const api = stringFlag(args, 'api-url')
  return { ...deps, env: io.env, ...(authUrl ? { authUrl } : {}), ...(api ? { apiUrl: api } : {}) }
}

export async function runOutdated(args: ParsedArgs, io: CommandIO, deps: PacksDeps = {}): Promise<number> {
  guardArgs(args, 0)
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const rows = await outdated(root, await marketOf(marketArgs(args, io, deps), 'pwf outdated'))
  if (boolFlag(args, 'json')) {
    io.out(JSON.stringify({ packs: rows }, null, 2))
    return 0
  }
  if (rows.length === 0) io.out('the app pins no PhiWebs packs')
  for (const r of rows) {
    io.out(printable(r.id))
    io.out(`  pinned          ${r.pinned}`)
    if (r.note) io.out(`  ${r.note}`)
    else {
      io.out(`  newest          ${r.newest ?? 'none'}`)
      io.out(`  newest licensed ${r.newestLicensed ?? 'none (your licence covers no version)'}${r.behind ? '  <- update available' : ''}`)
      if (r.newest && r.newestLicensed && r.newest !== r.newestLicensed) io.out(`  ${r.newest} is outside your licence window`)
    }
  }
  if (rows.some((r) => r.behind)) io.out('Run `pwf update` to move to the newest licensed versions.')
  return 0
}

export interface UpdateResult {
  readonly checked: readonly OutdatedRow[]
  readonly upgrades: readonly PackUpgrade[]
  /** Packs that are behind but have no licensed newer version this engine can run. */
  readonly blocked: readonly { readonly id: string; readonly pinned: string; readonly newestLicensed: string; readonly reason: string }[]
}

const releaseOf = (v: string): string => v.replace(/-.*$/, '')

/**
 * Downloads, for each pinned market pack that is behind, the newest licensed
 * version this engine can run (walking down the licensed versions newer than
 * the pin until one's `runtime`, or `engines` without one, admits this
 * engine), then runs the upgrade
 * checks over them (and re-pins unless `check`).
 */
export async function update(root: string, market: MarketOptions, options: { only?: string; check: boolean; engine?: string }): Promise<UpdateResult> {
  const rows = await outdated(root, market, options.only)
  const behind = rows.filter((r) => r.behind && r.newestLicensed)
  if (behind.length === 0) return { checked: rows, upgrades: [], blocked: [] }
  const engine = releaseOf(options.engine ?? engineVersion())
  const projectId = await ensureProjectId(root)
  const blocked: UpdateResult['blocked'][number][] = []
  const dir = await mkdtemp(join(tmpdir(), 'pwf-update-'))
  const fetched = new Set<string>()
  try {
    for (const r of behind) {
      const newer = (await packVersions(r.id, market)).filter((v) => v.licensed === true && compareVersions(v.version, r.pinned) > 0)
      // `runtime` decides when the market reports it (5.0 packs); `engines` only without it.
      const target = newer.find((v) => (v.runtime !== undefined ? judgeCompatibility({ runtime: v.runtime }, engine).ok : satisfiesSemverRange(engine, v.engines)))
      if (!target) {
        blocked.push({ id: r.id, pinned: r.pinned, newestLicensed: r.newestLicensed as string, reason: `no licensed version newer than ${r.pinned} runs on this engine (${engine}); the newest, ${r.newestLicensed}, needs ${printable(newer[0]?.runtime !== undefined ? `runtime ${newer[0].runtime}` : (newer[0]?.engines ?? 'another engine'))}` })
        continue
      }
      const got = await downloadVersion(r.id, target, projectId, market)
      // The archive must be the pack and version asked for, or nothing of it is used.
      await openDownloaded(got)
      fetched.add(r.id)
      // Named by position: nothing the server sent names a file.
      await writeFile(join(dir, `${fetched.size}.pwpack`), got.bytes)
    }
    const upgrades = fetched.size === 0 ? [] : await upgradePacks(root, { from: [dir], check: options.check, only: [...fetched] })
    return { checked: rows, upgrades: upgrades.filter((u) => fetched.has(u.id)), blocked }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function runUpdate(args: ParsedArgs, io: CommandIO, deps: PacksDeps = {}): Promise<number> {
  guardArgs(args, 1)
  const root = resolveFrom(io.cwd, stringFlag(args, 'dir'))
  const check = boolFlag(args, 'check')
  const market = await marketOf(marketArgs(args, io, deps), 'pwf update')
  const result = await update(root, market, { check, ...(args.positionals[0] ? { only: args.positionals[0] } : {}) })
  if (boolFlag(args, 'json')) {
    io.out(JSON.stringify({ check, ...result }, null, 2))
    return 0
  }
  for (const b of result.blocked) io.err(`${b.id}@${b.pinned}: ${b.reason}; the pin stays`)
  if (result.upgrades.length === 0) {
    if (result.blocked.length > 0) return 0
    io.out(result.checked.length === 0 ? 'the app pins no PhiWebs packs' : 'every pinned PhiWebs pack is at the newest version your licence covers')
    return 0
  }
  printUpgrades(io, result.upgrades, ' among the newest licensed builds')
  return 0
}

export const outdatedCommand: Command = {
  name: 'outdated',
  summary: 'Show each pinned PhiWebs pack: pinned, newest and newest licensed version',
  usage: `pwf outdated [--dir <app>] [--json] [--auth-url <url>] [--api-url <url>]

  --dir <path>   the app folder (default: the current folder)
  --json         the rows as data
${URL_HELP}

Needs pwf login. For each pinned pack whose id is @pwpack/<name> or
@pwpack/<handle>/<name>, asks the market for its versions and prints the
pinned version, the newest version, and the newest your organisation's
licence covers. A pack the market does not know (a local one) is said so.`,
  run: (args, io) => guard('outdated', io, () => runOutdated(args, io)),
}

export const updateCommand: Command = {
  name: 'update',
  summary: 'Move pinned PhiWebs packs to the newest version your licence covers',
  usage: `pwf update [<pack id>] [--check] [--dir <app>] [--json] [--auth-url <url>] [--api-url <url>]

  <pack id>      update only this pack (default: every pinned PhiWebs pack)
  --check        report only; pin nothing
  --dir <path>   the app folder (default: the current folder)
  --json         the result as data
${URL_HELP}

Needs pwf login. Downloads (and checks against their sha256) the newest
licensed build of each pinned pack that is behind and runs on this engine (its
runtime, or its engines range when it declares no runtime; older licensed
versions are tried when the newest does not), and passes it to the checks of
\`pwf upgrade\`: whether it runs on this engine,
whether its major changed, the blocks and props it no longer has and the
receipts that still use them, its CHANGELOG. A build that runs on this engine
is re-pinned as \`pwf add\` installs it; one that does not is reported and the
pin stays.`,
  run: (args, io) => guard('update', io, () => runUpdate(args, io)),
}
