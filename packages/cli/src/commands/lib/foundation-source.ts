/**
 * Where `pwf create` finds a foundation pack when none is named with
 * `--foundation` or `PWF_FOUNDATION`:
 *
 *   1. signed in (`pwf login`): `@pwpack/foundation` from the PhiWebs
 *      workspace ({@link fetchFoundationFromService}), as `pwf add` downloads a pack;
 *   2. the drop folder ({@link packDropDir}): the `.pwpack` a subscriber or
 *      licensee received and put there by hand; the highest version wins.
 *
 * The licensor's foundation pack is proprietary and available only to PhiWebs
 * subscribers and commercial licensees. A foundation pack of the user's own
 * is named with `--foundation`.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readPwpack, validatePack } from '@pwfabric/pack'
import { configDir, type StoreOptions } from '../../phiwebs/config.js'
import { readSession } from '../../phiwebs/session.js'
import { packFromPhiWebs, type AddPackDeps, type PhiWebsPack } from '../add.js'
import { compareVersions } from '../upgrade.js'

/** The foundation pack's id on PhiWebs. */
export const FOUNDATION_ID = '@pwpack/foundation'

/** The folder, inside pwf's config folder, for packs delivered as files. */
export const PACK_DROP_FOLDER = 'packs'

/**
 * The drop folder: `%APPDATA%\pwfabric\packs` on Windows,
 * `$XDG_CONFIG_HOME/pwfabric/packs` or `~/.config/pwfabric/packs` elsewhere
 * (next to the files `pwf login` saves).
 */
export function packDropDir(store: StoreOptions): string {
  return join(configDir(store), PACK_DROP_FOLDER)
}

/**
 * The foundation pack of the signed-in PhiWebs workspace ({@link FOUNDATION_ID},
 * its latest version there), downloaded and checked against its sha256 by
 * the same code as `pwf add @pwpack/<name>`; null when pwf is not signed in.
 * A refusal is thrown with its code: PACK_NOT_ENTITLED for a workspace that
 * has neither a subscription nor a commercial licence.
 */
export async function fetchFoundationFromService(deps: AddPackDeps): Promise<PhiWebsPack | null> {
  if (!(await readSession(deps))) return null
  return packFromPhiWebs(FOUNDATION_ID, { id: FOUNDATION_ID }, deps)
}

export interface DroppedFoundation {
  readonly path: string
  readonly id: string
  readonly version: string
}

export interface DropFolderScan {
  /** The foundation to use: the highest version present. */
  readonly found?: DroppedFoundation
  /** `.pwpack` files in the folder that could not be read as a pack, with the reason. */
  readonly unreadable: readonly { readonly file: string; readonly reason: string }[]
}

/** Whether a pack id names a foundation: its last part is `foundation`. */
function isFoundationId(id: string): boolean {
  return id.split('/').pop() === 'foundation'
}

/**
 * Looks in the drop folder for `.pwpack` files whose pack id ends in
 * `/foundation` and picks the highest version. A file that is not a readable
 * pack is reported, never used. A missing folder is an empty one.
 */
export async function scanDropFolder(dir: string): Promise<DropFolderScan> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.toLowerCase().endsWith('.pwpack')).sort()
  const unreadable: { file: string; reason: string }[] = []
  let found: DroppedFoundation | undefined
  for (const name of names) {
    const path = join(dir, name)
    try {
      const identity = validatePack(await readPwpack(new Uint8Array(await readFile(path)))).identity
      if (!identity) {
        unreadable.push({ file: name, reason: 'its pwpack.json is missing or not valid' })
        continue
      }
      if (!isFoundationId(identity.id)) continue
      if (!found || compareVersions(identity.version, found.version) > 0) found = { path, id: identity.id, version: identity.version }
    } catch (error) {
      unreadable.push({ file: name, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { ...(found ? { found } : {}), unreadable }
}
