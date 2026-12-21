# Moving to PWFabric 5.0

> Lists: the `repeater` block is gone (widgets 4.x kept it for a while). Put `repeat` on any block, with `repeatEmpty` for the empty state and `repeatLoading` for the skeleton. Foundation's `table` no longer sorts or filters by itself: give it `sortStateKey` / `filterStateKey` and bind `data` to `{{sortBy(...)}}` / `{{search(...)}}`.

5.0 removes what 4.x kept for older folders and adds explicit trust. Rebuild from a separate copy of the source and keep a working 4.x delivery until the 5.0 build checks out. A published static app already carries its own runner and renderer: rebuild it, do not swap files in it (the asset hashes would no longer match).

1. **Layout.** Every atom family sits under `atoms/`, shared code under `atoms/lib/`; page receipts under `app/surfaces/`. Atom families at the root are an error (`LAYOUT_ROOTLESS`, `LAYOUT_MIXED`). A root `package.json` is tooling, never identity.
2. **Identity.** `pwpack.json` declares `"formatVersion": "1.3"` (or a later `1.x`) and `"runtime": "5"` (`"5.0"` when you need the minor). `engines.pwfabric` alone no longer lets a folder build. Bump the version of every pack you change, then `pwf add` it again so its pin carries the new hash.
3. **Pins.** A pinned pack builds only when its cached content matches its pin (`PACK_PIN_MISMATCH`), and a pin without a `hash` is not valid (`IDENTITY_INVALID`). Never edit `.pwf/packs/`; run `pwf add <pack>@<version>` instead.
4. **Trust.** Without an operator policy, every pack that matches its pin is trusted. A build operator (a hosted builder, a CI) narrows that with `PWF_TRUSTED_PACKS` (pack digests, as `pwf pack` prints them) or `PWF_TRUSTED_PACKS_FILE` (a file of them): only listed packs run natively, a pack with a `view/1` rendering for every block is drawn from that data only, and any other is `PACK_NOT_APPROVED`. The list comes from outside the app tree.
5. **Blocks.** Declare props in `manifest.json` and write `component.tsx`; a default export in source is fine, the compiler emits `Component`. `@pwfabric/authoring` and its `__pwfabric_sdk` global are gone, and a prebuilt module must export `Component`. Declare the events a block emits in `definition.events`.
6. **Events.** Name every event `<namespace>:<name>`, such as `block:click` or `form:submit`, in blocks and in behaviors. A dotted (`block.click`) or bare (`click`) name reaches no behavior; the renderer says so once per name on the console. Hosts read `event.type`; `canonicalType` is gone.
7. **Runtime API.** Create a registry per app with `createBlockRegistry()` and pass `registryMetaProvider(registry)` to `createCompositionRuleEngine`; the singletons are gone, and `canInsertBlock`, `canMoveBlock` and `validateBlockTree` take the engine. The root no longer exports the 4.x task executor. Code without React imports `@pwfabric/runtime/headless`.
8. **Capabilities.** A capability atom is now callable: give its `manifest.json` a `namespace` and its `helpers` and `actions` (`{ name, description }`), and export `helpers` and `actions` from `handler.ts`. Apps call `{{<namespace>.<helper>(…)}}` and run `{ "type": "capability", "capability": "<namespace>", "action": "<name>" }`. A 4.x capability atom (no namespace) is never shipped. Its id is `capability.<name>`, no longer `platform/<name>`.
9. **Removed host parts.** `NextImageAdapter` (implement `ImageAdapter` in your host), `useInstalledAtoms`, `resolveCapability` / `listCapabilities`, and the subpaths `@pwfabric/runtime/entity/postgres`, `/seo`, `/analytics`, `/perf`, `/platform-capabilities` and `@pwfabric/core/monitoring` are gone; `auth.json` `redirectPath` is no longer read.
10. **Hosts.** Import the renderer from `@pwfabric/runner/embed` (`@pwfabric/embed` is removed). `project.json` must carry `surfaceReceiptFiles` for every page; no path is inferred. `mountApp` and `runApp` trust a block or engine module with an integrity by default; pass `authorizeBlock` (both) or `authorizeEngine` (`mountApp`) to decide yourself.
11. **Check.** Run `pwf validate`, `pwf pack` and `pwf build`, then check bindings, permissions, theme, navigation and data writes against the environment you deploy to. A version field changed by hand is not a migration.

The runtime contract (`5.0`), the pwpack format (`1.3`), the project envelope and the Interaction protocol (`1.0`) are versioned separately. Nothing here needs a hosted service or an account.

## Hosts that run pwf from a linked engine or paint in a sandbox

- Under a `link:` install (pnpm overrides to an engine checkout), the CLI's real path is outside `node_modules`. A host that recognises engine files by `/@pwfabric/cli/` in their path should compare real paths, and a TypeScript runner such as tsx must not apply the project's `paths` to the engine's own files.
- The static first paint loads the shared modules (lit-html) a block imports. A host that paints in a process that may not start programs builds them first with `paintModules()` (it runs esbuild) and passes the result to `paintPages` as `sharedModules`.

## Foundation 4.1 (the open pack shipped with pwf)

- **Frames and patterns** left foundation: `shell-*`, `layout-*` and `weave-*` and the brand icons (facebook, github, instagram, linkedin, twitter, youtube) are in the PhiWebs patterns pack (`@pwpack/phiwebs/patterns`). An app that uses them requires that pack, or adds its own icon file under `app/icons/` (`x` stays: it is the close icon). A pinned pack's own icon set reaches the blocks for the icons the app names.
- **navbar** is a plain navigation block. Kept: `logoSrc`, `logoText`, `logoHref`, `logoHeight`, `logoCarriesName`, `links`, `drawerLinks`, `menuChildren`, `alignment`, `backgroundColor`, `contentMaxWidth`, `skipTo`, `showSearch`, `searchPlaceholder`. Removed, and what replaces each:
  - `showCTA`, `ctaLabel`, `ctaHref`: a child `{ "type": "button", "props": { "label": …, "href": …, "variant": "primary", "size": "small" } }`.
  - `narrowCta: "bar"`: nothing; a child no list names stays beside the menu button on a phone. `narrowCta: "menu"`: the child's id in the new `drawerChildren`.
  - `secondaryCtaLabel` / `secondaryCtaHref`: a `variant: "ghost"` button child, its id in `menuChildren`. `socialLinks`: link children with `icon`, `href`, `ariaLabel`, in `menuChildren`.
  - `logoTagline`, `secondaryLogoText`, `rightInfo`: no counterpart; write the words on the page.
  - The `buttonRadius` look token: gone with the built-in button. A theme that set it gets `THEME_BLOCK_TOKEN_UNKNOWN`; set the radius on the button's own tokens or style.
- **table** no longer sorts or filters rows: `sortStateKey` / `filterStateKey` receive the request, and the page binds `data` to `{{sortBy(...)}}` / `{{search(...)}}`. A money column is `type: "currency"`.
- **repeater** is gone (see the note at the top), and so is `back-to-top` (a Link with an Icon to `#top`). `money`, `copy-button`, `otp-input` and `consent-banner` are in `@pwpack/phiwebs/widgets`.
