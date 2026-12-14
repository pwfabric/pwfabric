# @pwfabric/embed

## 4.5.0

Prerelease 4.5.0-next.1 (GitHub Packages).

No changes in this package; released with the rest of the engine.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

The package ships `THIRD-PARTY-NOTICES.txt` (a copy of the runner's) with the copies of the bundles.

### Deprecated

- **`@pwfabric/embed` is a deprecated shim of `@pwfabric/runner`** (ADR-231). Its code is `@pwfabric/runner/embed`. Move to the runner:
  - `import … from '@pwfabric/embed'` becomes `import … from '@pwfabric/runner/embed'`;
  - `@pwfabric/embed/embed.js` becomes `@pwfabric/runner/embed.js`, and `@pwfabric/embed/static.js` becomes `@pwfabric/runner/static.js`.
- Until 5.0 the old specifiers keep working: the package root re-exports `@pwfabric/runner/embed`, and `embed.js` and `static.js` are byte-for-byte copies of the runner's files (they are classic scripts that export nothing, so a re-export cannot serve them). The package keeps the core version line and is removed in 5.0.

## 4.3.1

Never published; these changes ship in 4.4.0.

### Security

- Thin embed no longer copies the visitor's bearer token into every REST data source. A source gets the `Authorization` header only when its endpoint is on the API's own origin and may carry a token (https, or loopback in development); a relative endpoint is written out as an absolute address against the API base, so the address checked is the address fetched. A source on any other host, or with an endpoint that is a template, gets no token.

## 4.3.0

No changes in this package; released with the rest of the engine.

## 4.2.0

No changes in this package; released with the rest of the engine.

## 4.1.1

No changes in this package; released with the rest of the engine.

## 4.1.0

No changes in this package; released with the rest of the engine.

## 4.0.0

- No changes; released with the other packages at 4.0.0.

## 3.15.0

- Licence: from this version the Additional Use Grant covers production use only by an individual acting for themselves, for non-commercial purposes; every other production use needs a commercial licence. The grant defines its terms; see `LICENSE` and the repository's `LICENCE.md`. Versions up to 3.14.3 keep the grant they were published with. The `LICENSE` carries the full official Business Source License 1.1 text, and names the registered company as the Licensor.
- Added: `THIRD-PARTY-NOTICES.txt`, the licence of the third-party packages bundled into `dist/embed.js` and `dist/static.js` (react, react-dom, scheduler). `pwf build` copies it into the app's `LICENSES/` folder.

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

- Changed: the visitor bundle carries server-applied queries, the date and list helpers, the app's own icons and focus after an in-page link (148,797 bytes gzipped; budget 150,000).

## 3.11.0

- No changes; released with the other packages at 3.11.0. The visitor bundle budget is 147,000 bytes gzipped.

## 3.10.0

- Added: `render` and `update` pass `session` to the renderer, as they pass `address`.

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

- Changed: carries the 3.5 runtime (shared layout, locales, colour scheme, consent context); see `@pwfabric/runtime`.

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- Fixed: a block passed as `components` gets the props its `dynamicBlocks` entry declares, as a loaded block does, and its module is not loaded (@pwfabric/runtime).

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- No changes; released with the other packages at 3.1.0.

## 3.0.1

- No changes; released with the other packages at 3.0.1.

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- `embed.js` no longer imports zod: no `zod` host import, shim or `__pwfabric_zod` global; the package no longer depends on zod (#53).
- A block that imports `@pwfabric/authoring` on a seeded page gets the runtime plus the four `@pwfabric/authoring/block` functions (`defineBlock`, `isCustomBlockDefinition`, `createBlockInstance`, `validateBlockDefinition`), no longer `defineFactory`, the registry or the props validators (#55).

### Other changes

- Added: the `messages` render option (`useAppMessage` for every block) (#49) and the `identity` render option (#50).
- Added: `@pwfabric/embed/static.js`, the build-time renderer (`renderStatic`); `onHydrated`; `autoload` skips rendered surfaces; a hydration mismatch is reported on the console (#52).
- Changed: `embed.js` carries only what a visitor's page runs: 731 KB → 446 KB raw, 217 KB → 138 KB gzip, measured on the release build (#53, #55).
- Fixed: hydration keeps prose and inline SVG painted at build. The React a block imports keeps one `{ __html }` object per markup string, so React does not rewrite it (#57).
- Changed: `buildFatHtml` no longer writes a "Surface" title or `lang="en"` (#49).

## 2.2.0

- Added (minor): render options `onTitle`, `onDescription`, `locale` and `address`, passed through to the runtime.
- Added (minor): `loadBlocks(blocks, descriptors)` (also `window.PWFabric.loadBlocks`), `surfaceBlockTypes` and `BLOCK_WAIT_MS`: the modules of every block type a page places are loaded all at once and the fat `render` waits for them (capped at 3 s), so a page is drawn in one commit instead of one wave per nesting level.
- Changed: `embed.js` seeds every global a block may import (`__pwfabric_react_dom` and `__pwfabric_core` too), so a page needs no `seed.js` before it.
- Changed (behaviour): `embed.js` ships zod's English messages only (`z.locales.en`) and a stand-in for `next/image`: 999 KB → 731 KB (258 → 217 KB gzip). A block that set another zod locale gets English messages.

## 2.1.0

- Added (minor): a `linkHref` option on the render entry points, passed through to the runtime: how the host writes an in-app link whose page was an expression (`href: "{{item.url}}"`), rewritten for its router once the value is known. The runner sets it; a host that renders receipts itself sets it the same way.

## 2.0.0

- Changed (breaking): `zod` is a peer dependency at `^4.6.6` (was `^3.23.0`). zod 3 has no fix for GHSA “Zod can exhaust memory while validating oversized constrained collections”. A project on zod 3 stays on 1.x.
- `embed.js` turns zod's JIT off (`z.config({ jitless: true })`) before anything it bundles creates a schema. zod 4 otherwise probes `new Function`, which a pwapp's CSP reports as a `script-src` violation on every page. It is the page's one zod, so the runner and compiled blocks get the same setting.

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- No changes; released with the other packages at 1.1.0.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Fixed: `embed.js` seeds `globalThis.__pwfabric_sdk` with the authoring kit it already carries. A block written the documented way (`defineBlock` from `@pwfabric/authoring`) rendered nowhere a page ran only the renderer and the runner — every published app.

## 1.0.0-rc.1

- `zod` is a peer dependency (`^3.23.0`).
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.
