# PWFabric 5.0 source migration

5.0 is a breaking local candidate. Keep any working 4.x delivery intact. Rebuild from a separate source copy. A published static application already carries its matching runner and renderer. Replacing individual files invalidates asset hashes and is unsupported.

1. Place every reusable family under `atoms/`, including `atoms/lib/`. Resolve collisions explicitly. Application receipts belong under `app/surfaces/`. Root tooling files such as package.json never identify a pack.
2. Use `pwpack.json` with `formatVersion: "1.3"` and `runtime: "5"` (or `"5.0"`). An engines range alone cannot authorize a build. Keep package semver independent. Bump changed packs, then install them again with `pwf add` to refresh hashes. Never edit the pinned cache.
3. Declare inputs in manifest.json and implement component.tsx. Use `@pwfabric/runtime` for shared services. The old SDK global and its import-map entry are gone. Prebuilt modules must export Component. A default export in source remains supported by the compiler.
4. Use colon-delimited behavior triggers, for example `block:click` and `form:submit`. Hosts read event.type directly. Remove legacy canonicalType and dot aliases. Change form block names to those declared by the installed pack.
5. Use `createBlockRegistry()` per application. Pass `registryMetaProvider(registry)` to `createCompositionRuleEngine` and use its instance methods. Root runtime exports no longer include the task executor or its context. Headless consumers may import `@pwfabric/runtime/headless`.
6. Import the renderer from `@pwfabric/runner/embed`. Supply an explicit surfaceReceiptFiles map. A missing page entry fails when the route is requested. Legacy paths are never inferred.
7. Run `pwf validate`, `pwf pack` and `pwf build`. Check bindings, permissions, theme, navigation and data writes against the intended environment before deploying. Do not rely on a version-field change alone.

The runtime contract, pwpack layout, project envelope and interaction protocol have independent version numbers. Interaction 1.0 retains its wire format. No automatic migration, hosted service or external account is required for the local example.
