# PWFabric

PWFabric is the engine that renders an app: a small set of packages that turn a
declarative surface — blocks, bindings, capabilities, appearance — into a live
page, in a browser or on a server. It needs no hosted service: everything an
app needs at runtime is either in its bundle or behind a protocol you can
implement yourself.

An app built on PWFabric is a portable thing. Its source travels as a `pwpack`,
its runnable form as a `pwapp`, and either can be served from any static host.
That portability is the reason this repository is open: a promise that your app
is yours cannot rest on an engine you are not allowed to read.

## Packages

| Package | What it is | Licence |
|---|---|---|
| `@pwfabric/contracts` | The types and schemas everything agrees on | Apache-2.0 |
| `@pwfabric/authoring` | `defineBlock`, `defineFactory` — write your own blocks | Apache-2.0 |
| `@pwfabric/core` | Primitives the other packages build on | BSL 1.1 |
| `@pwfabric/runtime` | The renderer: blocks, bindings, capabilities, appearance | BSL 1.1 |
| `@pwfabric/runner` | Runs a `pwapp` — routing, navigation, sign-in | BSL 1.1 |
| `@pwfabric/embed` | Embeds a surface in a page you already have | BSL 1.1 |
| `@pwfabric/compiler` | Compiles a block or capability source into the module the runtime loads | BSL 1.1 |
| `@pwfabric/pack` | Reads, validates, hashes and writes `pwpack` folders and archives | Apache-2.0 |
| `@pwfabric/cli` | `pwf` — create, validate, pack, build and run apps from the command line | Apache-2.0 |

The interface is Apache-2.0 on purpose: anything that has to agree with
PWFabric should be free to do so without asking. The engine itself is under the
Business Source License: you may read it, change it and try it out, and an
individual may use it in production for their own non-commercial purposes —
personal projects, learning, hobby use. Any use by or for a business or other
organisation, or for a commercial purpose (building apps for clients, hosting
for others), needs a commercial licence. Offering PWFabric itself as a hosted
service is not permitted under the grant. These terms apply to releases after
3.14.3; four years after each release, that version becomes Apache-2.0. See
[LICENCE.md](./LICENCE.md) for the exact terms and
[licensing@phimajor.com](mailto:licensing@phimajor.com) for a commercial licence.

## Getting started

The shortest way to an app is the command line. It needs Node 22.

```bash
npm install -g @pwfabric/cli
pwf login        # sign in to PhiWebs (subscription or commercial licence)
pwf create my-app --foundation @pwpack/foundation
cd my-app
pwf dev          # serves the app and reloads on every change
pwf build        # writes the static app to .pwf/out/
```

An app's blocks and themes come from packs: the foundation and, for the
occasional blocks, the widgets pack. Both are [PhiWebs](https://phiwebs.com)
packs, `@pwpack/foundation` and `@pwpack/widgets`, for PhiWebs subscribers and
commercial licensees: signed in with `pwf login` to a workspace that has them,
`pwf create --foundation @pwpack/foundation` and `pwf add @pwpack/widgets`
download them from it. `--foundation` also takes the path of a foundation
`.pwpack` or folder you are licensed to use. The
[examples](https://github.com/pwfabric/examples) are two complete apps to
start from: `cafe-menu` and `lighting-hub-waitlist`.

Writing your own block takes one function. Its props are declared once, as
data (the same list its `manifest.json` carries in `definition.props`); the
runtime fills in defaults and checks shapes before the block renders:

```tsx
import { defineBlock } from '@pwfabric/authoring'

interface PriceTagProps extends Record<string, unknown> {
  readonly amount: number
  readonly currency: string
}

export const priceTag = defineBlock<PriceTagProps>({
  type: 'price-tag',
  name: 'Price tag',
  props: [
    { name: 'amount', default: 0, jsonSchema: { type: 'number' } },
    { name: 'currency', default: 'EUR', jsonSchema: { type: 'string', minLength: 3, maxLength: 3 } },
  ],
  component: ({ props }) => <b>{props.amount} {props.currency}</b>,
})
```

These packages are at **3.9.0**, published on npm
(`npm install @pwfabric/authoring`). Coming from 2.x? See
[Upgrading to 3.0](https://pwfabric.com/upgrading-to-3). They are ES
modules only: a project that imports them sets `"type": "module"`. A block
needs no validation library, and a block that imports `zod` is refused.

Full documentation is at [pwfabric.com](https://pwfabric.com).

## Development

```bash
pnpm install
pnpm build      # builds every package
pnpm test       # 4,500+ tests
pnpm typecheck
```

## Related repositories

| Repository | What it holds |
|---|---|
| [pwfabric/pwfabric](https://github.com/pwfabric/pwfabric) | This one: the engine packages |
| [pwfabric/spec](https://github.com/pwfabric/spec) | The file formats and protocols, their JSON Schemas and conformance fixtures |
| [pwfabric/examples](https://github.com/pwfabric/examples) | Two small apps to build and run with `pwf`: `cafe-menu` and `lighting-hub-waitlist` |

Clone the spec into `spec/` to run `pnpm spec:conformance`, the CLI smoke
(`pnpm smoke:cli`) and the CLI's schema assertions; without it those are
skipped or have nothing to read.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) first — it explains what changes are
welcome, what the contract packages guarantee, and why a breaking change to
`@pwfabric/contracts` is a different kind of conversation.

Security issues go to [security@phimajor.com](mailto:security@phimajor.com),
never to a public issue. See [SECURITY.md](./SECURITY.md).

## CI

CI (`.github/workflows/ci.yml`) needs no repository secrets, so a pull request
from a fork runs the same checks as any other: install, build, typecheck,
tests with each package's coverage threshold, the spec conformance fixtures
and the CLI smoke. Every `@pwfabric` dependency inside this repository is a
workspace link, so `pnpm install --frozen-lockfile` never needs a registry
token.
