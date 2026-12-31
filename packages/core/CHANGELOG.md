# @pwfabric/core

## 5.6.0

No changes in this package; released with the rest of the engine.

## 5.5.0

No changes in this package; released with the rest of the engine.

## 5.4.0

No changes in this package; released with the rest of the engine.

## 5.3.3

No changes in this package; released with the rest of the engine.

## 5.3.2

No changes in this package; released with the rest of the engine.

## 5.3.1

No changes in this package; released with the rest of the engine.

## 5.3.0

No changes in this package; released with the rest of the engine.

## 5.2.0

No changes in this package; released with the rest of the engine.

## 5.1.0

No changes in this package; released with the rest of the engine.

## 5.0.1

No changes in this package; released with the rest of the engine.

## 5.0.0

### Breaking changes

- `@pwfabric/core/monitoring` (Web Vitals observers, metric budgets) is removed: no page or host used it; an app that reports Web Vitals adds a plan script.
- Host imports have a second kind, `module`: a library served as one shared file the browser fetches only when a block imports it (`HostImport.package`, `blockModuleShims()`, `blockGlobalShimFiles()`). The first is `lit-html` with `class-map`, `style-map`, `repeat`, `if-defined`, `live` and `ref` (no `unsafe-html`).
- `BLOCK_HOST_IMPORTS` no longer lists `@pwfabric/authoring`: no page seeds `__pwfabric_sdk`. A block declares its props in `manifest.json`.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

- `host-imports.ts`: two messages name the new home of the renderer. The `reason` of the `@pwfabric/authoring` import says the package is frozen and that the renderer bundle seeds it from a compatibility module; the error a shim throws for an unseeded global (`shimSource`) says `@pwfabric/runner`'s `embed.js` seeds it, not `@pwfabric/embed`'s. No behaviour changes.

## 4.3.1

Never published; these changes ship in 4.4.0.

No changes in this package; released with the rest of the engine.

## 4.3.0

No changes in this package; released with the rest of the engine.

## 4.2.0

No changes in this package; released with the rest of the engine.

## 4.1.1

No changes in this package; released with the rest of the engine.

## 4.1.0

No changes in this package; released with the rest of the engine.

## 4.0.0

### Breaking changes

- Removed `isScopeToken`, `readScopeList` and `ScopeListReading` (the delegated-scope list reader, `@pwfabric/core`). Migration: a pack or host that read scope lists with it keeps its own few lines (split on spaces or commas, or parse a JSON array of strings; drop anything that is not a non-empty string without whitespace, quotes or brackets);

### Changes

- Nothing else changed; released with the other packages at 4.0.0 (`isIdentityField` is re-exported from contracts).

## 3.15.0

- Licence: from this version the Additional Use Grant covers production use only by an individual acting for themselves, for non-commercial purposes; every other production use needs a commercial licence. The grant defines its terms; see `LICENSE` and the repository's `LICENCE.md`. Versions up to 3.14.3 keep the grant they were published with. The `LICENSE` carries the full official Business Source License 1.1 text, and names the registered company as the Licensor.

## 3.14.3

- No changes; released with the other packages at 3.14.3.

## 3.14.2

- No changes; released with the other packages at 3.14.2.

## 3.14.1

- No changes; released with the other packages at 3.14.1.

## 3.14.0

- No changes; released with the other packages at 3.14.0.

## 3.13.0

- No changes; released with the other packages at 3.13.0.

## 3.12.0

- Changed: version aligned with the 3.12.0 release; dev dependencies updated.

## 3.11.0

- No changes; released with the other packages at 3.11.0.

## 3.10.0

- No changes; released with the other packages at 3.10.0.

## 3.9.0

- No changes; released with the other packages at 3.9.0.

## 3.8.0

- No changes; released with the other packages at 3.8.0.

## 3.7.0

- No changes; released with the other packages at 3.7.0.

## 3.6.1

- No changes; released with the other packages at 3.6.1.

## 3.6.0

- No changes; released with the other packages at 3.6.0.

## 3.5.1

- No changes; released with the other packages at 3.5.1.

## 3.5.0

- Changed: `react-dom` and `@pwfabric/core` are declared seeded by every host; their shims throw a readable error when a page did not seed them.

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- No changes; released with the other packages at 3.3.0.

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- No changes; released with the other packages at 3.1.0.

## 3.0.1

- No changes; released with the other packages at 3.0.1.

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- `BlockDefinition.schema` is gone; a block definition carries `props: BlockPropDescriptor[]` (#53).
- The root is zod-free: zod schemas (`blockLayoutSchema` …) moved to `@pwfabric/core/schemas` (#53).
- The root no longer exports the host-import table (`BLOCK_HOST_IMPORTS`, `blockImportMap`, `shimSource` …) → `@pwfabric/core/host-imports`; `defineConfigSchema` and its builders → `/config-schema`; `observe*`, `DEFAULT_BUDGET`, `createMetricsState`, `getRating` → `/monitoring`. `zod` is no longer a block host import (#53, #55).

## 2.2.0

- No changes; released with the other packages at 2.2.0.

## 2.1.0

- No changes; released with the other packages at 2.1.0.

## 2.0.0

- Changed (breaking): `zod` is a peer dependency at `^4.6.6` (was `^3.23.0`). zod 3 has no fix for GHSA “Zod can exhaust memory while validating oversized constrained collections”. A project on zod 3 stays on 1.x.

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- No changes; released with the other packages at 1.1.0.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Added: `shimSource(shim, global, names)` and `isExportableName(name)` — the shim module source every host serving block bundles writes, so a host no longer copies it out of the CLI.
- Fixed: a shim never binds `undefined`, `NaN` or `Infinity` (zod exports `undefined`; `export const { undefined }` broke lint and some parsers).
- Fixed: `@pwfabric/authoring` (`__pwfabric_sdk`) is seeded by every host (`seeding: 'every-host'`, was `app-host`). A shim whose global every host must seed throws a readable error naming the global when it is missing, instead of a destructuring `TypeError`.

## 1.0.0-rc.1

- Removed: the `'inline'` member of `HostImportKind` (deprecated; it never had a member — every host import is `'global'`).
- `BlockDefinition.allowedChildren` is supported, no longer marked deprecated: which child block types a block accepts (`allowedChildTraits` is the trait-based alternative).
- `zod` is a peer dependency (`^3.23.0`).
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.

## 1.0.0-rc.0

First release under the @pwfabric scope.
