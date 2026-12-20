/**
 * `pwf build [dir] [--out <dir>]` — assembles the app into a static pwapp on
 * disk (default `<dir>/.pwf/out/`), ready for any static host or `pwf run`.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { PackError, type PackFolder } from '@pwfabric/pack'
import { assemblePwapp, atomsLine, type AssembleOptions, type AssembleResult } from '../dev/assemble.js'
import { formatDiagnostic, sortDiagnostics, type AssembleDiagnostic } from '../dev/diagnostics.js'
import { OutputFolderError, writePwapp } from '../dev/output.js'
import { appFolderFiles } from '../dev/out-app.js'
import { cliVersion } from '../version.js'
import { ROUTER_MODES, type RouterMode } from '../dev/shell.js'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { CommandFailure } from './lib/failure.js'
import { UsageError } from './lib/flags.js'
import { validateProject } from './lib/report.js'
import { readProject } from './lib/project.js'

function shown(cwd: string, path: string): string {
  const rel = relative(cwd, path)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path
}

/** How a build routes: `runApp`'s router, and the app's base under path routing. */
export interface BuildRouting {
  readonly router: RouterMode
  /** The app's base path (`<base href>`), ending in `/`; only with `path` or `auto`. */
  readonly base?: string
}

/**
 * The routing a caller asked for (`--router`, `--base`; the MCP tool's
 * `router`, `base`), checked: a router that is not hash, path or auto, a base
 * that is not a path from `/`, or a base under hash routing is a
 * {@link UsageError}, worded with the caller's `names` for the two inputs.
 * Absent: hash routing.
 */
export function buildRouting(router: unknown, base: unknown, names: { readonly router: string; readonly base: string } = { router: '--router', base: '--base' }): BuildRouting {
  if (router !== undefined && !(typeof router === 'string' && (ROUTER_MODES as readonly string[]).includes(router))) {
    throw new UsageError(`${names.router} takes ${ROUTER_MODES.join(', ')}${typeof router === 'string' && router ? ` (not "${router}")` : ''}`)
  }
  const mode = (router ?? 'hash') as RouterMode
  if (base === undefined) return { router: mode }
  if (typeof base !== 'string' || !base.startsWith('/') || base.startsWith('//') || /[\s"<>]/.test(base)) {
    throw new UsageError(`${names.base} takes the path the app is served under, starting with / (e.g. /shop/)`)
  }
  if (mode === 'hash') throw new UsageError(`${names.base} is for path routing; set ${names.router} to path (or auto) with it`)
  return { router: mode, base: base.endsWith('/') ? base : `${base}/` }
}

export interface BuiltProject {
  /** The assembly: its diagnostics, stats and files. */
  readonly result: AssembleResult
  /** The output folder (absolute). */
  readonly out: string
  /** Whether the pwapp was written: false when the assembly has errors. */
  readonly written: boolean
  /** How the written app routes. */
  readonly routing: BuildRouting
}

const NOTHING_BUILT: AssembleResult['stats'] = { pages: 0, blocks: 0, engines: 0, atoms: 0, compiled: 0, fromCache: 0, failed: 0 }

/**
 * Validates the app at `root`, then assembles it. What `pwf validate`
 * refuses is refused here too, before anything is compiled, and its warnings
 * are in the result beside the assembly's own, each said once: the two
 * commands report the same findings. (Validate's notes stay with validate.)
 */
export async function assembleChecked(root: string, options: AssembleOptions = {}): Promise<AssembleResult> {
  const started = performance.now()
  let folder: PackFolder
  try {
    folder = await readProject(root)
  } catch (e) {
    // A folder that cannot be read is the assembly's own finding (APP_UNREADABLE).
    if (e instanceof PackError) return assemblePwapp(root, options)
    throw e
  }
  const checked = await validateProject(root, folder)
  const found = checked.issues.filter((i) => i.severity !== 'info')
  if (!checked.ok) return { ok: false, files: new Map(), diagnostics: sortDiagnostics(found), stats: NOTHING_BUILT, ms: Math.round(performance.now() - started) }
  const result = await assemblePwapp(root, options)
  const key = (d: AssembleDiagnostic): string => `${d.code}\u0000${d.path ?? ''}\u0000${d.message}`
  const said = new Set(result.diagnostics.map(key))
  return { ...result, diagnostics: sortDiagnostics([...result.diagnostics, ...found.filter((i) => !said.has(key(i)))]) }
}

/**
 * Assembles the app at `root` ({@link assembleChecked}) and, when it has no errors, writes the pwapp to
 * `out` (absolute; default `<root>/.pwf/out`), routing as `routing` says
 * (default hash). Throws a {@link CommandFailure} (OUTPUT_FOLDER_IN_USE) when
 * `out` holds something that is not a build.
 */
export async function buildProject(
  root: string,
  out: string = resolve(root, '.pwf', 'out'),
  routing: BuildRouting = { router: 'hash' }
): Promise<BuiltProject> {
  const epoch = process.env['SOURCE_DATE_EPOCH']
  if (epoch !== undefined && (!/^[0-9]+$/.test(epoch) || Number(epoch) > 8640000000000)) {
    throw new Error('Invalid SOURCE_DATE_EPOCH: expected Unix seconds')
  }
  const result = await assembleChecked(root, {
    ...(epoch === undefined ? {} : { publishedAt: new Date(Number(epoch) * 1000).toISOString() }),
    router: routing.router,
    ...(routing.base !== undefined ? { base: routing.base } : {}),
  })
  if (!result.ok) return { result, out, written: false, routing }
  try {
    await writePwapp(result.files, out)
  } catch (e) {
    if (e instanceof OutputFolderError) throw new CommandFailure('OUTPUT_FOLDER_IN_USE', e.message)
    throw e
  }
  return { result, out, written: true, routing }
}

/** `built 1 page, 3 block types, 0 engines — 56/57 atoms compiled (…) in 120 ms` */
export function buildSummary(result: AssembleResult): string {
  const { stats } = result
  return `built ${stats.pages} page${stats.pages === 1 ? '' : 's'}, ${stats.blocks} block type${stats.blocks === 1 ? '' : 's'}, ${
    stats.engines
  } engine${stats.engines === 1 ? '' : 's'} — ${atomsLine(stats)} in ${result.ms} ms`
}

/** `router: path, base / — …`, for a build that does not route by hash; undefined for hash. */
export function routingLine(routing: BuildRouting): string | undefined {
  return routing.router === 'hash'
    ? undefined
    : `router: ${routing.router}, base ${routing.base ?? '/'} — one document per page (<page>/index.html) and 404.html, which a static host serves as they are`
}

/** Reads a JSON file of the source, or undefined when it is not there. */
async function sourceJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Writes the JS-free app folder (`app.json` and `pwapp/`) for the assembled app at `root` into `out`.
 * A folder that holds something other than an app folder is refused.
 */
export async function writeAppFolder(root: string, result: AssembleResult, out: string): Promise<number> {
  if (existsSync(out) && (await readdir(out)).length > 0 && !existsSync(join(out, 'app.json'))) {
    throw new CommandFailure('OUTPUT_FOLDER_IN_USE', `${out} is not empty and is not an app folder (no app.json); choose another folder`)
  }
  const pack = (await sourceJson(join(root, 'pwpack.json'))) as { version?: unknown } | undefined
  const files = appFolderFiles({
    files: result.files,
    engine: cliVersion(),
    version: typeof pack?.version === 'string' ? pack.version : '0.0.0',
    auth: await sourceJson(join(root, 'app', 'definitions', 'auth.json')),
    launcher: await sourceJson(join(root, 'app', 'launcher.json')),
  })
  await rm(join(out, 'pwpack'), { recursive: true, force: true })
  await rm(join(out, 'app.json'), { force: true })
  for (const [path, bytes] of files) {
    const target = join(out, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
  return files.size
}

/** Every finding, errors to stderr; after errors, the line that says nothing was written. */
function printDiagnostics(io: CommandIO, result: AssembleResult): void {
  for (const d of result.diagnostics) (d.severity === 'error' ? io.err : io.out).call(io, formatDiagnostic(d))
  if (result.ok) return
  const errors = result.diagnostics.filter((d) => d.severity === 'error').length
  io.err(`pwf build: ${errors} error${errors === 1 ? '' : 's'}; nothing written`)
}

export async function runBuild(args: ParsedArgs, io: CommandIO): Promise<number> {
  const root = resolve(io.cwd, args.positionals[0] ?? '.')
  const outFlag = args.flags['out']
  if (outFlag === true || outFlag === '') {
    io.err('pwf build: --out needs a folder')
    return 2
  }
  const appFlag = args.flags['out-app']
  if (appFlag === true || appFlag === '') {
    io.err('pwf build: --out-app needs a folder')
    return 2
  }
  if (appFlag !== undefined && outFlag !== undefined) {
    io.err('pwf build: --out and --out-app are two different outputs; give one')
    return 2
  }
  let routing: BuildRouting
  try {
    routing = buildRouting(args.flags['router'], args.flags['base'])
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    io.err(`pwf build: ${e.message}`)
    return 2
  }
  if (typeof appFlag === 'string') {
    const result = await assembleChecked(root, { router: 'hash' })
    printDiagnostics(io, result)
    if (!result.ok) return 1
    try {
      const n = await writeAppFolder(root, result, resolve(io.cwd, appFlag))
      io.out(buildSummary(result))
      io.out(`wrote the app folder (${n} files, no code) to ${shown(io.cwd, resolve(io.cwd, appFlag))}`)
      return 0
    } catch (e) {
      if (e instanceof CommandFailure) {
        io.err(`pwf build: ${e.message}`)
        return 1
      }
      throw e
    }
  }
  let built: BuiltProject
  try {
    built = await buildProject(root, typeof outFlag === 'string' ? resolve(io.cwd, outFlag) : undefined, routing)
  } catch (e) {
    if (e instanceof CommandFailure) {
      io.err(`pwf build: ${e.message}`)
      return 1
    }
    throw e
  }
  const { result } = built
  printDiagnostics(io, result)
  if (!built.written) return 1
  io.out(buildSummary(result))
  const line = routingLine(routing)
  if (line) io.out(line)
  io.out(`wrote ${result.files.size} files to ${shown(io.cwd, built.out)}`)
  // What search engines and language models read, when the app declares its origin.
  const found = ['sitemap.xml', 'llms.txt', 'llms-full.txt'].filter((f) => result.files.has(f))
  if (found.length > 0) io.out(`for search engines and language models: ${found.join(', ')}`)
  return 0
}

export const buildCommand: Command = {
  name: 'build',
  summary: 'Assemble the app into a static pwapp folder',
  usage: `pwf build [dir] [--out <dir> | --out-app <dir>] [--router <hash|path|auto>] [--base <path>]

  dir              the app folder (default: the current folder)
  --out <dir>      where to write the pwapp (default: <dir>/.pwf/out)
  --out-app <dir>  write a JS-free app folder instead: app.json and pwpack/ (definitions and media,
                   no blocks, no scripts), for a host that carries the engine and the blocks (a hub)
  --router <mode>  how the app routes, runApp's router (default hash):
                     hash  #/<page> addresses; works on every static host
                     path  /<page>/ addresses; every page is a document of its
                           own (index.html for the entry, <page>/index.html, and
                           404.html for an address that names no page), which a
                           static host serves with no configuration
                     auto  path where the browser can, else hash; the shell also
                           carries <meta name="pw-router" content="path">
  --base <path>    the path the app is served under, for path and auto
                   (default /; e.g. --base /shop/)

Validates first, as \`pwf validate\` does: on any error nothing is written, and
its warnings are printed with the build's own. A warning never stops a build.
Each finding has a number and a code (PWF2231 PIN_NOT_CACHED), both stable.

Each page's document carries its first frame as visible HTML, its title and
description, and — when app/plan.json declares the app's public "origin" — its
canonical address and Open Graph tags; sitemap.xml then lists every page and
robots.txt names it, and a path-routed build writes llms.txt (every page, with
its title and description) and llms-full.txt (every page's words as text).

The pwapp carries the PWFabric runner and renderer, which are under the
Business Source License 1.1. Building and testing is open to everyone; running
the app in production is covered by the licence's grant only for an individual
acting for themselves, for non-commercial purposes, and any other production
use (a business, an organisation, a client, an employer, a commercial purpose)
needs a commercial licence: https://pwfabric.com/licence. The build names the
licence in a header comment on assets/runner.*.js and assets/embed.*.js and
writes the licence texts and third-party notices to LICENSES/; publish them
with the app. pwf makes no licence check.`,
  run: runBuild,
}
