/**
 * Writing an assembled pwapp to disk.
 */
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Thrown when the output folder holds something that is not a previous build. */
export class OutputFolderError extends Error {}

/**
 * Writes `files` into `outDir`, replacing a previous build there. A folder
 * that exists, is not empty and holds no `publish.json` is not a build this
 * command wrote, and is left alone.
 */
export async function writePwapp(files: ReadonlyMap<string, Uint8Array>, outDir: string): Promise<void> {
  const st = await stat(outDir).catch(() => null)
  if (st) {
    if (!st.isDirectory()) throw new OutputFolderError(`${outDir} exists and is not a folder`)
    const entries = await readdir(outDir)
    if (entries.length > 0 && !entries.includes('publish.json') && !(await interruptedBuild(outDir))) {
      throw new OutputFolderError(`${outDir} is not empty and holds no previous build (no publish.json); choose another --out`)
    }
    await rm(outDir, { recursive: true, force: true })
  }
  await mkdir(outDir, { recursive: true })
  // `publish.json` FIRST: a build cut short still says the folder is ours.
  const order = [...files].sort(([a], [b]) => (a === 'publish.json' ? -1 : b === 'publish.json' ? 1 : 0))
  for (const [path, bytes] of order) {
    const target = join(outDir, ...path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
}

/**
 * A build of ours that was cut short before its `publish.json` (an older
 * engine wrote it last): the engine's own files are there, `pwpack/project.json`
 * and `shims/runtime.mjs`, which nothing else writes. The next build replaces
 * it; it was refused, and the app could not be built again in place.
 */
async function interruptedBuild(outDir: string): Promise<boolean> {
  const has = async (path: string): Promise<boolean> => (await stat(join(outDir, path)).catch(() => null))?.isFile() === true
  return (await has('pwpack/project.json')) && (await has('shims/runtime.mjs'))
}
