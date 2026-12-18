# packs

The packs that live with the engine, tested against this workspace's engine
sources (the `@pwfabric/*` dev dependencies are `workspace:*` links, so a test
here runs the runtime, contracts and CLI of this checkout, not npm's).

| Folder | What |
|---|---|
| `foundation/` | `@pwpack/foundation`: the smallest general-purpose block library every app stands on (layout, text, media, controls, forms, navigation, data, feedback, overlays), the app frames and layouts, the base theme, the icons, four capabilities and the REST connector. Its tests are in `foundation/test/`. |
| `test-support/` | What the tests share: the stand-in app's words, a block's props as the runtime applies them, the wrong-type sweep, theme resolution. |

```
pnpm -r build                                   # the engine first: the tests import its dist
pnpm --filter @pwfabric/packs-dev test          # foundation's behaviour tests (Vitest, jsdom)
pnpm --filter @pwfabric/packs-dev typecheck     # foundation's source against this engine's types
node packages/cli/dist/bin.js validate packs/foundation
node packages/cli/dist/bin.js pack packs/foundation --out <file>
```

`packs/package.json` is tooling, never a pack's identity: a pack is its
`pwpack.json`, and it is released as a `.pwpack`, not as an npm package.
