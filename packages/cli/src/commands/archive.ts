/**
 * `pwf archive [dir]` — the deterministic one-file `.pwapp` of a built app.
 *
 * It packs what `pwf build` wrote and builds nothing itself. A `.pwapp` is
 * the served folder in the `.pwpack` framing (pwapp-format §4.1), so it is
 * written and read by the one archive library, with no `tar` program: the
 * bytes do not depend on the operating system.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DEFAULT_LIMITS, readFolder, readPwpack, writePwpack } from '@pwfabric/pack'
import type { Command, CommandIO, ParsedArgs } from './types.js'
import { isObject } from './lib/app-files.js'
import { CommandFailure } from './lib/failure.js'
import { guard, stringFlag, UsageError } from './lib/flags.js'
import { PWF_DIR, resolveFrom } from './lib/project.js'
import { readable } from './lib/unreadable.js'
import { archiveName } from './pack.js'
import { appFolderOf, isAppFolder } from './run.js'

/** Files an operating system drops into a folder it shows: never part of an app. */
const JUNK: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])
/** How many missing or changed files an error names. */
const MAX_NAMED = 10

type Files = ReadonlyMap<string, Uint8Array>

function json(files: Files, path: string): unknown {
  const bytes = files.get(path)
  if (!bytes) return undefined
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    return undefined
  }
}

/**
 * What keeps a folder from being a whole build: a file every pwapp has that is
 * not there (or is not JSON), a page, a shared module or a compiled module it
 * names and does not hold, and a module that is not the one the build wrote.
 */
export function buildProblems(files: Files): string[] {
  const problems = new Set<string>()
  const need = (path: string): void => {
    if (!files.has(path)) problems.add(`${path} is missing`)
  }
  need('index.html')
  for (const path of ['publish.json', 'blocks/manifest.json', 'pwpack/project.json']) {
    need(path)
    if (files.has(path) && json(files, path) === undefined) problems.add(`${path} is not readable JSON`)
  }
  for (const name of ['embed', 'runner']) {
    if (![...files.keys()].some((p) => p.startsWith(`assets/${name}.`) && p.endsWith('.js'))) problems.add(`assets/${name}.*.js is missing`)
  }
  const index = new TextDecoder().decode(files.get('index.html') ?? new Uint8Array())
  for (const m of index.matchAll(/"\.\/((?:assets|shims)\/[^"?#]+)/g)) need(m[1] as string)

  const project = json(files, 'pwpack/project.json')
  const receipts = isObject(project) && isObject(project['surfaceReceiptFiles']) ? Object.values(project['surfaceReceiptFiles']) : []
  for (const file of receipts) if (typeof file === 'string') need(`pwpack/${file}`)

  for (const manifest of ['blocks/manifest.json', 'engines/manifest.json']) {
    const entries = json(files, manifest)
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!isObject(entry) || typeof entry['moduleUrl'] !== 'string' || /^[a-z][a-z0-9+.-]*:|^\//i.test(entry['moduleUrl'])) continue
      const path = entry['moduleUrl'].replace(/^\.\//, '')
      const bytes = files.get(path)
      if (!bytes) problems.add(`${path} is missing`)
      else if (typeof entry['integrity'] === 'string' && /^[0-9a-f]{64}$/.test(entry['integrity']) && createHash('sha256').update(bytes).digest('hex') !== entry['integrity']) {
        problems.add(`${path} is not the file the build wrote`)
      }
    }
  }
  return [...problems]
}

/** Whether `path` is `folder` or inside it. */
function isInside(folder: string, path: string): boolean {
  const rel = relative(folder, path)
  return rel === '' || (!isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '..')
}

export interface ArchivedApp {
  readonly id: string
  readonly version: string
  /** The archive written (absolute). */
  readonly file: string
  readonly bytes: number
  /** Files in the archive. */
  readonly files: number
  /** The SHA-256 of the archive, lower-case hex. */
  readonly sha256: string
  /** The version `pwpack.json` states now, when it is not the one that was built. */
  readonly folderVersion?: string
}

/**
 * Writes the `.pwapp` of the build at `path` (an app folder: its `.pwf/out`;
 * else a built folder) to `out` (absolute). Default: `<name>-<version>.pwapp`
 * in the app folder, or in `cwd` for a build written elsewhere. Throws a
 * {@link CommandFailure} and writes nothing when there is no whole build
 * (OUTPUT_MISSING, OUTPUT_INCOMPLETE) or a reader would refuse the archive.
 */
export async function archiveApp(path: string, options: { readonly out?: string; readonly cwd: string }): Promise<ArchivedApp> {
  const st = await stat(path).catch(() => null)
  if (!st) throw new CommandFailure('OUTPUT_MISSING', `no such folder: ${path}`)
  if (!st.isDirectory()) throw new CommandFailure('OUTPUT_MISSING', `${path} is a file; give an app folder or a built folder`)
  const dir = (await isAppFolder(path)) ? join(path, PWF_DIR, 'out') : path
  if (!(await stat(dir).catch(() => null))?.isDirectory()) throw new CommandFailure('OUTPUT_MISSING', `there is no build at ${dir}; run pwf build first`)

  const { files } = await readable(() => readFolder(dir, { ignore: JUNK }), dir)
  if (!files.has('index.html') && !files.has('publish.json')) throw new CommandFailure('OUTPUT_MISSING', `${dir} is not a built app (no index.html); run pwf build first`)
  const problems = buildProblems(files)
  const published = json(files, 'publish.json')
  const built = isObject(published) && isObject(published['app']) ? published['app'] : {}
  const { id, version } = built
  if (problems.length === 0 && (typeof id !== 'string' || !id || typeof version !== 'string' || !version)) problems.push('publish.json names no app id and version')
  if (problems.length > 0) {
    const more = problems.length > MAX_NAMED ? `; and ${problems.length - MAX_NAMED} more` : ''
    throw new CommandFailure('OUTPUT_INCOMPLETE', `the build at ${dir} is not complete: ${problems.slice(0, MAX_NAMED).join('; ')}${more}. Run pwf build again; nothing written`)
  }

  const app = await appFolderOf(path)
  const name = archiveName(id as string, version as string).replace(/\.pwpack$/, '.pwapp')
  if (/[\\/:*?"<>|]/.test(name)) throw new CommandFailure('OUTPUT_INCOMPLETE', `publish.json names an app id or version that is no file name (${name}). Run pwf build again; nothing written`)
  const given = options.out
  const intoFolder = given !== undefined && (await stat(given).catch(() => null))?.isDirectory() === true
  const file = given === undefined ? join(app ?? options.cwd, name) : intoFolder ? join(given, name) : given
  if (isInside(resolve(dir), resolve(file))) throw new UsageError(`${file} is inside the build it packs; give --out a path outside ${dir}`)

  // Read back under the reader's own limits before anything is written: what is delivered opens.
  const bytes = await writePwpack({ files })
  await readable(() => readPwpack(bytes), `the .pwapp of ${dir} (a reader takes at most ${DEFAULT_LIMITS.maxEntries} files and folders, ${DEFAULT_LIMITS.maxEntryBytes / 1048576} MiB a file and ${DEFAULT_LIMITS.maxTotalBytes / 1048576} MiB in all)`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, bytes)

  const identity = app ? (JSON.parse(await readFile(join(app, 'pwpack.json'), 'utf8')) as { version?: unknown }) : undefined
  return {
    id: id as string,
    version: version as string,
    file,
    bytes: bytes.byteLength,
    files: files.size,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...(typeof identity?.version === 'string' && identity.version !== version ? { folderVersion: identity.version } : {}),
  }
}

export async function runArchive(args: ParsedArgs, io: CommandIO): Promise<number> {
  const outFlag = stringFlag(args, 'out')
  const done = await archiveApp(resolveFrom(io.cwd, args.positionals[0]), { cwd: io.cwd, ...(outFlag ? { out: resolveFrom(io.cwd, outFlag) } : {}) })
  if (done.folderVersion !== undefined) io.err(`warning: the build is version ${done.version}, pwpack.json now says ${done.folderVersion}; run pwf build to archive that one`)
  io.out(`Archived ${done.id}@${done.version}`)
  io.out(`  file    ${done.file}`)
  io.out(`  size    ${done.bytes} bytes, ${done.files} files`)
  io.out(`  sha256  ${done.sha256}`)
  return 0
}

export const archive: Command = {
  name: 'archive',
  summary: 'Write the one-file .pwapp of a built app',
  usage: `pwf archive [dir] [--out <file|folder>]

  dir           an app folder (its .pwf/out is packed) or a built folder
                (default: the current folder)
  --out <file>  where to write (default <name>-<version>.pwapp in the app folder,
                or in the current folder for a build written elsewhere); a folder
                that exists gets <name>-<version>.pwapp inside it

Packs what pwf build wrote, and builds nothing itself: run pwf build first. A
folder with no build, or one that lacks a file the app needs, is refused and
nothing is written. The .pwapp is one file to deliver; pwf run opens it.
It holds the built app, not its source folder (pwf pack writes that).
The same build always gives the same bytes. Two builds differ by the time in
publish.json; set SOURCE_DATE_EPOCH for pwf build to fix it.`,
  run: (args, io) => guard('archive', io, () => runArchive(args, io)),
}
