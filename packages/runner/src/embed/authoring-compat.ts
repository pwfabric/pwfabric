/**
 * The `@pwfabric/authoring` global, for the packs that still import it.
 *
 * A block written the documented way (before 4.4) imports `defineBlock` from
 * `@pwfabric/authoring` and calls it when its bundle loads. The page that runs
 * such a block resolves that specifier, through the import map, to the global
 * `__pwfabric_sdk`, which `embed.js` seeds with the object built here: the
 * runtime (the package root re-exports it) plus what a block calls on load.
 *
 * `@pwfabric/authoring` is frozen at its last 4.x and removed in 5.0; a block
 * declares its props in `manifest.json` and needs none of it. Until then this
 * module is the one place the page learns about the old package, and it is why
 * the CLI, the dev shell and the licence texts no longer need that package
 * installed. The factories, the custom-block registry and the props validators
 * of the old package compose and check blocks in tooling and are not carried:
 * a page runs none of them (see `__tests__/visitor-bundle.test.ts`, which also
 * fixes the size of the bundle).
 *
 * @module @pwfabric/runner/embed/authoring-compat
 */
import * as Runtime from '@pwfabric/runtime'
import * as AuthoringBlock from '@pwfabric/authoring/block'

/** What a block gets for `import { … } from '@pwfabric/authoring'` on a visitor's page. */
export const AuthoringCompat: Readonly<Record<string, unknown>> = Object.freeze({ ...Runtime, ...AuthoringBlock })
