# Licensing

This repository is licensed in two parts: an open-source interface and a
source-available engine.

| Term used here | What it means |
|---|---|
| Open source | The Apache License 2.0 packages. |
| Source-available | The Business Source License 1.1 packages. The source is public and may be read, changed and redistributed under that licence, but production use is limited, so they are not open source. |
| Non-production use | Evaluating, developing against and testing the engine, and building apps with it. Open to everyone under the Business Source License, businesses included. |
| Community grant | The Additional Use Grant in each Business Source License package: production use by an individual acting for themselves, for non-commercial purposes. |
| Commercial licence | A separate licence from the Licensor for every other production use. |

This page explains the terms; where it and a package's `LICENSE` differ, the
`LICENSE` governs. The section [What you build is yours](#what-you-build-is-yours)
is the Licensor's own statement of how it reads the licence, and the Licensor
stands by it.

## Apache License 2.0

- `packages/contracts` — `@pwfabric/contracts`
- `packages/pack` — `@pwfabric/pack`
- `packages/cli` — `@pwfabric/cli`
- `packs/foundation` — `@pwpack/foundation`, the foundation pack (also shipped inside `@pwfabric/cli`)

These are the interface and the tools: the types and schemas that anything
interoperating with PWFabric has to agree on, the command line, and the
foundation blocks every app stands on. An interface that is not free to adopt is not an interface, so
these are under the Apache License 2.0. See [`LICENSE-APACHE`](./LICENSE-APACHE).

The Apache License 2.0 covers the code of these packages only. It grants no
right to the names and marks "PWFabric", "PhiWebs" and "PhiMajor" (see each
`NOTICE`). `@pwfabric/cli` and the foundation's blocks need Business Source
License packages to work (`core`, `compiler` and `runner`; `runtime`), and
installing them installs those packages under their own licence. An app that
`pwf build` writes contains the runner, so the Business Source License decides
whether you may run that app in production. `@pwfabric/contracts` and
`@pwfabric/pack` depend on no Business Source License package.

## Business Source License 1.1

- `packages/core` — `@pwfabric/core`
- `packages/runtime` — `@pwfabric/runtime`
- `packages/runner` — `@pwfabric/runner`
- `packages/compiler` — `@pwfabric/compiler`

The engine. It is source-available, not open source. Anyone — a business
included — may read it, change it, redistribute it, build apps with it and use
it outside production: to evaluate it, develop against it or test with it. An
agency or a freelancer may build an app for a client and hand it over; the
licence limits only who may run an app in production. Each package directory
carries its own `LICENSE` with the exact terms.

**What the community grant permits.** Production use by an individual, when
that use is non-commercial. The `LICENSE` defines both words:

- An *individual* is a natural person acting for themselves: not for, on behalf
  of or at the direction of an organisation, an employer or a client.
- An *organisation* is any company, partnership, sole proprietorship or other
  business, and any association, foundation, school, university, public body or
  other legal entity or institution, whether or not it seeks profit.
- *Non-commercial* means not carried out in the course of a trade, business or
  profession and not aimed at commercial advantage or payment.

| Production use | Under the grant? |
|---|---|
| Your own hobby site, learning project or family site | Yes |
| Your own student project | Yes |
| Your own portfolio or résumé site, through which nothing is sold and no orders are taken | Yes |
| A personal project with a voluntary donation button that only covers its running costs | Yes |
| A personal site that earns advertising or affiliate revenue | No: commercial licence |
| Your own shop, or a site for your own trade or profession (a sole proprietorship included) | No: commercial licence |
| An app a freelancer or an agency built, once the client runs it | No: commercial licence (building and handing it over need none) |
| An internal tool an employee built for their employer | No: commercial licence |
| A site for an association, foundation, school, university or public body, also when a volunteer built it | No: commercial licence |

**Who makes production use.** The person who operates an app built with the
engine. A visitor who only opens the app does not, and neither does a provider
who only stores or transmits the app's files for its operator (a static host, a
CDN).

**What needs a commercial licence.** Every other production use. A commercial
licence is a separate licence from the Licensor; it may be included in a
Licensor service subscription. Write to
[licensing@phimajor.com](mailto:licensing@phimajor.com).

**What is not permitted under the grant.** Offering PWFabric itself to third
parties as a hosted or managed service that gives them substantially the
functionality of PWFabric.

**Which versions.** These terms apply to release 3.15.0 and every later release. A version already
published keeps the licence it was published with: 3.14.3 and every earlier
release stay under the Business Source License 1.1 with the broader grant
written in their own `LICENSE` files. Each `LICENSE` names the one version it
governs, so a change of terms is always made in the same change as the version
number, never to the `LICENSE` of a version that is already published.

**What counts as using the engine.** An app cannot run without the runtime
family above: a built `pwapp` carries the runner, which `pwf build` copies into
it. Serving an app to its real users is therefore production use of the
Business Source License packages, whichever tool built it. Running `pwf dev`,
`pwf build` and `pwf run` to develop, evaluate or test an app is non-production
use.

**The licence notice in a built app.** The Business Source License asks that
the licence is displayed on each copy of the engine. `pwf build` does this for
you: the engine files it writes (`assets/runner.*.js`, `assets/embed.*.js`)
begin with a comment that names PWFabric, its licence and the Licensor, and the
folder `LICENSES/` of the built app holds the licence texts of the engine
packages in it, the notices of the third-party code they carry, and the
`LICENSE` and `NOTICE` of each pack the app uses. Keep both when you publish
the app.

**No licence key and no licence check.** The packages carry no licence key and
run no licence check. This is a description of the software, not a waiver: the
licence terms apply whether or not anything checks them.

**Change Date.** Four years after a version is first published, that version
becomes available under the Apache License 2.0. The date is written into each
package's `LICENSE`.

## What you build is yours

Pages, plans, messages, content, images and data you write are yours, under
whatever terms you choose, and so are the blocks and packs you write yourself.
Placing a block in your app, or writing a block against the engine's block
contract, does not make your work part of the engine. The files `pwf create` and
`pwf add block` write into your folder are a starting point and are yours too.
HTML and other files that `pwf build` generates from your app are yours as
well. A built app also
contains the runner and the renderer (and the compiled blocks of the packs it
uses); those parts remain the Licensed Work of their licensor, and their
production use is what the licence governs.

## Packs

A pack is a separate work with a licence of its own; the licences of this
repository do not cover it. The Licensor's first-party packs, `foundation` and
`widgets` among them, are proprietary: they are not open source, not
source-available and not under the Business Source License. They are available
only to PhiWebs subscribers and to holders of a commercial licence, from the
Licensor's service, with a signed-in account, under the Licensor's terms. The
community grant covers the engine, not these packs: an individual who uses the
engine under the grant writes their own packs or uses packs of others. Versions of
`foundation` and `widgets` that were released under the Apache License 2.0 stay
under that licence for everyone who has a copy; they are no longer published.
Packs you write are yours, under whatever terms you choose. `pwf build` copies
the `LICENSE` and `NOTICE` of each pack an app uses into the built app's
`LICENSES/` folder, whatever that licence is.

## Why two licences

The split follows the shape of the thing. Contracts describe an agreement, and
an agreement should be free to enter. The engine is the work: its source stays
public so that an app never rests on code its owner cannot read, it is free for
individuals' own non-commercial use, and it pays for itself through the
commercial licences of those who use it commercially.

## Trademarks

"PWFabric", "PhiMajor" and the PhiMajor logo are trademarks of FİMAJOR YAZILIM
VE BİLİŞİM TEKNOLOJİLERİ SANAYİ TİCARET LİMİTED ŞİRKETİ (PhiMajor Solutions).
The licences above grant rights to the code, not to the names. You may state
that your product is built with PWFabric; you may not name it in a way that
suggests it is PWFabric, or that PhiMajor published it.
