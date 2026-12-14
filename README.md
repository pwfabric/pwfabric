# PWFabric

PWFabric is the engine that renders an app: a small set of packages that turn a
declarative surface — blocks, bindings, capabilities, appearance — into a live
page, in a browser or on a server. It needs no hosted service: everything an
app needs at runtime is either in its bundle or behind a protocol you can
implement yourself.

An app built on PWFabric is a portable thing. Its source travels as a `pwpack`,
its runnable form as a `pwapp`, and either can be served from any static host.
That portability is the reason the whole source is public: a promise that your
app is yours cannot rest on an engine you are not allowed to read. Public source
is not the same as open source for every package; see [Licence](#licence).

## Packages

| Package | What it is | Licence |
|---|---|---|
| `@pwfabric/contracts` | The types and schemas everything agrees on | Apache-2.0 |
| `@pwfabric/core` | Primitives the other packages build on | BSL 1.1 |
| `@pwfabric/runtime` | The renderer: blocks, bindings, capabilities, appearance | BSL 1.1 |
| `@pwfabric/runner` | Runs a `pwapp` — routing, navigation, sign-in — and the renderer it draws with: `@pwfabric/runner/embed` (embed a surface in a page you already have), `embed.js` and `static.js` | BSL 1.1 |
| `@pwfabric/compiler` | Compiles a block or capability source into the module the runtime loads | BSL 1.1 |
| `@pwfabric/pack` | Reads, validates, hashes and writes `pwpack` folders and archives | Apache-2.0 |
| `@pwfabric/cli` | `pwf` — create, validate, pack, build and run apps from the command line | Apache-2.0 |

Two more packages remain for a while, and both go in 5.0:

| Package | Status |
|---|---|
| `@pwfabric/embed` | Deprecated shim. Since 4.4.0 its code is `@pwfabric/runner/embed`; the shim re-exports it, and its `embed.js` and `static.js` are copies of the runner's. Released with the core. |
| `@pwfabric/authoring` | Frozen; last published 4.3.0. A block declares its props in `manifest.json`; the renderer still resolves `import { defineBlock } from '@pwfabric/authoring'` for blocks written that way. The source stays in `packages/authoring` and no release publishes it. |

The core (contracts, core, runtime, runner, compiler, pack and the embed shim)
is released as one version; the CLI has its own line.

## Licence

PWFabric is licensed in two parts.

**The interface and the tools are open source (Apache-2.0)**: `contracts`,
`pack` and `cli` (and the frozen `authoring`). Anything that has to agree with PWFabric should
be free to do so without asking.

**The engine is source-available (Business Source License 1.1), not open
source**: `core`, `runtime`, `runner`, `compiler` (and the `embed` shim).

- **Non-production use is open to everyone**, businesses included: read it,
  change it, redistribute it, build apps with it, evaluate it and test with it.
- **The community grant** covers production use by an individual acting for
  themselves, for non-commercial purposes: personal projects, learning, hobby
  use, a personal site or portfolio that sells nothing.
- **A commercial licence** is needed for every other production use: running an
  app for a business or any other organisation (a sole proprietorship, an
  association, a school or a public body included), for a client or an
  employer, or for a commercial purpose such as selling, taking paid orders or
  earning advertising revenue. Offering PWFabric itself as a hosted service is
  not permitted under the grant.

The person who operates an app makes production use of the engine; a visitor of
the app, and a provider who only hosts its files, do not.

A built `pwapp` carries the engine (`pwf build` copies the runner into it), and
`cli` depends on engine packages, so putting an app into
production is production use of the Business Source License packages even
though the command line that built it is Apache-2.0. `pwf build` writes the
licence notice into the app: a header comment on the engine files and a
`LICENSES/` folder. What you write — pages, content, data, your own blocks —
is yours.

These terms apply to release 3.15.0 and every later release; a version already published keeps the
licence it was published with. Four years after each release, that version
becomes Apache-2.0. The packages carry no licence key and run no licence check;
that describes the software and is not a waiver of the terms. See
[LICENCE.md](./LICENCE.md) for the explanation, each package's `LICENSE` for
the exact terms, and
[licensing@phimajor.com](mailto:licensing@phimajor.com) for a commercial licence.

## Getting started

The shortest way to an app is the command line. It needs Node 22 and, once,
[Installing](#installing): the packages are on the public npm registry (stable
releases) and, for internal prereleases, on GitHub Packages.

```bash
npm install -g @pwfabric/cli
pwf login        # sign in to PhiWebs (subscription or commercial licence)
pwf create my-app --foundation @pwpack/foundation
cd my-app
pwf dev          # serves the app and reloads on every change
pwf build        # writes the static app to .pwf/out/
```

An app's blocks and themes come from packs, and every app stands on a
foundation pack: a pack that carries the basic blocks, shells and themes.
`--foundation` takes its `.pwpack` file or its folder, or the PhiWebs pack id
`@pwpack/foundation`. The Licensor's own packs (`foundation`, and `widgets`
for the occasional blocks) are not part of this repository and are not open
source: they are proprietary and available only to PhiWebs subscribers and
commercial licensees, from the Licensor's service, with a signed-in account
(`pwf login`). Signed in to a [PhiWebs](https://phiwebs.com) workspace that
has a subscription or a commercial licence,
`pwf create my-app --foundation @pwpack/foundation` and
`pwf add @pwpack/widgets` download them from it. They are not available
anonymously or under the community grant (see
[LICENCE.md](./LICENCE.md#packs)). The engine itself stays usable under the
community grant: a foundation pack you wrote yourself works the same way.

Without `--foundation`, `pwf create` looks for the foundation pack itself:
signed in, it downloads `@pwpack/foundation` from your PhiWebs workspace;
otherwise, or when that fails, it takes the highest version found in the packs
folder of pwf's config folder, where a subscriber or licensee who received the
pack as a `.pwpack` file puts it:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\pwfabric\packs` |
| macOS, Linux | `$XDG_CONFIG_HOME/pwfabric/packs`, or `~/.config/pwfabric/packs` |

Blocks written before 4.4 take one function. `@pwfabric/authoring` is frozen (last published 4.3.0) and removed in 5.0; a block now declares its props in its `manifest.json`, and `pwf` and the renderer still run blocks written this way. Their props are declared once, as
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
[Upgrading to 3.0](https://pwfabric.com/upgrading-to-3). Coming from 4.2 or earlier? A value a query supplies in place of a declared connector's connection config is now encoded by the engine (one segment each): pass raw values, do not pre-encode (see the runtime changelog, 4.4.0). The packages are ES
modules only: a project that imports them sets `"type": "module"`. A block
needs no validation library, and a block that imports `zod` is refused.

### Installing

`npm install -g @pwfabric/cli`, `npx @pwfabric/cli` and
`pnpm add @pwfabric/runner` need no token. `latest` is a release that has
been installed and built from the public registry; `next` is a version still
being checked. The CLI and the other packages have separate versions (the CLI
accepts any core of the same major from the one it was tested with).
Stable releases are on npmjs only. The internal prereleases (`X.Y.Z-next.N`)
are on [GitHub Packages](https://github.com/orgs/pwfabric/packages) only and
need a token (`@pwfabric:registry=https://npm.pkg.github.com`); 3.15.0 and
4.0.0, and the releases up to 4.3.0, stay there too.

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
