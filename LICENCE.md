# Licensing

This repository is licensed in two parts: an open-source interface and a
source-available engine.

| Term used here | What it means |
|---|---|
| Open source | The Apache License 2.0 packages. No conditions beyond that licence. |
| Source-available | The Business Source License 1.1 packages. The source is public and may be read, changed and redistributed under that licence, but production use is limited, so they are not open source. |
| Non-production use | Evaluating, developing against and testing the engine. Open to everyone under the Business Source License, businesses included. |
| Community grant | The Additional Use Grant in each Business Source License package: production use by a natural person for their own non-commercial purposes. |
| Commercial licence | A separate licence from the Licensor for every other production use. |

This page explains the terms; where it and a package's `LICENSE` differ, the
`LICENSE` governs.

## Apache License 2.0

- `packages/contracts` — `@pwfabric/contracts`
- `packages/authoring` — `@pwfabric/authoring`
- `packages/pack` — `@pwfabric/pack`
- `packages/cli` — `@pwfabric/cli`

These are the interface: the types, schemas and authoring functions that
anything interoperating with PWFabric has to agree on. An interface that is
not free to adopt is not an interface, so these carry the Apache License 2.0
with no additional conditions. See [`LICENSE-APACHE`](./LICENSE-APACHE).

The Apache License 2.0 covers the code of these four packages only.
`@pwfabric/authoring` and `@pwfabric/cli` depend on Business Source License
packages (`core` and `runtime`; `core`, `compiler`, `embed` and `runner`), and
installing them installs those packages under their own licence.
`@pwfabric/contracts` and `@pwfabric/pack` depend on no Business Source License
package.

## Business Source License 1.1

- `packages/core` — `@pwfabric/core`
- `packages/runtime` — `@pwfabric/runtime`
- `packages/runner` — `@pwfabric/runner`
- `packages/embed` — `@pwfabric/embed`
- `packages/compiler` — `@pwfabric/compiler`

The engine. It is source-available, not open source. Anyone — a business
included — may read it, change it, build on it and use it outside production:
to evaluate it, develop against it or test with it. Each package directory
carries its own `LICENSE` with the exact terms.

**What the community grant permits.** The Additional Use Grant in each
`LICENSE` permits production use by a natural person for their own
non-commercial purposes: personal projects, learning, hobby use. Self-hosting a
`pwapp` you built for yourself on those terms is this case.

**What needs a commercial licence.** Every other production use: any use by or
on behalf of a business or other organisation, and any use for a commercial
purpose — including building applications for clients and hosting applications
for others. A commercial licence is a separate licence from the Licensor; it
may be included in a Licensor service subscription.

**What is never permitted under the grant.** Offering PWFabric itself to third
parties as a hosted or managed service that gives them substantially the
functionality of PWFabric.

**Which versions.** These terms apply to versions released after 3.14.3. A
version already published keeps the licence it was published with.

**What counts as using the engine.** An app cannot run without the runtime
family above: a built `pwapp` carries the runner, which `pwf build` copies into
it. Serving an app to its real users is therefore production use of the
Business Source License packages, whichever tool built it. Running `pwf dev`,
`pwf build` and `pwf run` to develop, evaluate or test an app is non-production
use. That is why the interface packages can stay under the Apache License 2.0
with no conditions.

**No technical enforcement.** The packages carry no licence key, run no licence
check and report nothing about their use. Keeping to these terms is the
responsibility of whoever uses the engine.

**Change Date.** Four years after a version is first published, that version
becomes available under the Apache License 2.0. The date is written into each
package's `LICENSE`.

For a commercial licence, write to
[licensing@phimajor.com](mailto:licensing@phimajor.com).

## Why two licences

The split follows the shape of the thing. Contracts describe an agreement, and
an agreement should be free to enter. The engine is the work: its source stays
public so that an app never rests on code its owner cannot read, it is free for
individuals' own non-commercial use, and it pays for itself through the
commercial licences of those who use it commercially.

## Trademarks

"PWFabric", "PhiMajor" and the PhiMajor logo are trademarks of PhiMajor
Solutions. The licences above grant rights to the code, not to the names. You
may state that your product is built with PWFabric; you may not name it in a
way that suggests it is PWFabric, or that PhiMajor published it.
