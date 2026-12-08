# Licensing

This repository is licensed in two parts.

## Apache License 2.0

- `packages/contracts` — `@pwfabric/contracts`
- `packages/authoring` — `@pwfabric/authoring`
- `packages/pack` — `@pwfabric/pack`
- `packages/cli` — `@pwfabric/cli`

These are the interface: the types, schemas and authoring functions that
anything interoperating with PWFabric has to agree on. An interface that is
not free to adopt is not an interface, so these carry the Apache License 2.0
with no additional conditions. See [`LICENSE-APACHE`](./LICENSE-APACHE).

## Business Source License 1.1

- `packages/core` — `@pwfabric/core`
- `packages/runtime` — `@pwfabric/runtime`
- `packages/runner` — `@pwfabric/runner`
- `packages/embed` — `@pwfabric/embed`
- `packages/compiler` — `@pwfabric/compiler`

The engine. Anyone may read it, change it, build on it and use it outside
production — to evaluate it, develop against it or test with it. Each package
directory carries its own `LICENSE` with the exact terms.

**What the Additional Use Grant permits.** Production use by a natural person
for their own non-commercial purposes: personal projects, learning, hobby use.
Self-hosting a `pwapp` you built for yourself on those terms is this case.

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

Because an app cannot run without the runtime family above, the interface
packages stay under the Apache License 2.0 with no conditions.

**Change Date.** Four years after a version is first published, that version
becomes available under the Apache License 2.0. The date is written into each
package's `LICENSE`.

For a commercial licence, write to
[licensing@phimajor.com](mailto:licensing@phimajor.com).

## Why two licences

The split follows the shape of the thing. Contracts describe an agreement, and
an agreement should be free to enter. The engine is the work, and the work pays
for itself through the commercial licences of those who use it commercially.

## Trademarks

"PWFabric", "PhiMajor" and the PhiMajor logo are trademarks of PhiMajor
Solutions. The licences above grant rights to the code, not to the names. You
may state that your product is built with PWFabric; you may not name it in a
way that suggests it is PWFabric, or that PhiMajor published it.
