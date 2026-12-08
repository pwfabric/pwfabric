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
Business Source License — you may use it, change it, and host what you build
with it, including for your own customers. What you may not do is offer PWFabric
itself as a competing hosted service. Four years after each release, that
version becomes Apache-2.0. See [LICENCE.md](./LICENCE.md) for the exact terms
and [licensing@phimajor.com](mailto:licensing@phimajor.com) for anything else.

## Getting started

The shortest way to an app is the command line. It needs Node 22 and, once,
the registry setup in [Installing](#installing): new versions of the packages
are published on GitHub Packages.

```bash
npm install -g @pwfabric/cli
pwf create my-app --foundation /path/to/foundation-1.0.0.pwpack
cd my-app
pwf dev          # serves the app and reloads on every change
pwf build        # writes the static app to .pwf/out/
```

An app's blocks and themes come from packs: the
[foundation](https://github.com/pwfabric/packs) and, for the occasional
blocks, the widgets pack. Both are released as `.pwpack` files
(`foundation-<version>.pwpack`, `widgets-<version>.pwpack`) on the
[releases of pwfabric/packs](https://github.com/pwfabric/packs/releases);
`--foundation` takes the foundation's. The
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

Coming from 2.x? See
[Upgrading to 3.0](https://pwfabric.com/upgrading-to-3). The packages are ES
modules only: a project that imports them sets `"type": "module"`. A block
needs no validation library, and a block that imports `zod` is refused.

### Installing

Every `@pwfabric` version released after 3.14.3 is published on
[GitHub Packages](https://github.com/orgs/pwfabric/packages)
(`https://npm.pkg.github.com`). Publishing to the npm public registry is
paused: the versions up to 3.14.3 stay there, newer ones do not go there.

GitHub Packages asks for a token to install any package, public ones
included. Create a personal access token (classic) with the `read:packages`
scope, then add the scope's registry and the token to your `~/.npmrc` (or the
project's `.npmrc`, with the token in an environment variable rather than in
the file):

```ini
@pwfabric:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

After that, `npm install -g @pwfabric/cli`, `npx @pwfabric/cli` and
`pnpm add @pwfabric/authoring` resolve from GitHub Packages. In GitHub Actions,
a workflow's own `GITHUB_TOKEN` can install them only if its repository has
been granted read access to the package; otherwise use a token with
`read:packages`.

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
| [pwfabric/packs](https://github.com/pwfabric/packs) | The open packs: `foundation` (core blocks, shells, six themes, capabilities) and `widgets` (the occasional blocks), released as `.pwpack` files |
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
