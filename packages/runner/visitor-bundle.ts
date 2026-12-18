/**
 * What the visitor bundle (`dist/embed.js`) leaves out, as esbuild plugins.
 *
 * `embed.js` exposes whole module namespaces to blocks (`__pwfabric_runtime`,
 * `__pwfabric_core`, …), so nothing in them can be tree-shaken: whatever a
 * namespace reaches ships to every visitor of every app. What it reaches with
 * no use on a published page is cut here, at the one place the bundle is made:
 *
 * - **zod.** Not cut — absent: no package root bundled here imports it (3.0),
 *   and {@link noZod} turns any import that comes back into a build error.
 * - **Next.js.** Not cut — absent: the engine names no framework (5.0; the
 *   runtime's `NextImageAdapter` is gone), and {@link noNext} turns an import
 *   of `next` that comes back into a build error.
 *
 * What only a build, an install, a server or a tool runs is not cut here: it
 * is not in those namespaces at all. It lives on its package's subpaths
 * (`@pwfabric/core/host-imports`, `@pwfabric/contracts/pack`,
 * …); since 5.0 no authoring global is seeded. The bundle test lists each module
 * and fails if one comes back.
 *
 * Kept in its own module so the test that guards the budget builds the bundle
 * with exactly these plugins.
 *
 * @module @pwfabric/runner/embed/visitor-bundle
 */
import type { Plugin } from 'esbuild'

/**
 * zod has no place on a visitor's page (3.0): block props are declared in the
 * manifest and applied without a validation library, and the package roots
 * the bundle carries are zod-free. An import of zod that creeps back fails the
 * build here, naming the importer, instead of adding ~190 KB to every page.
 */
export const noZod: Plugin = {
  name: 'pwfabric-no-zod',
  setup(build) {
    build.onResolve({ filter: /^zod(\/.*)?$/ }, (args) => ({
      errors: [
        {
          text: `zod is not in embed.js: ${args.importer} imports '${args.path}'. Import the zod-free package root, or move the schema to a /schemas subpath (tooling only).`,
        },
      ],
    }))
  },
}

/** No framework's code on a visitor's page: an import of `next` fails the build, naming the importer. */
export const noNext: Plugin = {
  name: 'pwfabric-no-next',
  setup(build) {
    build.onResolve({ filter: /^next(\/.*)?$/ }, (args) => ({
      errors: [{ text: `next is not in embed.js: ${args.importer} imports '${args.path}'. The engine names no framework; a host supplies its own adapter (ImageAdapter).` }],
    }))
  },
}

export const visitorBundlePlugins: Plugin[] = [noZod, noNext]
