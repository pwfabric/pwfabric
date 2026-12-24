# Contributing to PWFabric

## Before you write code

Open an issue for anything larger than a fix. Not for permission — so that
someone can tell you if the thing you are about to build already exists under
another name, or is about to be deleted.

Fixes with a failing test attached need no issue. Send them — for the engine
packages, as an issue with the failing test (see
[What happens to your contribution](#what-happens-to-your-contribution)).

## The one rule that is not negotiable

**`@pwfabric/contracts` is a promise, not a package.** Every consumer of PWFabric
— including applications we have never seen, running on servers we do not
operate — agreed to those types. So:

- Adding an optional field is a minor change.
- Renaming, removing, or narrowing anything already published is a major change,
  and needs a migration path shipped with it.
- "Nobody uses this" is not a measurement unless you can show how you measured
  it. Published packages are downloaded by people who never open an issue.

If your change makes a contract stricter, expect the review to be slow. That is
the contract working.

## The specification changes with the code

[`spec/`](spec/README.md) says what the file formats and protocols are. A
change of behaviour that it describes changes `spec/` in the same pull
request: the document, and the schema, examples or fixtures that show it.

Where a schema in `spec/schemas/` is generated from `@pwfabric/contracts`,
write it with the generator, never by hand:

```bash
pnpm --filter @pwfabric/contracts build
pnpm --filter @pwfabric/spec generate
pnpm --filter @pwfabric/spec test
```

CI fails when a generated schema differs from the contracts of the same
commit. A change of a pack rule also runs `pnpm spec:conformance`, which sends
the fixtures through the pack library (build it first).

## What the engine may not know

PWFabric renders apps. It does not know about accounts, plans, billing, tenants,
marketplaces or anything else that belongs to a platform built on top of it. A
pull request that teaches the engine one of those concepts will be declined even
if the code is good — that separation is what lets an app run without us.

Endpoints are configuration, never constants. If your change needs to talk to a
server, the address comes in as a parameter.

## Running the repository

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
pnpm lint
```

Describe behaviour in code comments and commit messages rather than citing
where it was decided: a reader of this repository cannot open your notes.

## Tests

A bug fix comes with the test that fails without it. A new capability comes with
tests for what it does when its inputs are wrong, because that is the part
users meet.

The renderer degrades rather than throws. A test that asserts a throw where the
runtime is meant to warn is testing the wrong contract.

## Commits and pull requests

Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`),
imperative mood, header under 120 characters. Say in the body what changed and
why the change is safe; a reviewer should not have to reconstruct your reasoning
from the diff.

Keep a pull request to one coherent change. Size is not the limit — a migration
is one change even when it touches forty files — but two unrelated changes in
one branch make both harder to accept.

## What happens to your contribution

Merged contributions are licensed under the licence of the package they land in
— Apache-2.0 or BSL 1.1, as stated in that package's `LICENSE`.

**Code for the Business Source License packages** (`core`, `runtime`, `runner`,
`embed`, `compiler`): we do not accept outside code contributions to these
packages until a contributor licence agreement is in place. They are
source-available, not open source, and are dual-licensed: the Licensor also
offers them under commercial licences, and each version becomes Apache-2.0 on
its Change Date (see [LICENCE.md](./LICENCE.md)). The Licensor can only do that
with code it holds the rights to, and a pull request is not such an agreement.
Issues, bug reports with a reproduction, and discussion of a change are
welcome; a maintainer writes the code.

**Code for the Apache-2.0 packages** (`contracts`, `authoring`, `pack`, `cli`)
and changes to the specification (`spec/`): pull requests are welcome. By opening one you confirm you have the right to
contribute the code and are content for it to ship under the Apache License 2.0.

## Where to ask

Questions about using PWFabric: [pwfabric.com](https://pwfabric.com).
Questions about a change you are making: the issue for that change, at
[github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric/issues).
Security: **security@phimajor.com**, never a public issue.
