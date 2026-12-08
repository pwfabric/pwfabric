# Releasing

The `@pwfabric` packages are published to GitHub Packages
(`https://npm.pkg.github.com`, owner `pwfabric`). Publishing to npm is paused
but kept in the workflow; see [Registries](#registries).

## One-time repository setup

1. **Branch protection on `main`:** require the `ci` status check and one
   approving review.
2. **Environment `release`:** add required reviewers (the maintainers who may
   publish) and the secret `NPM_TOKEN`, an npm automation token with publish
   rights on the `@pwfabric` scope. Only the release job can read it; no pull
   request, from a fork or not, ever does.
3. **The other repository:** `pwfabric/spec` checks this repository out in
   its CI, and this one checks the spec out. Both are public, so the default
   CI token reads them.

## Cutting a release

Versions follow semver; a prerelease carries its channel and a counter after
a dash, with a dot between them: `1.0.0-rc.0`, `1.0.0-rc.1`, `1.1.0-beta.0`
(the dot makes `rc.10` sort after `rc.9`). A prerelease always sorts before
its release, and no ordinary range (`^1.0.0`) picks one up.

1. Every package in `packages/` carries the version being released (the
   `version` field), on a commit of `main` whose `ci` is green.
   Each BSL package's `LICENSE` names that version (`Licensed Work`) and a
   `Change Date` four years after the day the release is published (the UTC day,
   or the next day, since the Licensor's local day may already be ahead of UTC);
   `node scripts/check-licences.mjs --release <YYYY-MM-DD>` checks both, and
   the release workflow runs it with the day it publishes.
   A change to the licence terms themselves (the Additional Use Grant, the
   Licensor) is made only in the same change as the version bump: a `LICENSE`
   never names a released version under terms that version was not released
   with.
2. Create a GitHub Release with the tag `v<version>` (for example
   `v1.0.0-rc.0`) on that commit and publish it. Tick **Pre-release** for a
   prerelease version, and only then: the workflow refuses a mismatch either
   way, so a release candidate is never shown as the latest release.
3. The `Release` workflow waits for an approval in the `release` environment.
   Once approved it checks that the tag matches every package, builds, tests
   and publishes to GitHub Packages with the job's `GITHUB_TOKEN` (and to npm
   with provenance only while npm publishing is turned on, see
   [Registries](#registries)). The dist-tag is the channel's
   name — `1.0.0-rc.0` goes to `rc`, `1.1.0-beta.0` to `beta` — and a
   stable version goes to `latest`. Users ask for a channel by name
   (`npm install @pwfabric/runtime@rc`); the channels the workflow knows are
   `alpha`, `beta`, `rc`, `next` and `canary`.
4. A re-run after a partial failure publishes only what is not on the
   registry yet.
5. A green workflow does not mean every tarball can be downloaded yet: a
   registry can take minutes after that before it serves all of them. On
   2.1.0, npm answered 404 for `@pwfabric/core-2.1.0.tgz` for ten minutes
   after the run went green and installs failed. `npm view` shows the version
   before its tarball is served, so before a downstream repository (the
   packs, a consumer) installs the release, check the
   tarballs themselves:

   ```sh
   # needs the .npmrc of "Installing from GitHub Packages" below, and a
   # gh token with read:packages
   v=3.15.0
   for p in contracts core runtime runner embed authoring pack compiler cli; do
     url=$(npm view "@pwfabric/$p@$v" dist.tarball 2>/dev/null) &&
       curl -sfL -o /dev/null -H "Authorization: Bearer $(gh auth token)" "$url" &&
       echo "ok $p" || echo "MISSING $p"
   done
   ```

The first version npm ever sees of a package also becomes its `latest`,
even when it is a release candidate; the first stable release takes `latest`
over.

## After the engine release

- **Packs:** the Licensor's first-party packs (foundation and widgets,
  `@pwpack/foundation` and `@pwpack/widgets` on PhiWebs) are not in a public
  repository; they are released by the Licensor, separately from the engine.
  A pack that has to follow an engine change gets its own release there.
- **Documentation site:** pwfabric.com lives in its own repository,
  `pwfabric/site`, and is deployed from there; update it there when a release
  changes what the site documents.

## Registries

### GitHub Packages (where releases go)

The release job publishes every package to `https://npm.pkg.github.com` with
its own `GITHUB_TOKEN` (`permissions: packages: write`); no secret is needed.
`actions/setup-node` writes the `.npmrc` (`registry-url`, `scope: @pwfabric`),
so the registry is chosen in the workflow, not in each `package.json`: the
packages' `publishConfig` carries only `access`, and moving between registries
never touches the nine `package.json` files. Each package is linked to this
repository by the `repository` field of its `package.json`. Provenance is an
npm feature and is not used here.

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

### npm (paused, 2026-12-09)

Publishing to `registry.npmjs.org` is paused: nothing was unpublished or
deprecated there, and versions up to 3.14.3 stay installable from npm. The
step is kept in `release.yml`, with provenance, and runs only when the
variable `NPMJS_PUBLISH` (repository or `release` environment) is `true`. To
turn it back on:

1. Make sure the `release` environment still holds `NPM_TOKEN`, an npm
   automation token with publish rights on the `@pwfabric` scope.
2. Set the variable: `gh variable set NPMJS_PUBLISH --body true -R pwfabric/pwfabric`.
3. Publish the next release as usual; both registries get it. A version
   released while npm was paused can be brought over by re-running that
   release's workflow once the variable is set (check the run's summary for
   "Also published to npm"): GitHub Packages skips what it already has.
