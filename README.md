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

Version 5 uses six core packages and a separately versioned CLI. See [the 5.0 migration guide](MIGRATION-5.md) before rebuilding older apps.

## Specification

[`spec/`](spec/README.md) specifies the file formats and wire protocols on
their own terms: a document per format, its JSON Schema, valid and invalid
examples, and byte-level conformance fixtures. It is under the Apache License
2.0 and is not published as a package. A change of behaviour that a document
there describes changes `spec/` in the same pull request.

`pnpm --filter @pwfabric/spec test` checks the examples and compares the
schemas with `@pwfabric/contracts`; `pnpm spec:conformance` runs the fixtures
through the pack library.

## Licence

PWFabric is licensed in two parts.

**The interface, the tools, the foundation blocks and the specification are
open source (Apache-2.0)**: `contracts`, `pack`, `cli`, the foundation pack
(`packs/foundation`) and `spec/`. Anything that has to agree with PWFabric should be free
to do so without asking.

**The engine is source-available (Business Source License 1.1), not open
source**: `core`, `runtime`, `runner`, `compiler`.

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
pwf create my-app
cd my-app
pwf dev          # serves the app and reloads on every change
pwf build        # writes the static app to .pwf/out/
```

An app's blocks and themes come from packs, and every app stands on a
foundation pack: the basic blocks, one theme with its dark mode, the icons and
the REST connector. `@pwpack/foundation` is open source (Apache License 2.0),
lives in this repository (`packs/foundation`) and ships inside `pwf`, so
`pwf create` needs no download and no account. `--foundation` takes another
foundation's `.pwpack` file or folder instead. More packs (widgets, themes,
patterns, connectors, solutions) are added with `pwf add`, from a `.pwpack`,
a folder or, signed in with `pwf login`, a pack id of the PhiWebs market.

A block of your own lives in the app folder. Declare it in `atoms/blocks/content/price/manifest.json`. Put its prop declarations in `definition.props`. The adjacent `component.tsx` can use a default export. The compiler emits the named `Component` binding used by the runtime loader.

```tsx
export default function Price({ props }: { props: { amount: number, currency: string } }) {
  return <b>{props.amount} {props.currency}</b>
}
```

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
| [pwfabric/site](https://github.com/pwfabric/site) | The documentation site, pwfabric.com |

## Trust and isolation

The [third-party code isolation design](./design/isolation-v1/README.md) says which part of the trust boundary has shipped and gives the status of each acceptance case. A build compiles a pinned pack only when its content matches its pin; a build operator narrows what runs natively with `PWF_TRUSTED_PACKS` or `PWF_TRUSTED_PACKS_FILE` (reviewed pack digests), and an unlisted pack is drawn from its `view/1` data only, or refused. The app's own source and the trusted packs run as trusted code. The generated boot script locks the block and engine manifests; `mountApp` and `runApp` load a module only with an integrity the renderer verifies, and a host may decide per module with `authorizeBlock`. See [isolated placements](tools/isolated-block/README.md) for the restricted Node profiles and their limits.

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
