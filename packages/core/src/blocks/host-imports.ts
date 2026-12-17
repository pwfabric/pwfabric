/**
 * Block Host Imports — what a dynamically loaded block may import, and what the
 * host must therefore provide.
 *
 * WHY THIS EXISTS. A published block is bundled per atom with esbuild and
 * loaded in the browser through `<script type="importmap">` + `import(blob:…)`.
 * Two kinds of import survive that: relative paths to files inside the block's
 * own pack, and a short list of BARE specifiers that are left unbundled for the
 * host to supply. That list appears in three places — the bundler's externals,
 * the host's import map and the shim files the host serves — and a specifier
 * missing from any one of them fails at load time ("Failed to resolve module
 * specifier" inside the blob module).
 *
 * This module is that contract, in one place, so the bundler's allowlist, the
 * host's import map and the shim files are all DERIVED and can be checked
 * against each other instead of drifting in silence.
 *
 * WHY NOT IN `@pwfabric/contracts`, where `dynamic-artifact.ts` already lives.
 * The contracts package is treated as immutable after release: every change to
 * its surface, even an additive one, goes through a stricter review. This list has to
 * change whenever a package joins or leaves the allowlist; putting it behind a
 * ceremony is what would recreate the drift it exists to prevent. It lives here,
 * where an additive export is an ordinary minor.
 *
 * @module @pwfabric/core/host-imports
 */

// ============================================================
// THE CONTRACT
// ============================================================

/**
 * How the host hands a shared module to a dynamically loaded block.
 *
 * `global` — the shim re-exports from `globalThis[global]`, which the host seeds
 * from its OWN bundled import. This is the mechanism for anything whose IDENTITY
 * must be shared: one React dispatcher, one event bus, one set of contract
 * values. Two instances of these is not "slightly wasteful", it is broken —
 * `useSurfaceEvents` reading a second context makes `emit()` a silent no-op.
 *
 * `module` (5.0) — a library the host serves as ONE shared module file, built
 * from the package named in {@link HostImport.package}: the import map points
 * the specifier at it, and the browser fetches it only when a block on the
 * page imports it. Nothing seeds a global and the renderer bundle does not
 * carry it, so an app whose blocks never import it pays nothing. Several
 * specifiers (a package and its subpaths) share one file, so there is one
 * instance on the page. The first is `lit-html`: a framework-neutral block
 * (`mount`) may draw with Lit's templates.
 *
 * A specifier a bundler inlines is simply not external, and so never reaches
 * this list.
 *
 * `zod` is NOT on it (3.0). A block's props are declared in its manifest
 * (`definition.props`), the runtime reads them without a validation library,
 * and nothing on a visitor's page carries zod. A block that imports it fails
 * to compile (`ZOD_IMPORT`).
 */
export type HostImportKind = 'global' | 'module'

/**
 * WHICH hosts seed a `global` entry. There are two of them and they are not
 * obliged to agree — recording that here keeps a derived gate from calling a
 * deliberate decision a gap.
 *
 * `every-host`  — both the app host and the standalone export's IIFE
 *                 (`@pwfabric/runner`'s `embed/embed-global.ts`) must seed it.
 * `app-host`    — the app host seeds it; the standalone export deliberately
 *                 does NOT. No entry is in this class today. The sdk global
 *                 was, until 1.0.0-rc.2: a block written the documented way
 *                 calls `defineBlock()` when its bundle loads, so a shipped
 *                 app whose page did not seed the sdk rendered none of them.
 *                 The renderer bundle carries the authoring kit anyway, so it
 *                 now seeds it like the rest.
 * `unseeded`    — nothing seeds it yet. The specifier resolves (the shim is
 *                 served) but its named exports come back `undefined`. That is
 *                 strictly better than an unresolved bare specifier, which
 *                 fails the whole module at link time — but it is a gap, and
 *                 naming it here keeps it visible. No entry is in this class
 *                 today: react-dom and `@pwfabric/core` were, though the
 *                 renderer bundle seeds both.
 */
export type HostSeeding = 'every-host' | 'app-host' | 'unseeded'

/** One specifier a block may import, and how the host satisfies it. */
export interface HostImport {
  /** The bare specifier as it appears in block source and in the bundle. */
  readonly specifier: string
  readonly kind: HostImportKind
  /**
   * The `globalThis` key the shim reads. Present for `kind: 'global'` only.
   * The host seeds it from its own bundled import of the same package.
   */
  readonly global?: string
  /** Which hosts seed {@link HostImport.global}. Present for `kind: 'global'` only. */
  readonly seeding?: HostSeeding
  /**
   * The npm package (with the subpath the specifier names) the shared module
   * is built from. Present for `kind: 'module'` only; the host pins its version.
   */
  readonly package?: string
  /**
   * Shim file this specifier resolves to, relative to the host's shim directory.
   * SEVERAL SPECIFIERS MAY SHARE ONE FILE — `@pwfabric/runtime` and its
   * subpaths all resolve to the runtime shim, because what a block imports is
   * a runtime contract, not a package name.
   */
  readonly shim: string
  /** Why this specifier is on the list. Read by humans, not by code. */
  readonly reason: string
}

/**
 * THE LIST. Order is not significant; every consumer derives from the whole set.
 *
 * Adding an entry is the ONLY supported way to let blocks import something new.
 * The derivation helpers below mean a new entry reaches the bundler's allowlist,
 * every host's import map and every shim file together.
 */
export const BLOCK_HOST_IMPORTS: readonly HostImport[] = [
  {
    specifier: 'react',
    kind: 'global',
    global: '__pwfabric_react',
    seeding: 'every-host',
    shim: 'react.mjs',
    reason:
      'One dispatcher. A second React instance makes every hook in a block throw "Cannot read properties of null (reading \'useState\')".',
  },
  {
    specifier: 'react/jsx-runtime',
    kind: 'global',
    global: '__pwfabric_jsx_runtime',
    seeding: 'every-host',
    shim: 'react-jsx-runtime.mjs',
    reason:
      'The automatic JSX transform emits imports from here; it must be the same React. NOTE the global is `__pwfabric_jsx_runtime`, not `…_react_jsx_runtime`; the shim and the seeders read this name.',
  },
  {
    specifier: 'react-dom',
    kind: 'global',
    global: '__pwfabric_react_dom',
    seeding: 'every-host',
    shim: 'react-dom.mjs',
    reason:
      'Blocks that portal or measure reach for react-dom; same-instance rule as React. The renderer bundle (embed.js in `@pwfabric/runner`) seeds it from its own react-dom, so the page needs no second script for it.',
  },
  {
    specifier: '@pwfabric/runtime',
    kind: 'global',
    global: '__pwfabric_runtime',
    seeding: 'every-host',
    shim: 'runtime.mjs',
    reason:
      'Surface event bus, surface id and connections contexts. A block reading a second context emits into nothing.',
  },
  {
    specifier: '@pwfabric/runtime/data',
    kind: 'global',
    global: '__pwfabric_runtime',
    seeding: 'every-host',
    shim: 'runtime.mjs',
    reason:
      'A runtime subpath the package root re-exports WHOLESALE, so the root shim serves it exactly — the foundation pack persistence capability imports `createDataService` from here. An import map resolves exact specifiers only: without this entry the import would compile with a HOST_SUBPATH_IMPORT warning and then fail to resolve in the browser. Only subpaths whose every export the root also exports may join; the runtime package has a test that says so.',
  },
  {
    specifier: '@pwfabric/runtime/capability',
    kind: 'global',
    global: '__pwfabric_runtime',
    seeding: 'every-host',
    shim: 'runtime.mjs',
    reason:
      'A runtime subpath the package root re-exports WHOLESALE, so the root shim serves it exactly — capability atoms import their definition helpers from here. An import map resolves exact specifiers only: without this entry the import would compile with a HOST_SUBPATH_IMPORT warning and then fail to resolve in the browser. Only subpaths whose every export the root also exports may join; the runtime package has a test that says so.',
  },
  {
    specifier: '@pwfabric/runtime/adapters',
    kind: 'global',
    global: '__pwfabric_runtime',
    seeding: 'every-host',
    shim: 'runtime.mjs',
    reason:
      'A runtime subpath the package root re-exports WHOLESALE, so the root shim serves it exactly — image adapters; a block that renders a responsive image reaches for them here. An import map resolves exact specifiers only: without this entry the import would compile with a HOST_SUBPATH_IMPORT warning and then fail to resolve in the browser. Only subpaths whose every export the root also exports may join; the runtime package has a test that says so.',
  },
  {
    specifier: '@pwfabric/contracts',
    kind: 'global',
    global: '__pwfabric_contracts',
    seeding: 'every-host',
    shim: 'contracts.mjs',
    reason: 'Contract VALUES (enums, constants) must be the host’s, not a second copy.',
  },
  {
    specifier: '@pwfabric/core',
    kind: 'global',
    global: '__pwfabric_core',
    seeding: 'every-host',
    shim: 'core.mjs',
    reason:
      'Block layout helpers and breakpoint constants blocks resolve at render time. The renderer bundle (embed.js in `@pwfabric/runner`) seeds it from its own copy of the package.',
  },
  // ── Lit's templates, for framework-neutral blocks (`mount`) ────────────
  // One shared module (`lit-html.mjs`) answers lit-html and the directives a
  // block may use, so a page holds one Lit. `unsafe-html` is left out on
  // purpose: a block's words come from the app, never as markup.
  ...([
    ['lit-html', 'The template engine: html, svg, render, nothing, noChange.'],
    ['lit-html/directives/class-map.js', 'classMap: classes from an object.'],
    ['lit-html/directives/style-map.js', 'styleMap: inline styles from an object.'],
    ['lit-html/directives/repeat.js', 'repeat: keyed lists.'],
    ['lit-html/directives/if-defined.js', 'ifDefined: leave an attribute out when the value is undefined.'],
    ['lit-html/directives/live.js', 'live: check a form value against the live DOM.'],
    ['lit-html/directives/ref.js', 'ref and createRef: reach a drawn element.'],
  ] as const).map(([specifier, reason]): HostImport => ({
    specifier,
    kind: 'module',
    package: specifier,
    shim: 'lit-html.mjs',
    reason: `${reason} A shared module the host serves only when a block imports it.`,
  })),
] as const

// ============================================================
// DERIVATIONS — every consumer reads the list through one of these
// ============================================================

/**
 * The specifiers esbuild must leave bare when bundling an atom.
 *
 * A bundling service's externals list is exactly this: the bundler leaves each
 * specifier bare, and the host's import map resolves it to the shared instance.
 */
export function blockBundleExternals(): readonly string[] {
  return BLOCK_HOST_IMPORTS.map((i) => i.specifier)
}

/**
 * The host's `<script type="importmap">` payload.
 *
 * @param shimBase - URL prefix the shim files are served from, no trailing
 *   slash (for example `/_pwfabric/shims`).
 */
export function blockImportMap(shimBase: string): { readonly imports: Record<string, string> } {
  const imports: Record<string, string> = {}
  for (const entry of BLOCK_HOST_IMPORTS) {
    imports[entry.specifier] = `${shimBase}/${entry.shim}`
  }
  return { imports }
}

/** Every distinct shim file the import map can point at. */
export function blockShimFiles(): readonly string[] {
  return [...new Set(BLOCK_HOST_IMPORTS.map((i) => i.shim))].sort()
}

/** The shim files that re-export a seeded global (`kind: 'global'`). */
export function blockGlobalShimFiles(): readonly string[] {
  return [...new Set(BLOCK_HOST_IMPORTS.filter((i) => i.kind === 'global').map((i) => i.shim))].sort()
}

/** The shared module files a host builds (`kind: 'module'`), each with the packages it answers. */
export function blockModuleShims(): readonly { readonly shim: string; readonly packages: readonly string[] }[] {
  const byShim = new Map<string, string[]>()
  for (const i of BLOCK_HOST_IMPORTS) {
    if (i.kind !== 'module' || !i.package) continue
    byShim.set(i.shim, [...(byShim.get(i.shim) ?? []), i.package])
  }
  return [...byShim].sort(([a], [b]) => (a < b ? -1 : 1)).map(([shim, packages]) => ({ shim, packages }))
}

/**
 * The `globalThis` keys a host must seed before any block bundle is imported.
 *
 * A host that renders published blocks assigns each of these from its own
 * bundled import. Missing one does not throw where it is missing — it throws
 * inside a block, later, as an undefined named import.
 */
export function blockHostGlobals(host: 'app-host' | 'standalone' = 'app-host'): readonly string[] {
  // The standalone export is NOT the app host with fewer features — it seeds a
  // deliberately smaller set, and asking it for the app host's list would make a
  // gate demand the sdk global it deliberately leaves out. `unseeded`
  // entries belong to neither list: nothing seeds them today, and pretending
  // otherwise would turn a recorded gap into a failing gate nobody can satisfy.
  const wanted: readonly HostSeeding[] =
    host === 'standalone' ? ['every-host'] : ['every-host', 'app-host']
  return [
    ...new Set(
      BLOCK_HOST_IMPORTS.flatMap((i) =>
        i.global && i.seeding && wanted.includes(i.seeding) ? [i.global] : []
      )
    ),
  ].sort()
}

/** Entries whose global nothing seeds yet — a gap this list refuses to hide. */
export function unseededHostGlobals(): readonly HostImport[] {
  return BLOCK_HOST_IMPORTS.filter((i) => i.seeding === 'unseeded')
}

/**
 * Which specifiers resolve to a given shim file — the reverse of `shim`.
 * A shim generator needs this: one file serves every specifier aliased to it,
 * so it must export the union of what those specifiers' consumers import.
 */
export function specifiersForShim(shim: string): readonly string[] {
  return BLOCK_HOST_IMPORTS.filter((i) => i.shim === shim).map((i) => i.specifier)
}

/**
 * Names a shim must not bind even though they parse as identifiers.
 *
 * Reserved words fail the parse outright. `undefined`, `NaN` and `Infinity`
 * are global value properties: `export const { undefined } = m` parses, but
 * it shadows a restricted name (lint refuses it, and some toolchains refuse to
 * parse it), and no block imports them by name. zod exports `undefined` (its
 * `z.undefined()` schema), so a shim built from zod's keys would carry it.
 */
const NON_BINDABLE_NAMES = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends false finally for ' +
    'function if import in instanceof new null return super switch this throw true try typeof var void while with ' +
    'yield let static implements interface package private protected public await arguments eval ' +
    'undefined NaN Infinity'
  ).split(' ')
)

/** Whether `name` can be an `export const { name }` binding in a shim module. */
export function isExportableName(name: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(name) && !NON_BINDABLE_NAMES.has(name)
}

/**
 * Source of one shim module: it re-exports the instance a host seeded on
 * `globalThis[global]`, as a default export and as one named export per entry
 * of `names` that can be a binding (see {@link isExportableName}), deduplicated
 * and sorted. `shim` is a file from {@link blockShimFiles}; the header comment
 * lists the specifiers that resolve to it.
 *
 * Every host serving block bundles writes these files; the names are the
 * host's to supply (an ESM import of a name the shim does not export fails the
 * whole block at link time, so they should be read off the very object the host
 * seeds).
 *
 * A shim whose global every host must seed (`seeding: 'every-host'`) throws a
 * readable error when the global is missing, naming the global and the
 * specifiers: the alternative is a destructuring `TypeError` inside a blob
 * module, which says nothing about the host that forgot to seed it. A shim for
 * an `unseeded` global keeps degrading to `undefined` exports instead.
 */
export function shimSource(shim: string, global: string, names: readonly string[]): string {
  const exported = [...new Set(names)].filter(isExportableName).sort()
  const specifiers = specifiersForShim(shim)
  const required = BLOCK_HOST_IMPORTS.some((i) => i.shim === shim && i.seeding === 'every-host')
  const served = specifiers.map((s) => `'${s}'`).join(', ')
  const lines = [
    `// Generated by pwf. Serves ${served} to compiled blocks:`,
    `// re-exports the instance the page seeded on globalThis.${global}.`,
  ]
  if (required) {
    const message = `[pwfabric] globalThis.${global} is not seeded, so ${specifiers.join(', ') || shim} cannot be imported by a block. The host page must seed it before loading block bundles (@pwfabric/runner's embed.js does).`
    lines.push(
      `const m = globalThis.${global}`,
      `if (m == null) throw new Error(${JSON.stringify(message)})`
    )
  } else {
    lines.push(`const m = globalThis.${global} ?? {}`)
  }
  lines.push('export default m')
  if (exported.length > 0) {
    lines.push(`export const {\n${exported.map((n) => `  ${n},`).join('\n')}\n} = m`)
  }
  return `${lines.join('\n')}\n`
}
