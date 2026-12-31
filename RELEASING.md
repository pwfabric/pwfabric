# Releasing

The two registries split by kind of release. A **stable release** (`X.Y.Z`) is
published to the npm public registry **only**, under `next`, verified, then
promoted to `latest`. A **prerelease** (`X.Y.Z-next.N`) is internal: it is
published to GitHub Packages (`https://npm.pkg.github.com`, owner `pwfabric`)
**only**, never to npmjs, and is installed with a token. Versions already on
GitHub Packages stay as they are. See [Registries](#registries).

## One-time repository setup

1. **Branch protection on `main`:** require the `ci` status check and one
   approving review.
2. **Two environments (founder action).** Which one a run uses follows the
   kind of release, through separate jobs of `release.yml`:
   - **`release`** (stable releases `X.Y.Z`): required reviewers (the
     maintainers who may publish and promote) and the secret `NPM_TOKEN`, an
     npm automation token with **publish and dist-tag rights** on the
     `@pwfabric` scope (the promote job runs `npm dist-tag add`). Only the
     `publish` and `promote` jobs use this environment and can read the
     secret; no pull request, from a fork or not, ever does.
   - **`prerelease`** (prereleases `X.Y.Z-next.N`): deployment tags limited to
     `v*-next.*` and `cli@*-next.*`; **no secrets and no reviewers**. The job
     `publish_prerelease` publishes to GitHub Packages with the run's own
     `GITHUB_TOKEN` and never names `NPM_TOKEN` (a test in
     `scripts/release-verify.test.mjs` fails if it does). The plan and verify
     jobs use no environment.
   The `release` environment must also allow the branch `main` as a deployment
   ref, next to the tags: the verify-and-promote dispatch (below) runs from
   `main` and its `promote` job uses `environment: release`, which GitHub
   refuses when only tags are allowed. The dispatch cannot run from any other
   ref (`plan` refuses it), still needs a reviewer's approval, and never
   publishes. (Founder action.)
3. **Tags and the environment (founder action).** Protect the tags `v*` and
   `cli@*` with a ruleset that blocks updates and deletions, so a tag cannot
   be moved or re-created after a release was approved; and restrict the
   `release` environment's deployment tags to `v*` and `cli@*` (the `prerelease` environment's to `v*-next.*` and `cli@*-next.*`). (Rulesets and
   environment protection rules may not be available on the organisation's
   current GitHub plan for private repositories; this repository is public,
   so check the settings page.) The workflow does not rely on the tag staying
   put: the `plan` job resolves it to a commit, checks that commit, and
   `publish`, `verify` and `promote` all check out that exact commit. A
   stable tag has to be on `main`, a prerelease tag (core or CLI) on `main` or
   `next-major`; anything else fails in `plan`. A tag on
   `next-major` publishes, so that branch needs the same review rules as
   `main` (founder action).
4. **The specification** is the folder `spec/` of this repository, a private
   workspace package: no release publishes it, and CI needs no other
   repository. A release carries the specification of its own commit.

## Two version lines

| | packages | version | tag |
|---|---|---|---|
| **core** | `contracts`, `core`, `runtime`, `runner`, `compiler`, `pack` | one version for all six | `v<version>` |
| **CLI** | `cli` | its own | `cli@<version>` |

The embed entry belongs to the runner. `@pwfabric/embed` and `@pwfabric/authoring` are removed in 5.0 (ADR-231); version 5 ships no browser SDK shim.

The core is released in lockstep. The CLI depends on the core with caret
ranges inside one major: `"workspace:^5.0.0"` in `packages/cli/package.json`,
which `pnpm publish` writes as `^5.0.0`. That version is the **floor**, the
oldest core the CLI is built and tested against. Raise it by hand, in the same
change, when the CLI starts to need something a newer core brought. A core
release therefore does not force a CLI release, and a CLI release works with
every later core of the same major. An npm install of a published CLI takes
the core its [lockfile](#the-clis-lockfile) names.

CI keeps the floor honest: the `cli-compat` job installs the CLI of the
branch from its tarball next to the core built from this branch and next to
the core built from the tag `v<floor>` (`node scripts/release-set.mjs
--floor`), and runs the CLI smoke through the installed `pwf`. (The CLI's
unit tests need the sources of the core they were written against, so they run
in `cli-os`; `cli-compat` is the installed-package subset.)

## Cutting a release

Versions follow semver. A prerelease is `X.Y.Z-next.N` (`5.0.0-next.0`,
`5.0.0-next.1`; nothing else). It sorts before its release and no ordinary
range (`^5.0.0`) picks it up.

1. Put the version in every package of the group being released (the
   `version` field), on a commit whose `ci` is green: a stable release on
   `main`, a core prerelease on `main` or on the `next-major` branch.
   Each BSL package's `LICENSE` names its own package's version
   (`Licensed Work`) and a `Change Date` four years after the day the release
   is published (the UTC day, or the next day, since the Licensor's local day
   may already be ahead of UTC); `node scripts/check-licences.mjs --release
   <YYYY-MM-DD> --group core|cli` checks the group being released, and the
   release workflow runs it with the day it publishes. A change to the
   licence terms themselves (the Additional Use Grant, the Licensor) is made
   only in the same change as the version bump: a `LICENSE` never names a
   released version under terms that version was not released with.
2. Create a GitHub Release on that commit and publish it. The tag decides
   what is published (`node scripts/release-set.mjs --tag <tag>` shows it):
   - `v4.4.0` publishes the six core packages, all at `4.4.0`;
   - `cli@4.4.1` publishes `@pwfabric/cli` alone, at `4.4.1`;
   - tick **Pre-release** for `X.Y.Z-next.N` and only then: the workflow
     refuses a mismatch either way.
3. The `Release` workflow then runs four jobs:
   1. **plan** checks the tag against the packages' versions (every package
      of the group at the tag's version, the CLI's floor consistent with the
      core), that a stable tag is on `main`, a prerelease tag (core or CLI) on
      `main` or `next-major`, and pins the commit (`sha`) the other jobs build.
   2. **publish** (stable: job `publish`, environment `release`, waits for a reviewer; prerelease: job `publish_prerelease`, environment `prerelease`, no reviewer) checks the
      licences, builds, tests, and publishes the group under the dist-tag
      `next` to **one** registry: a stable version to npmjs (with provenance,
      and not to GitHub Packages), a prerelease to GitHub Packages (and not to
      npmjs; that step is skipped). Before a CLI release it checks that the
      CLI's floor core is on that same registry. A stable CLI release also
      gets its lockfile here ([below](#the-clis-lockfile)).
   3. **verify**, on a clean runner that reads only that registry (npmjs with
      no token; GitHub Packages with the job's `GITHUB_TOKEN`, `packages:
      read`, through a temporary user config that points `@pwfabric` at
      `npm.pkg.github.com`; `scripts/release-verify.mjs --registry
      github|npmjs`, derived from the version when omitted), with no
      `node_modules` of this repository, retries for up to 30 minutes, every
      30 seconds, until `npm view @pwfabric/<pkg>@<version>` succeeds for every
      published package and its tarball URL answers 200 (a registry can list a
      version minutes before it serves the file; on 2.1.0 `core` answered 404
      for ten minutes after a green run). Then it creates, validates and builds
      a minimal app with a CLI, on an empty npm cache (the small foundation
      fixture of the CLI's tests, no download, no login). For a CLI release
      that is `npx --yes @pwfabric/cli@<version>` from npmjs, and every
      package npm installed below the CLI must be at the version the CLI's
      lockfile names. For a core
      release the CLI of the same version does not exist yet (it is released
      later), so the CLI of the checkout is packed (its core ranges are
      `^<core version>`) and installed in a clean project against npmjs: npm
      resolves the core from npmjs, which tests exactly the core just
      published. Every npm call names the `@pwfabric` registry and an empty
      user config itself: a scoped registry (which setup-node writes for
      GitHub Packages) wins over `--registry`. For a core prerelease the CLI
      steps are skipped (no CLI range of the stable line matches it).
   4. **promote** (environment `release`, a second approval; skipped for a
      prerelease) runs `npm
      dist-tag add @pwfabric/<pkg>@<version> latest` for each package on
      npmjs. It never moves `latest` backwards: a package whose `latest` is
      already newer is left alone and reported. It fails closed: when the
      registry lookup of the current `latest` fails (other than npm's explicit
      E404 for a package without that tag), or answers something
      that is not a version, the run fails and that package is not touched.
4. **If verify fails, `latest` stays where it was.** The run is red, the job
   summary says what was not served or which command failed, and the version
   stays on `next`. A slow registry: re-run the failed job. A real defect: a
   published version cannot be replaced, so fix forward with the next
   version. Until then everyone who installs without a version still gets the
   previous release.
5. A re-run after a partial failure publishes only what is not on a registry
   yet.
6. **Verify and promote an existing version** (Actions, "Release", Run
   workflow, branch `main`; inputs `kind` = core or cli, `version` = X.Y.Z).
   This is the way to promote a version whose verify failed for a reason
   outside the package (the release machinery, a registry that was down): the
   version is on `next` and unchanged, so nothing is published again. It
   resolves the package set like the tag would (`release-set.mjs --kind
   --version`; the checkout of `main` must carry that version), runs the same
   verify without waiting (a package that is not on npmjs yet fails it at
   once), then promote in the `release` environment, which needs approval.
   It never publishes, runs from `main` only, never moves `latest` backwards
   and treats only an explicit E404 as "no `latest` yet". A real defect in the
   package is not a reason to use it: fix forward with the next version.

A **prerelease** is published to `next` and verified, and the promote job is
skipped: it never becomes `latest`. Users ask for it by name
(`npm install @pwfabric/core@next`) or by version.

Note what a dist-tag does and does not gate. `npm install @pwfabric/cli`
(no version) follows `latest`, so a release that failed verification is not
installed by default. A range (`^4.2.0`, which the CLI uses for the core) takes
the highest stable version that satisfies it, whatever its tags, so a core
published to `next` is already picked up by an install of a CLI without a
lockfile (5.5.0 and older, or any with pnpm or Yarn) before it is promoted. That is why verify installs the CLI against the new core straight
after publishing.

The first version npm ever sees of a package also becomes its `latest`,
even when it is a prerelease; the first stable release takes `latest` over.

### The CLI's lockfile

A stable CLI ships an `npm-shrinkwrap.json`, so `npx @pwfabric/cli@X.Y.Z`
installs the same dependency versions on any day; npm reads that file inside a
published package, pnpm and Yarn do not. `node scripts/cli-lockfile.mjs --write`
makes it in the publish job, from npmjs, right before the CLI is published, and
refuses one that misses a package, a hash or esbuild's build for a supported
system. Nothing is done by hand and the file is not committed: it can only name
versions that are on npmjs, and the core a change raises is not there yet. The
publish run's summary lists the core versions it names. A CLI therefore keeps
the core it was published with: a fix in the core reaches `npx` users with the
next CLI release. A prerelease ships no lockfile.

### `next-major` branch

A major release is prepared on the long-lived branch `next-major`; CI runs
for pushes and pull requests there too. On that branch the CLI's floor is
raised to the new major's prerelease (`workspace:^5.0.0-next.0`), because
the workspace core is no longer in the old major. Pushing the tag
`v5.0.0-next.1` (a GitHub Release marked Pre-release) from the branch publishes
the core prereleases to `next`, verifies them in the registry and skips
promote; `cli@5.0.0-next.1` from the branch then publishes the CLI, with the
foundation it carries, against that core. The specification of the
new major is the branch's own `spec/`. The stable `v5.0.0` is cut from `main`
after the branch is merged.

## After the engine release

- **Packs:** `@pwpack/foundation` (Apache-2.0) lives in this repository
  (`packs/foundation`) and ships inside the CLI as
  `packages/cli/foundation/foundation.pwpack`, so a CLI release carries the
  foundation it was tested with. The Licensor's other packs
  (`@pwpack/phiwebs/*`) are not in a public repository; they are released by
  the Licensor, separately from the engine. A pack that has to follow an
  engine change gets its own release there.
- **Documentation site:** pwfabric.com lives in its own repository,
  `pwfabric/site`, and is deployed from there; update it there when a release
  changes what the site documents.

## Registries

### GitHub Packages (internal prereleases)

The release job publishes every package of a **prerelease** to
`https://npm.pkg.github.com` with
its own `GITHUB_TOKEN` (`permissions: packages: write`); no secret is needed.
`actions/setup-node` writes the `.npmrc` (`registry-url`, `scope: @pwfabric`),
so the registry is chosen in the workflow, not in each `package.json`: the
packages' `publishConfig` carries only `access`, and moving between registries
never touches the nine `package.json` files. Each package is linked to this
repository by the `repository` field of its `package.json`. Provenance is an
npm feature and is not used here.

GitHub Packages carries the prereleases (and the versions published there
before this split). Its npm registry has no dist-tag management (`npm
dist-tag add` is not supported there), so `latest` is moved on npmjs only and
the promote job does not touch GitHub Packages; whatever tag the publish
passes is not a channel there. Install from it by exact version. A stable
release is never published there; the npmjs check happens at the stable
release, through next, verify and `latest`.

GitHub Packages makes a package private the first time it is published,
whatever the visibility of the repository. After the first release of a
package there, an organisation owner makes it public once, in the package's
settings (**Danger Zone → Change visibility**); the organisation's
**Packages → Package creation** setting has to allow public packages.

### Installing from GitHub Packages

GitHub Packages asks for a token to install any package, public ones
included: a personal access token (classic) with the `read:packages` scope.
In `~/.npmrc`, or a project `.npmrc` that reads the token from the
environment:

```ini
@pwfabric:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

In GitHub Actions, a workflow's `GITHUB_TOKEN` installs a package only when its
repository has been granted read access to that package (the package's
**Manage Actions access**); otherwise give the workflow a token with
`read:packages`.

### npm

Every stable release is published to `registry.npmjs.org`, with provenance,
first to `next`, then to `latest` after verification. A prerelease never goes
there. Publishing there was paused from 2026-12-09 to 2026-12-13, so 3.15.0 and 4.0.0 are on GitHub
Packages only; npm goes from 3.14.3 to 4.1.0. The `release` environment must
hold `NPM_TOKEN`, an npm automation token with publish and dist-tag rights on
the `@pwfabric` scope.

## After a release

Run once the stable core and the CLI are on npmjs and `latest` has moved
(npm ignores the `deprecated` field of a `package.json`, so a package is
deprecated with the command, by the maintainer who holds the npm token):

```
npm deprecate "@pwfabric/embed@<=4.4.0" "Moved into @pwfabric/runner: import from @pwfabric/runner/embed (embed.js and static.js are at @pwfabric/runner/embed.js and @pwfabric/runner/static.js). Removed in 5.0."
npm deprecate "@pwfabric/authoring@<=4.3.0" "Frozen and removed in 5.0. Blocks declare their props in manifest.json."
```

Optionally, 4.3.0 sits on npm's `next` without the 4.3.1 security fixes (4.3.1
was never published; they ship in 4.4.0):

```
npm deprecate "@pwfabric/core@4.3.0" "Use 4.4.0 (security fixes)"
```

(and the same for `runtime`, `runner`, `embed`, `contracts`, `compiler`, `pack`).

## Known follow-ups

- **Publish job.** `publish` and `publish_prerelease` install, build and test
  third-party code in the job that holds `packages: write` (and, for stable,
  `id-token: write`). Checkouts do not persist the job token
  (`persist-credentials: false`) and pnpm blocks dependency install scripts, but
  the better shape is a first job that builds and tests with read-only
  permissions and a second job that only publishes the packed tarballs.
