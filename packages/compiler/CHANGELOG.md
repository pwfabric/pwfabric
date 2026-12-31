# @pwfabric/compiler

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

- The block screen finds an import statement in the source with its strings, template literals and comments masked, and reads the specifier by position: a `from` inside a string (`w['from']` in a block without semicolons) was read as `export … from ']} {w['` (a false PWF7111). Every real import, with or without semicolons, is still found.

## 5.2.0

No changes in this package; released with the rest of the engine.

## 5.1.0

No changes in this package; released with the rest of the engine.

## 5.0.1

No changes in this package; released with the rest of the engine.

## 5.0.0

- A block that exports `mount` compiles to `mount`, `html` and `sizing` with `Component` null; a React block's `mount` is null. The wrapper's bytes changed, so every block module's hash does.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

No changes in this package; released with the rest of the engine.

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

- Added: `scanSource`, `screenFromScan` and the types `SourceScan` and `ScannedImport`: the screening pass split into a scan (depends on the source text alone: safe to cache by content hash) and a judgement (the import allow-list and `allowRelativeImport`). `screenSource` is both, with the same verdicts as before.
- Changed: `maskSource` copies runs of code and comments in bulk; its output is the same text as before.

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

- No changes; released with the other packages at 3.5.0.

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- No changes; released with the other packages at 3.3.0.

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- Added: `compileAtom({ kind: 'provider', engineNames })` compiles several facets of one vendor into one module, entry `providers/<vendor>/__engines__.ts`, each facet's factory a named export under its name; `providerBundleSource` and `providerFacetEntry` are exported.

## 3.0.1

- No changes; released with the other packages at 3.0.1.

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- A block that imports `zod` fails to compile (`ZOD_IMPORT`) (#53).

### Other changes

- Added: `toCommonJs`, used by the build's static first paint (#52).
- Changed: the block wrapper recognises a definition without `schema` (#53).

## 2.2.0

- No changes; released with the other packages at 2.2.0.

## 2.1.0

- No changes; released with the other packages at 2.1.0.

## 2.0.0

- Security: `esbuild` 0.25.12 → 0.28.2 (advisories against its development server; the compiler uses only the build API).

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- No changes; released with the other packages at 1.1.0.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Fixed: a block module that exports only a `defineBlock()` definition resolves its component from `definition.component`; before, the loader found no component and the block did not render.

## 1.0.0-rc.1

- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.
