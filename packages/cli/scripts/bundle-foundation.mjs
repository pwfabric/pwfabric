#!/usr/bin/env node
/**
 * Packs the engine repository's foundation (`packs/foundation`, Apache-2.0)
 * into `foundation/foundation.pwpack`, which ships with this package: `pwf
 * create` stands a new app on it with no sign-in and no network. Runs after
 * `tsc` (it uses the CLI's own `pwf pack`). Outside the engine repository
 * there is nothing to pack and the CLI ships as it was built.
 */
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, '..', '..', 'packs', 'foundation')
const out = join(root, 'foundation', 'foundation.pwpack')
if (!existsSync(source)) {
  console.log('bundle-foundation: no packs/foundation beside this package; nothing bundled')
  process.exit(0)
}
rmSync(join(root, 'foundation'), { recursive: true, force: true })
const { packProject } = await import('../dist/commands/pack.js')
const packed = await packProject(source, out)
console.log(`bundle-foundation: ${packed.id}@${packed.version} ${packed.hash} (${packed.bytes} bytes)`)
