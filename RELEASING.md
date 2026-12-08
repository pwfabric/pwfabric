# Releasing

## One-time repository setup

1. **Branch protection on `main`:** require the `ci` status check and one
   approving review.
2. **Environment `release`:** add required reviewers (the maintainers who may
   publish) and the secret `NPM_TOKEN`, an npm automation token with publish
   rights on the `@pwfabric` scope. Only the release job can read it; no pull
   request, from a fork or not, ever does.
3. **The other repositories:** `pwfabric/spec` and `pwfabric/examples` check
   this repository out in their CI, and this one checks the spec out. All
   three are public, so the default CI token reads them.

## Cutting a release

Versions follow semver; a prerelease carries its channel and a counter after
a dash, with a dot between them: `1.0.0-rc.0`, `1.0.0-rc.1`, `1.1.0-beta.0`
(the dot makes `rc.10` sort after `rc.9`). A prerelease always sorts before
its release, and no ordinary range (`^1.0.0`) picks one up.

1. Every package in `packages/` carries the version being released (the
   `version` field), on a commit of `main` whose `ci` is green.
   Each BSL package's `LICENSE` names that version (`Licensed Work`) and a
   `Change Date` four years after the day the release is published;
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
   and publishes to npm with provenance. The npm dist-tag is the channel's
   name — `1.0.0-rc.0` goes to `rc`, `1.1.0-beta.0` to `beta` — and a
   stable version goes to `latest`. Users ask for a channel by name
   (`npm install @pwfabric/runtime@rc`); the channels the workflow knows are
   `alpha`, `beta`, `rc`, `next` and `canary`.
4. A re-run after a partial failure publishes only what is not on npm yet.
5. A green workflow does not mean every tarball can be downloaded yet: npm
   can take about ten minutes after that before it serves all of them. On
   2.1.0, `@pwfabric/core-2.1.0.tgz` answered 404 for about ten minutes after
   the workflow succeeded, and installs failed. `npm view` shows the version
   before its tarball is served, so before a downstream repository (the
   packs, the examples, a consumer) installs the release, check the
   tarballs themselves:

   ```sh
   v=2.1.0
   for p in contracts core runtime runner embed authoring pack compiler cli; do
     curl -sfI -o /dev/null "https://registry.npmjs.org/@pwfabric/$p/-/$p-$v.tgz" && echo "ok $p" || echo "MISSING $p"
   done
   ```

The first version npm ever sees of a package also becomes its `latest`,
even when it is a release candidate; the first stable release takes `latest`
over.

## After the engine release

- **Packs:** foundation and widgets are PhiWebs packs (`@pwpack/foundation`,
  `@pwpack/widgets`), released by PhiWebs, not from this organisation. A pack
  that has to follow an engine change gets its own release there.
- **Examples:** each example pins its packs by content hash. If a pack changed
  after the last pin, run `pwf add <pack>-<version>.pwpack` in each example
  that uses it (or `node check.mjs --keep` and copy the pins) and commit.
- **Documentation site:** pwfabric.com lives in its own repository,
  `pwfabric/site`, and is deployed from there; update it there when a release
  changes what the site documents.
