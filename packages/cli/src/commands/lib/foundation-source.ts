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
