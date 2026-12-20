/**
 * A folder or an archive that could not be read, as a finding: the pack
 * library throws for it (`PackError`), and every command says it in the same
 * words. A reason with a number of its own (`UNSAFE_PATH`) is the finding;
 * any other (`LINK_ENTRY`, `GZIP_INVALID`) is named inside it.
 */
import { findingNumber } from '@pwfabric/contracts/findings'
import { PackError } from '@pwfabric/pack'
import { CommandFailure } from './failure.js'
import { addPinnedCommand } from './foundation-source.js'

export interface UnreadableFinding {
  readonly severity: 'error'
  readonly code: string
  readonly message: string
  readonly path?: string
}

/** What a thrown `PackError` says about the app's own folder, or about a pack to add. */
export function unreadableFinding(e: PackError, otherwise: 'APP_UNREADABLE' | 'PACK_UNREADABLE'): UnreadableFinding {
  const listed = findingNumber(e.code) !== undefined
  return { severity: 'error', code: listed ? e.code : otherwise, message: listed ? e.message : `${e.code}: ${e.message}`, ...(e.path !== undefined ? { path: e.path } : {}) }
}

/** A pinned pack whose copy in the cache cannot be read, with the command that puts it back. */
export function unreadablePinFinding(pin: { readonly id: string; readonly version: string }, cacheFolder: string, e: PackError): UnreadableFinding {
  return {
    severity: 'error',
    code: 'PACK_UNREADABLE',
    path: cacheFolder,
    message: `${pin.id}@${pin.version} in ${cacheFolder}/ cannot be read (${e.code}: ${e.message}). To put the build back: ${addPinnedCommand(pin.id, pin.version)}`,
  }
}

/** Runs `read`; what cannot be read is a {@link CommandFailure} with the finding's code. */
export async function readable<T>(read: () => Promise<T>, named: string): Promise<T> {
  try {
    return await read()
  } catch (e) {
    if (!(e instanceof PackError)) throw e
    const { code, message } = unreadableFinding(e, 'PACK_UNREADABLE')
    throw new CommandFailure(code, `${named} cannot be read: ${message}`)
  }
}
