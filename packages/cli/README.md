# pwf

The PWFabric command line. It creates, checks, packs and serves PWFabric apps
using only the engine's own packages, with no account and no network. `pwf mcp`
serves the same work to AI coding tools over MCP. `pwf add @pwpack/<name>`,
`pwf outdated` and `pwf update` list and download packs from
[PhiWebs](https://phiwebs.com), the platform PWFabric was built for, with your
organisation's licence, once `pwf login` has signed in; `pwf licence verify`
checks a signed licence file offline. Every other command needs no account.

**Publishing to PhiWebs is gone.** `pwf publish` (and `pwf publish --status`) and the
PhiWebs studio tools of `pwf mcp` no longer exist: pwf does not publish an app
or a pack to PhiWebs, and PhiWebs does not host apps for customers. Build with
`pwf build`, serve with `pwf run`, and host the output yourself.

```sh
pwf create my-shop --foundation ./foundation   # a new app folder
cd my-shop
pwf validate                                   # check it
pwf pack                                       # write my-shop-0.1.0.pwpack
pwf build && pwf archive                       # write my-shop-0.1.0.pwapp, the built app as one file
pwf add ../cards-2.1.0.pwpack                  # install and pin another pack
pwf create --pack cards                        # a new, empty pack folder
pwf add block content/price-tag                # a new block in a pack or app
pwf add connection shop --origin https://api.example.com --auth bearer  # an outside API
pwf run ./dist-app                             # serve a built pwapp
pwf mcp                                        # MCP server for AI coding tools (stdio)
pwf login                                      # sign in to PhiWebs (whoami, logout)
pwf add @pwpack/phiwebs/widgets                        # a pack your licence covers
pwf outdated                                   # pinned, newest, newest licensed
pwf update                                     # move to the newest licensed versions
pwf licence verify licence.json                # check a signed licence file
```

Every command prints `--help`. Exit codes: `0` success, `1` failure (invalid
pack, missing file, refused write), `2` wrong usage.

## The project folder

`pwf create` writes a canonical pwpack folder (see the pwpack format in the
PWFabric specification):

```text
my-shop/
├── pwpack.json                      id @pwpack/local/my-shop, 0.1.0, pins the foundation
├── app/
│   ├── plan.json
│   ├── definitions/appearance.json  uses one of the foundation's themes
│   ├── definitions/navigation.json
│   └── surfaces/home.receipt.json   a heading, a text and a button from the foundation
├── atoms/README.md                  your own blocks go here (the README is never packed)
├── .gitignore                       .pwf/, *.pwpack and *.pwapp
└── .pwf/packs/<id>@<version>/       local copies of the pinned packs
```

`pwpack.json` members are always written in the order `id`, `version`,
`formatVersion`, `engines`, `runtime`, `requires`, `license`, `app`, `packs`, with
two-space indentation.

## Commands

### `pwf create <name> [--dir <path>] [--foundation <folder|.pwpack|pack id>] [--auth-url <url>] [--api-url <url>] [--force]`

Creates the folder above. Every app stands on a foundation pack. Give its
folder or `.pwpack` with `--foundation`, or the PhiWebs pack id
`@pwpack/foundation[@<version>]` (downloaded from the PhiWebs market with your
organisation's licence and checked against its sha256, as `pwf add` does), or set `PWF_FOUNDATION` once;
a foundation pack of your own works the same way.

The Licensor's foundation pack is proprietary and available only to PhiWebs
subscribers and commercial licensees. Without `--foundation`, `pwf create`
looks for it in this order:

1. Signed in (`pwf login`): `@pwpack/foundation` from the PhiWebs market.
   An organisation with no licence for it is refused (`NOT_ENTITLED`); then, as after any other failed download,
   the next step is tried.
2. The folder for a pack you received as a file: `%APPDATA%\pwfabric\packs`
   on Windows, `$XDG_CONFIG_HOME/pwfabric/packs` or `~/.config/pwfabric/packs`
   elsewhere (the `packs` folder next to the files `pwf login` saves). Every
   `.pwpack` in it is read; of those whose pack id ends in `/foundation`, the
   highest version is taken. The file is validated like any `--foundation`.
3. Nothing found: the download's failure (such as `NOT_ENTITLED`) when
   signed in, else `FOUNDATION_MISSING`, with the folder's path and the two
   ways above.

The foundation's pack content
(not its tooling — `package.json`, `scripts/`, tests) is copied into
`.pwf/packs/` and pinned by its content hash, so later commands work offline.
`runtime` is the major of the runtime contract of the engine `pwf` was installed
with (for example `"4"`). A folder that is not empty is refused unless `--force` is
given (existing files are kept, generated ones overwritten).

### `pwf create --pack <name> [--dir <path>] [--id <pack id>] [--requires <folder|.pwpack>] [--force]`

Creates an empty pack folder: `pwpack.json` (id `@pwpack/<name>` unless `--id`
is given, version `0.1.0`, `runtime` this engine's runtime major, `requires`
empty), `README.md`, `atoms/README.md` and `.gitignore`. No block is written;
add one with `pwf add block`. `--requires` names a pack this one stands on: it
is cached, pinned and required as `pwf add` does. The name is kebab-case, 2–50
characters, starting with a letter.

### `pwf validate [dir] [--json]`

Reads the folder, runs the pack validator and prints its findings grouped as
errors, warnings and notes, with the path each one is about. It also checks
every `packs[]` pin against `.pwf/packs/<id>@<version>/`: a pinned build that
is not there (`PIN_NOT_CACHED`) and one whose content hash differs
(`PIN_HASH_MISMATCH`) are errors. Exit `1` on any error. `--json` prints the raw
result.

`pwf build` refuses what `pwf validate` refuses and prints the same warnings.
Only a build can tell whether the app's code compiles, how its first paint
went, and whether a file it writes clashes with one of the app's headers,
redirects or public files.

#### Finding numbers

A finding is printed with a number and a code: `PWF2232 PACK_NOT_CACHED`. In
`--json` the `number` (`"PWF2232"`) stands beside the `code`. Both are stable:
the code is the finding's name, the number is never given to another finding. A
command that refuses something for the same reason prints them too
(`pwf media: PWF1409 MEDIA_SVG_UNSAFE: …`).

| Numbers | About |
|---|---|
| `PWF1000`s | the app and its pages |
| `PWF2000`s | packs and versions |
| `PWF3000`s | data and connections |
| `PWF4000`s | sign-in and access |
| `PWF5000`s | the theme and look |
| `PWF6000`s | blocks and forms |
| `PWF7000`s | the build and where it runs |

The whole list is data, for docs and tools:

```ts
import { FINDINGS, findingNumber } from '@pwfabric/contracts/findings'

FINDINGS[0] // { code: 'APP_UNREADABLE', number: 'PWF1001', range: 'app and pages' }
findingNumber('PACK_NOT_CACHED') // 'PWF2232'
```

### `pwf pack [dir] [--out <file>]`

Validates (and refuses on errors), then writes the deterministic archive
`<name>-<version>.pwpack` into the folder, or to `--out`. Prints the path, its
size and the content hash. The archive holds the pack content only —
`pwpack.json`, `LICENSE`, `NOTICE`, `README.md`, `app/`, `atoms/` and `media/`
(pwpack-format §1.2) — so `.pwf/`, `.gitignore`, earlier `.pwpack` files and
the author's tooling are never included, and the folder and its archive hash
the same. Markdown notes under `atoms/` (such as the `atoms/README.md` that
`create` writes) are documentation and travel with the pack. A key of a
connection that looks like a credential (`apiKey`, `token`, `Authorization`),
or a member of its `engine.auth` other than `type`, is left out of the archive and reported
(`CREDENTIAL_DROPPED`); the folder keeps it. The same folder always gives the
same bytes.

### `pwf add <path-to.pwpack|dir|@pwpack/<handle>/<name>[@<version>]> [--dir <project>]`

Validates the pack, copies its pack content to `.pwf/packs/<id>@<version>/`,
pins it in `packs[]` by the content hash of exactly what was copied and adds `{ id, range: "^<major>.0.0" }` to
`requires` (replacing an earlier entry for the same id). A pack id that is not
an existing path is a pack of the PhiWebs workspace you are signed in to
(`pwf login`): pwf downloads it, checks it against the sha256 PhiWebs gives and
installs it the same way; a pack PhiWebs keeps to its studio (a pattern pack,
a licence without the source) is refused with the reason. Resolving packs from
npm is not supported.

### `pwf add block <category>/<type> [--dir <project>]`

Writes a new block into the pack or app folder: `atoms/blocks/<category>/<type>/manifest.json`
(id `<category>.<type>`, state `experimental`, no props yet, a `knowledge`
skeleton to fill in before publishing) and `component.tsx` (renders from its
props and holds no words of its own: the app writes every word). Both names are
kebab-case, 2–50 characters, starting with a letter; a type the folder already
has is refused. The word `block` is the subcommand, so a pack folder named
`block` is added as `pwf add ./block`.

### `pwf add connection <name> --origin <url> --auth <bearer|api-key|basic|none> [--header <name>] [--items <path>] [--id <field>] [--page <key> --source <id> --path </collection>]`

Declares a connection to an outside API in `app/definitions/connections.json`
(`connector: "rest"`, `config: { baseUrl, itemsPath, idField }` and an engine
declaration `{ host: "{baseUrl}", path: "/{entityType}", auth: { type }, read }`).
It states where the API is and the kind of credential it takes, never a
credential: an origin with a user name, a password or a query is refused
(`CONNECTION_SECRET`), and `--header` (api-key only) is printed for the host
that stores the key, not written. With `--page`, `--source` and `--path` it also
adds to the page the source `{ id, kind: "entity", entityType, connector: <name> }`.

### `pwf dev [dir] [--port <n>] [--host <name>] [--router <mode>] [--base <path>] [--local-host | --no-host]`

Assembles the app in memory, serves it on `http://127.0.0.1:4600/` (`--port 0`
picks a free port), rebuilds on every change and reloads the page. Its
findings are those of `pwf validate` and `pwf build`, each printed once while it
stays. The page is served whenever it can be made, also while the app has errors
`pwf build` refuses it for; when it cannot, the page shows the errors instead.
`/_pwf/status` answers `{ ok, served, diagnostics }`: `served` is `app` or
`errors`, and each finding has its `severity`, `code` and `number`.

`--router` and `--base` build the app as `pwf build` does, and the app is
served under that base. Every address is answered as `pwf run` answers the
same build (page documents, `404.html` with status 404, the `_headers` of the
build), except that nothing is cached.

When the app declares sign-in (`app/definitions/auth.json`) or records
(`app/definitions/entities.json`), `pwf dev` mounts the **local host** under
`/_host` on the same server: the session protocol (password door, provider
round trip, an issuer stand-in for an external topology) and the record
endpoints of the data protocol, with records in memory seeded from
`app/data/<Entity>.json`. The envelope then carries the host's `auth.json`, and
its receipts — entity sources rewritten to `rest` sources against
`/_host/records/<Entity>` — replace the folder's copies. `--local-host` mounts
it for an app that declares neither; `--no-host` serves the pages alone. The
local host is for development only: no password is checked, nothing survives
a restart. It enforces the app's access rules (`auth.json` `access`): the
development e-mail `dev@example.test` signs in with every declared role, any
other e-mail as a plain member, so each visitor can be tried.

### `pwf build [dir] [--out <dir>]`

Validates the app as `pwf validate` does (an error: nothing is written), then
assembles it into a static pwapp folder (default `<dir>/.pwf/out/`) for
`pwf run` or any static host. The folder carries the app's Content Security
Policy, derived from what the app declares (pwapp-format §2.1): as a `<meta>`
in `index.html`, as `_headers`, and as `publish.json` `csp`.

#### A host that extends the policy

The policy is derived from what the app declares and is never wider than that.
An origin that is known only at run time (an address whose host is an
expression, a preview's address, a tenant's host) is listed in `publish.json`
`csp.unresolved`, with the `directives` a host extends for it (`img-src`,
`media-src`, `frame-src`; `connect-src` for a data or sign-in address). The
host that learns the origin adds it, as an exact origin, to the policy it
serves, in the response header **and** in the page's
`<meta http-equiv="Content-Security-Policy">` (a browser enforces both, so
extending only one changes nothing). Nothing else is opened: the build does
not guess, and an app that is served as built keeps the policy as built.

An app whose `auth.json` is `topology: "external"` gets its envelope
`pwpack/auth.json` written from that declaration, so its sign-in button works on
a static host: provider `oauth2-pkce`, `issuer`, `clientId`, `scopes`
(`offline_access` is added unless `issuer.refresh` is `false`), stated
`authorizeUrl` and `tokenUrl`, `endSession` (signing out ends the issuer's session
too, see the runner's README), `audience`, `doorScope`, `resource` (RFC 8707) and
`apiBase`. A host's `auth.json` (`pwf dev`, `pwf run`) or a publisher's replaces
it. `pwf dev --issuer declared` signs in at that issuer, with the envelope as
built. A connection in `connections.json` may name its `resource`; a name
declared twice is `CONNECTION_DUPLICATE`.

`pwf check --hydration` of an app that requires sign-in paints no first frame:
it reports `SKIPPED, not checked` (`hydration.status: "skipped"` in `--json`),
never a pass.

`pwf build --out-app <folder>` writes a JS-free app folder instead (`app.json` and
`pwpack/`, see the runner's README): what an app library lists and a host
mounts. It reads `app/launcher.json` (optional: `title`, `description`, `icon`,
`order`, `visible`, `host`, `audience`, `requires`). An app that asks for scopes
must declare `requires.resources` there; an app that ships a bundled engine
is refused (declare the engine as data). `pwf check --hydration` opens up to
four pages at once and reports them in visit order.

### `pwf archive [dir] [--out <file|folder>]`

Writes the built app as one file to deliver, `<name>-<version>.pwapp`: the
served folder as a deterministic gzipped tar, which `pwf run`, `pwf check`,
`pwf compare` and `pwf shoot` open. It packs what `pwf build` wrote and builds
nothing itself. `dir` is an app folder (its `.pwf/out` is packed, the archive is
written into the app folder) or a folder built with `--out` (the archive is
written into the current folder); `--out` names another file, or a folder that
exists. Prints the path, the size and the archive's SHA-256.

No build is `OUTPUT_MISSING`. A build that lacks a file the app needs, or holds
a compiled module that is not the one the build wrote, is `OUTPUT_INCOMPLETE`,
with the files named. So is nothing written when a reader would refuse the
archive (more than 5 000 files and folders, 20 MiB in one file or 50 MiB in
all). When `pwpack.json` has moved to another version since the build, a warning
says so. No `tar` program is needed, and the same build gives the same bytes on
Windows, macOS and Linux with the same Node.js release; two builds differ by
`publish.json`'s `publishedAt` unless `SOURCE_DATE_EPOCH` is set for `pwf build`.

### `pwf run <dir|file.pwapp> [--port <n>] [--host <name>]`

Serves a built pwapp (any folder with an `index.html`, or a `.pwapp` archive
opened in memory) on `http://127.0.0.1:4700/` by default; `--port 0` picks a
free port. It answers as a static host does: a page's own document
(`<page>/index.html`) at its address, `404.html` with status 404 where no page
is, and `index.html` for a page path in a folder without `404.html` (hash
routing, or a build from before 3.4); a missing asset is a 404. Headers the folder's
`_headers` file declares (the app's policy) are sent with matching files.
Stop it with Ctrl-C.

### `pwf mcp`

A local MCP server on stdin/stdout for any MCP client (Claude Code, Cursor, VS
Code, Gemini CLI, …): `npx -y @pwfabric/cli mcp` as the server command. Tools:
`pwf_create_app`, `pwf_create_pack`, `pwf_add_pack`, `pwf_add_block`, `pwf_add_connection`,
`pwf_describe_project` and `pwf_describe_block` (read-only), `pwf_validate`, `pwf_build`, `pwf_pack` —
the same functions as the commands. Every tool takes `projectDir`, an absolute
path, and writes only inside it; answers end with the next step, failures carry
a code and the fix. No account, no network, no dev server (run `pwf dev`).
Only a PhiWebs pack id (`pwf_add_pack`, `pwf_create_app`) reaches the network,
with the session of `pwf login`. Client configuration: see the CLI page on [pwfabric.com](https://pwfabric.com/cli#pwf-mcp).

### `pwf login [--auth-url <url>] [--no-browser]`, `pwf logout`, `pwf whoami`

Sign in to PhiWebs with OIDC: the endpoints are discovered from the auth
service (`https://auth.phiwebs.com`, or `--auth-url`, or `PWF_AUTH_URL`), then
authorization code with PKCE S256 as the client `pwf-cli`, a loopback redirect
on a random port of `127.0.0.1`, `resource=urn:phiwebs:market` and a checked
`state`. It asks for `openid email packs:read licences:read downloads:read`,
and `offline_access` where the server offers it. Every login first revokes and
deletes the session it replaces (a failed revocation does not stop it). Tokens
live in `%APPDATA%\pwfabric` (Windows) or `$XDG_CONFIG_HOME/pwfabric` /
`~/.config/pwfabric`, readable by the user only, and the access token is
refreshed when it expires (the refresh token rotates). An access token whose
`aud` is not `market` (the account panel's read-only `platform` token, for
example) is refused with `TOKEN_AUDIENCE` and not saved. `logout` revokes both
tokens and deletes them; `whoami` prints the e-mail and organisation from the
token, or exits 1 when not signed in.

### `pwf add @pwpack/[<handle>/]<name>[@<version>]`, `pwf outdated`, `pwf update [<pack id>]`

The market is `https://api.phiwebs.com` (`--api-url`, `PWF_API_URL`). `add`
lists the pack's versions, takes the one given or the newest your licence
covers, asks for a signed download address (sending the project id as
`X-Project-Id`), fetches it, checks the sha256 and installs and pins it as a
local file is. The project id is a UUID made once and kept in `pwpack.json` as
`projectId`; `pwf pack` leaves it out of the archive, so a pack never ships one. The
session is bound to the market API it was made for at `pwf login --api-url`: pwf
sends the token to no other API origin. The market's refusals are reported with the fix: `NOT_ENTITLED`,
`VERSION_OUTSIDE_WINDOW`, `DOWNLOADS_SUSPENDED`, and not being signed in.
`outdated` prints, for each pinned market pack, the pinned, the newest and the
newest licensed version. `update` downloads, for each pack that is behind, the newest licensed build
whose `engines` admits this engine (older licensed versions are tried in turn) and moves the pin with the checks of `pwf upgrade`
(engine range, removed blocks and props, the changelog); `--check` only
reports.

### `pwf licence verify <file> [--key <pem file>]`

Verifies a signed `phiwebs-licence/1` file (Ed25519 over the canonical JSON of
its `licence`) and shows its organisation, grants and `coversUntil`. The public
key is fetched once from `<api>/.well-known/licence-public-key` and kept in the
config folder, or given with `--key` for a check with no network at all.

### `pwf media add <file|https-url> [--name <file>] [--alt <text>] [--source <url|generated|uploaded|provided>] [--licence <id>]`

Puts an image into `media/`: PNG, JPEG, GIF, WebP, AVIF or SVG, told by its
bytes (an extension that disagrees is `MEDIA_TYPE_MISMATCH`), at most 20 MiB.
An SVG must be a plain picture: it is parsed, and script, `foreignObject`,
`image`, an `on…` attribute, an `href` that is not `#id`, a `url()` that is
not `url(#id)`, a DOCTYPE or entity and CSS that loads anything are refused
(`MEDIA_SVG_UNSAFE`) — the screen `pwf validate` applies to `media/` and
`public/` SVGs. Records the file in `media/provenance.json` (`path`, `hash`,
`source`, `createdAt`, `license`, `origin`) and, in an app, declares it in
`app/media/<key>.json` (`--alt` is its `purpose`). A downloaded address is
recorded as origin and path only (its query, where a signed address keeps a
token, is dropped); an address with a user name or password is refused. The
same bytes again change nothing; other bytes under a taken name are refused.

### `pwf locale add <lang> [--default <lang>]`, `pwf locale status [--json]`

`add` puts a language in `app/plan.json` `locales` and writes
`app/messages/<lang>.json` with the default locale's ids, each `""` to fill
in. The first `add` on a single-language app converts it: `locale` becomes
`defaultLocale`, the flat `messages` move to `app/messages/<default>.json`.
Nothing is written when the language breaks the address rules
(`APP_ADDRESS_CONFLICT`). `status` lists, per locale, the ids its catalogue
lacks or leaves empty, the pages whose address it translates and the pages
with a receipt of their own.

### `pwf page add <key> [--title <text>] [--pattern <name>] [--slot NAME=value]... [--path <lang>=<segments>]... [--layout false]`

Writes `app/surfaces/<key>.receipt.json` — empty, or a pattern applied as
pattern-format §4 says (every slot needs a `--slot` value; the wiring goes
into the page's capabilities) — and appends the key to `app.surfaceOrder`,
and to the plan's `surfaces` when the plan lists them. A taken key, a served
folder's name and an address conflict are refused before anything is written.

### `pwf upgrade [--check] [--from <.pwpack|folder>]... [--to <pack id>@<version>]`

Moves pinned packs to the newer builds `--from` names (pwf keeps no registry
of versions). For each: whether the build's `engines.pwfabric` admits this
engine, a new major, the blocks, props and patterns it drops and where the
app's receipts still use them, and its `CHANGELOG.md` between the versions.
Without `--check` it re-pins as `pwf add` does.

### `pwf check [out] [--links] [--weight] [--hydration] [--budget <KB>]`

Checks a built pwapp. Links: every internal `href`, `src` and `srcset` of
every page document names what the build serves (files, page documents, hash
routes, per-locale addresses, `_redirects`). Weight: each page document with
what it references, raw and gzipped, against a budget (default 500 KB gzip).
Hydration: the engine's hydration check in Chromium, when Playwright is
installed (an optional peer). Default: links and weight. Exit 1 on a broken
link, a page over budget or a failed page.

### `pwf compare <old> <new>`

Lists the addresses (pages in every locale, media, public files) an older
build answers that a new one neither has nor redirects; exit 1 when any.

### `pwf records import <type> <file.csv|json> [--replace]`, `pwf records export <type> [--format csv|json] [--out <file>]`

The app's content records, `app/content/<type>.json`, typed by
`app/definitions/entities.json`. Import reads CSV (RFC 4180, header row) or
JSON, checks every record as a session server would and writes all or none;
without `--replace` the records join the file by id. Export writes JSON or
CSV, a formula-like text cell guarded with a leading `'`.

### `pwf doctor [dir] [--online] [--json]`

The pwf, engine and Node versions; the folder's engine range and each pinned
pack (cached, matching its pin, made for this engine) with the fix for
`PIN_NOT_CACHED` and `ENGINE_RANGE_EXCLUDED`; an app's routing, languages and
font files; whether pwf is signed in to PhiWebs, read without the network (`--online`
asks who it belongs to).

### `pwf shoot [out] [--path <address>]... [--widths 390,1440] [--theme light,dark] [--locale <lang>] [--out <dir>]`

Serves the build as `pwf run` does and writes a full-page PNG per page, width
and colour scheme (default `<app>/.pwf/shots/`). Needs Playwright.

## The first paint

`pwf build` writes each page's first frame as HTML. It renders the pages in an isolated JavaScript sandbox
([isolated-vm](https://github.com/laverdet/isolated-vm), an optional dependency with prebuilt binaries for
Linux, Windows x64 and macOS on Apple silicon): block code gets no Node APIs, every call has a time limit and the
sandbox a memory limit (`PWF_SANDBOX_TIMEOUT_MS`, default 5000; `PWF_SANDBOX_MEMORY_MB`, default 128).

- The frame does not draw the signed-out state: what depends on who is signed in (the account control) is
  left empty and filled in by the browser once the session is known.
- Where isolated-vm cannot be loaded (no prebuilt binary: Intel macOS, Windows on ARM, Node 25), the first frame
  is skipped and the pages render in the browser; the build prints one warning. Set `PWF_REQUIRE_SANDBOX=1`
  to make that an error, for a CI that must ship a first frame.

## Programmatic use

The commands are plain objects (`COMMANDS` from the package entry) that write
through a `CommandIO` and resolve to an exit code, so they run in-process.
`@pwfabric/cli/authoring` carries `createPack` and `addBlock` (the functions
behind `pwf create --pack` and `pwf add block`) and `readProject` (a folder as
`pwf validate` and `pwf pack` read it), without the dev server, the compiler or
the runner, so a tool that scaffolds and packs packs can bundle it. A bundled
caller passes `engineVersion` to `createPack`. `@pwfabric/cli/mcp` carries the
MCP server (`createPwfMcpServer`, `serveStdio`, `TOOLS`); it is the only entry
that loads the MCP SDK.

## Licence

Apache-2.0 — see `LICENSE`. That covers the command line itself. It depends on
the engine packages (`@pwfabric/core`, `compiler`, `embed`, `runner`), which
are source-available under the Business Source License 1.1 and keep their own
terms, and `pwf build` copies the runner into every app it builds. Creating,
developing, validating, building and testing an app with `pwf` is
non-production use, open to everyone. Putting a built app into production is
production use of the engine: the community grant covers an individual acting
for themselves, for non-commercial purposes, and production use by or for a
business or other organisation, for a client or an employer, or for a
commercial purpose, needs a commercial licence. `pwf build` writes the licence
notice into the app (a header comment on the engine files and a `LICENSES/`
folder). `pwf` runs no licence check; the terms apply all the same. See
[licensing](https://pwfabric.com/licence).
