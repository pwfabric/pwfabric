/**
 * The foundation pack `pwf create` stands a new app on when none is named
 * with `--foundation` or `PWF_FOUNDATION`: the one shipped with this pwf.
 *
 * The foundation (`@pwpack/foundation`, Apache-2.0) is the engine
 * repository's `packs/foundation`; `scripts/bundle-foundation.mjs` packs it
 * into this package's `foundation/foundation.pwpack` at build time. A
 * foundation of the user's own, or another version from the PhiWebs market,
 * is named with `--foundation`.
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The foundation pack's id. */
export const FOUNDATION_ID = '@pwpack/foundation'

/** This package's root, from `src/commands/lib` or `dist/commands/lib`. */
const PACKAGE_ROOT = new URL('../../../', import.meta.url)

/** The `.pwpack` shipped with this pwf, or undefined when it was built without one. */
export function bundledFoundationPath(): string | undefined {
  const path = fileURLToPath(new URL('foundation/foundation.pwpack', PACKAGE_ROOT))
  return existsSync(path) ? path : undefined
}

/**
 * The command that puts a pinned pack build in the project's cache, the same
 * in every finding that asks for it. The foundation ships with pwf and is
 * added from there, with no account; `pwf add <pack id>` asks the PhiWebs
 * market and so needs `pwf login`.
 */
export function addPinnedCommand(id: string, version: string): string {
  if (id === FOUNDATION_ID) {
    const path = bundledFoundationPath() ?? '<the foundation .pwpack>'
    return `pwf add ${/\s/.test(path) && !path.startsWith('<') ? `"${path}"` : path} (the foundation shipped with pwf)`
  }
  return id.startsWith('@pwpack/')
    ? `pwf add ${id}@${version} (from the PhiWebs market, after pwf login), or pwf add <its .pwpack or folder>`
    : `pwf add <the .pwpack or folder of ${id}@${version}>`
}

/** What a pin with no copy in the cache says, in `pwf validate`, `pwf build` and `pwf dev` alike. */
export function notCachedMessage(id: string, version: string, cacheFolder: string): string {
  return `${id}@${version} is pinned in pwpack.json but is not in ${cacheFolder}/. To put it there: ${addPinnedCommand(id, version)}`
}
