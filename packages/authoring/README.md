# @pwfabric/authoring

> **Deprecated and frozen.** Blocks declare their props in `manifest.json`; this
> package is frozen at its last 4.x release (4.3.1), is not published again and
> is removed in 5.0. A block that imports it still runs: the renderer
> (`@pwfabric/runner`'s `embed.js`) seeds `@pwfabric/authoring` from a
> compatibility module, and `pwf` no longer needs this package installed.

What you write a pwpack with: `defineBlock()`, `defineFactory()` and
`defineCapability()`, plus the block registry and prop validation. A block's
props are declared once, as data (its manifest's `definition.props`), and
typed by an interface you write; no validation library is involved. It
re-exports `@pwfabric/runtime`.

## Install

```bash
pnpm add @pwfabric/authoring @pwfabric/runtime @pwfabric/contracts react react-dom
pnpm add -D typescript @types/react
```

ESM only: import it from an ES module (`"type": "module"` or `.mjs`). Node 22+. Peer: `react` 19.
`zod` 4 is used only by `defineFactory()`'s optional `configSchema`.

```tsx
import { defineBlock } from '@pwfabric/authoring'

interface QuoteProps extends Record<string, unknown> {
  readonly quote: string
  readonly author: string
}

export const Quote = defineBlock<QuoteProps>({
  type: 'customer-quote',
  name: 'Customer quote',
  props: [
    { name: 'quote', required: true, jsonSchema: { type: 'string' }, copy: true },
    { name: 'author', required: true, jsonSchema: { type: 'string' }, copy: true },
  ],
  defaultProps: { quote: 'A great product to work with.', author: 'Jane Doe' },
  component: ({ props }) => <blockquote>{props.quote} — {props.author}</blockquote>,
})
```

## Main exports

| Export | What it is |
|--------|------------|
| `defineBlock`, `validateBlockDefinition`, `createBlockInstance`, `isCustomBlockDefinition` | Blocks — see [defineBlock()](https://pwfabric.com/authoring/define-block) |
| `defineFactory`, `composeFactoryOutputs`, `wrapInContainer` | Factories — see [defineFactory()](https://pwfabric.com/authoring/define-factory) |
| `defineCapability`, `CapabilityBuilder` | Capabilities — see [defineCapability()](https://pwfabric.com/authoring/define-capability) |
| `CustomBlockRegistry`, `createCustomBlockRegistry`, `mergeRegistries` | Block registries |
| `validateProps`, `validateBlock`, `validateBlockTree`, `formatValidationErrors` | Validation |
| `CustomBlockOptions`, `CustomBlockDefinition`, `InferBlockProps`, … | Types (`BlockPropDescriptor` and `PropShape` come from `@pwfabric/contracts`) |
| everything from `@pwfabric/runtime` | Re-exported |

## Which runtime a pack needs

A pack's `pwpack.json` carries `"runtime": "4"`, the major of the runtime contract it is written for (`pwf create --pack` writes it). Add the minor, `"runtime": "4.2"`, when the pack uses something a later minor of `@pwfabric/runtime` added (see its changelog: `{entityType}` upload paths came in 4.2, the `pw-locationchange` event too). The pack then runs on that minor and later, and on no other major. This replaces the `engines.pwfabric` version range, which is still read for a pack that has no `runtime`.

## Entry points

| Import | Contents |
|--------|----------|
| `@pwfabric/authoring` | Everything above (the only entry point) |

## Licence

Apache-2.0 — see `LICENSE`. The Apache License 2.0 covers the code of this package only. It depends on `@pwfabric/core` and `@pwfabric/runtime`, which are source-available under the Business Source License 1.1 and keep their own terms: a block you write is yours, and rendering it in production is production use of the engine. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
