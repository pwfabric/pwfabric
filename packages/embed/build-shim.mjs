#!/usr/bin/env node
/**
 * Writes dist/ of the `@pwfabric/embed` shim from `@pwfabric/runner`, which
 * holds the code since 4.4.0.
 *
 *   dist/index.js, dist/index.d.ts   re-export `@pwfabric/runner/embed`
 *   dist/embed.js, dist/static.js    byte-for-byte copies of the runner's
 *   THIRD-PARTY-NOTICES.txt          a copy of the runner's (published with the package)
 *
 * `embed.js` and `static.js` are copies, not re-exports: they are classic
 * scripts that define a global (`PWFabric`, `PWFabricStatic`) and export
 * nothing, and a browser cannot resolve a bare specifier such as
 * `@pwfabric/runner/embed.js` from a `<script>` without an import map. A copy
 * serves the same bytes from the old path, to `<script src>`, to
 * `<script type="module">` and to `require.resolve('@pwfabric/embed/embed.js')`.
 * The test in `test/shim.test.mjs` fails if a copy differs from the runner's.
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const dist = join(root, 'dist')
const require = createRequire(import.meta.url)

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

writeFileSync(
  join(dist, 'index.js'),
  [
    '// @pwfabric/embed is deprecated: the code lives in @pwfabric/runner (import from "@pwfabric/runner/embed").',
    "export * from '@pwfabric/runner/embed'",
    "export { default } from '@pwfabric/runner/embed'",
    '',
  ].join('\n')
)
writeFileSync(
  join(dist, 'index.d.ts'),
  [
    '/** @deprecated `@pwfabric/embed` moved into `@pwfabric/runner`: import from `@pwfabric/runner/embed`. */',
    "export * from '@pwfabric/runner/embed'",
    "export { default } from '@pwfabric/runner/embed'",
    '',
  ].join('\n')
)
for (const file of ['embed.js', 'static.js']) copyFileSync(require.resolve(`@pwfabric/runner/${file}`), join(dist, file))
// The copies carry the third-party code the runner's bundles carry (React and others), so they carry its notices too.
copyFileSync(join(dirname(require.resolve('@pwfabric/runner/embed.js')), '..', 'THIRD-PARTY-NOTICES.txt'), join(root, 'THIRD-PARTY-NOTICES.txt'))
