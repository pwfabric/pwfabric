---
status: stable
formatVersion: "1.3"
---

# The pwpack format

A **pwpack** is the unit the engine reads: one folder that is a pack of
reusable parts (atoms), an app, or both. The same folder is the working copy an
author edits, and — packed as a deterministic archive, the **`.pwpack`** — the
artefact that is published, installed, delivered and exported. This document
specifies the folder layout, the identity file `pwpack.json`, how a path in the
folder becomes an atom, and the archive rules that make the same folder produce
the same bytes everywhere.

Schema: [`schemas/pwpack-format.schema.json`](schemas/pwpack-format.schema.json)
(for `pwpack.json`; generated from the reference schema `PwpackIdentitySchema`).

## 1. Folder layout

```text
<name>/
├── pwpack.json                     identity (REQUIRED)
├── app/                            the app's own composition (only in an app)
│   ├── plan.json                   how the app was planned          → plan.md
│   ├── definitions/<key>.json      appearance · navigation · connections · entities · auth → definitions.md
│   ├── surfaces/<key>.receipt.json one per page; a folder nests keys (§2.5) → receipt.md
│   ├── layout.receipt.json         the layout every page is drawn in (OPTIONAL) → receipt.md §4
│   ├── surfaces/<key>.<lang>.receipt.json a page's receipt for one locale (OPTIONAL) → envelope.md §2.3
│   ├── messages/<lang>.json        the words of one locale, with locales → envelope.md §2.3
│   ├── media/<key>.json            media declarations (no bytes)   → §1.3
│   ├── content/<typeId>.json       records the app ships (published) → data-protocol §6
│   ├── data/<typeId>.json          development records (never published) → data-protocol §6
│   ├── host.mjs                    the app's host hook (OPTIONAL, since engine 5.0.1) → pwapp-format §2.8
│   └── unmet.json                  needs the producer could not meet, when any
├── public/                         files served as they are at the app's root (only in an app, when any) → §1.4
├── media/                          content files: images, video, fonts (only when any)
│   ├── <name>                      the bytes, one file per name
│   └── provenance.json             where each file came from, and its hash
└── atoms/                          reusable parts
    ├── blocks/<category>/<name>/   component.tsx + manifest.json   → block-manifest.md
    ├── capabilities/<name>/        handler.ts + manifest.json      → capability-manifest.md
    ├── connectors/<Name>.knowledge.json (+ <Name>.ts)              → connector-manifest.md
    ├── providers/<vendor>/entities/<entity>.knowledge.json (+ .ts)
    ├── appearance/<theme>/manifest.json                            → appearance.md
    ├── patterns/<name>.json                                        → pattern-format.md
    ├── icons/icons.json
    ├── auth/AuthProvider.tsx, auth/<method>.knowledge.json
    ├── surfaces/<group>/<name>.receipt.json   shared page recipes
    ├── lib/                        shared code, compiled as companions, never an atom
    └── test/                       the pack's own tests (OPTIONAL)
```

Rules:

1. The folder root is the archive root. A producer MUST NOT add a wrapping
   directory (`package/`, `src/`, `pack/`) above `pwpack.json`.
2. `pwpack.json` MUST be present at the root. A `package.json` is not an
   identity file; a reader MUST NOT treat it as one.
3. A folder whose `pwpack.json` has an `app` member is an **app**; without it,
   the folder is a **pack**. A pack MAY carry an `app/` folder (for example,
   showcase pages); it is read only when `app` is declared.
4. `app/` is a declaration: it is read when the folder is opened as an app and
   carries no compiled code. `atoms/` is read by an installer. Neither half
   reads the other's files by path.
5. Paths use `/` as separator, are relative to the root, and MUST NOT contain
   `..` segments, a leading `/`, a drive letter or a backslash, nor be longer
   than 1 024 bytes (UTF-8) or 64 segments. A reader MUST refuse a folder or
   archive that contains such a path.
6. File names are case-sensitive: `Hero.json` and `hero.json` are two
   paths. A producer SHOULD NOT write two paths that differ only in case or
   in Unicode normalisation (compared as the lower case of their NFC form):
   extracted onto a case-insensitive file system, one overwrites the other.
   A reader accepts them and warns (`CASE_CONFLICT`).
7. A path MUST NOT be both a file and a directory: `atoms/x` and
   `atoms/x/y` cannot both exist on disk, and extracting them clobbers one
   or fails. A reader MUST refuse an archive that holds such a pair
   (`PATH_CONFLICT`), and validation reports it as an error for a pack held
   in memory.
8. One name per concept: `media/` holds content files (images, video,
   fonts) and nothing else. `assets/` is not a pwpack folder; in a pwapp it
   names the runtime files (`assets/embed.js`, `assets/runner.js`,
   `assets/theme.css`, see [pwapp-format](pwapp-format.md)). A pack MUST
   NOT carry `app/assets/`; a reader does not read it and validation
   reports every file there as an error (`LEGACY_ASSETS_FOLDER`).

### 1.1 How a path becomes an atom

Every file under `atoms/` is classified by its path alone. The `atoms/` prefix
is a root, not part of the id. Since engine 5.0 nothing outside `atoms/` is an
atom: atom families at the root (the **rootless** layout of folders written
before `atoms/` existed, which a 4.x reader classified like `atoms/`) are
refused (`LAYOUT_ROOTLESS`, `LAYOUT_MIXED`).

| Path below `atoms/` | Kind | Atom id |
|---|---|---|
| `blocks/<p1>/…/<pn>/component.tsx` (at least two segments) | `block` | `<p1>.….<pn>` — e.g. `blocks/control/badge/component.tsx` → `control.badge` |
| `blocks/<p1>/…/<pn>/bundle.mjs` | `block` (precompiled) | same as above |
| `surfaces/<g1>/…/<name>.receipt.json` | `surface` | `<g1>.….<name>` |
| `capabilities/<name>/handler.ts` | `capability` | `platform/<name>` |
| `appearance/<p1>/…/manifest.json` | `ui-appearance` | `<p1>.…` |
| `patterns/<name>.json` (exactly two segments) | `pattern` ([pattern-format](pattern-format.md)) | `<name>` |
| `icons/…/icons.json` | `icon-set` | `icons` |
| `connectors/<Name>.knowledge.json` (exactly two segments) | `connector` | `<Name>` |
| `providers/<vendor>/entities/<entity>.knowledge.json` (exactly four segments) | `provider` | `<vendor>.<entity>` |
| `auth/AuthProvider.knowledge.json` or `auth/AuthProvider.tsx` | `auth-provider` | `auth` |
| `auth/<method>.knowledge.json` (exactly two segments) | `auth-provider` | `auth.<method>`, only when `<method>` is `password` (the one identity method, [definitions](definitions.md#authjson); `phiwebs` and `microsoft` were removed with engine 4.0, `google` and `github` with engine 4.1, and a path naming one is no longer an `auth-provider` atom) |

Everything else is **inert cargo**: it travels in the archive but is not an
atom. That includes a connector's or provider's engine source (`<Name>.ts`),
which is compiled from its knowledge file's sibling at publish time, and a
`blocks/<x>/README.md`.

`atoms/lib/…` is **shared code**: not atoms, but compiled
together with the atoms that import them. `app/…` is the app declaration.
`pwpack.json` at the root is the identity. A reader MUST derive atom ids
exactly as in the table; an id derived differently names an atom no consumer
can resolve.

When both `auth/AuthProvider.knowledge.json` and `auth/AuthProvider.tsx` are
present, they are one atom (`auth`) and the knowledge file is its manifest.

### 1.2 Pack content

A folder on disk is often an author's working copy, with tooling beside the
pack (`package.json`, `tsconfig.json`, `vitest.config.ts`, `scripts/`, a root
`test/`, version-control files). None of that is the pack. A reader computes
the **pack content** of a folder as exactly these files:

- `pwpack.json`, `LICENSE`, `NOTICE` and `README.md` at the root;
- every file under `app/`, `atoms/`, `media/` and `public/` (§1.4; since 1.2).

A root `test/` is not pack content; a pack that ships its tests keeps them in
`atoms/test/`. Since engine 5.0 root atom-family directories (`blocks/`,
`lib/`, …) are not pack content either; a 4.x reader counted them.

Everything else is dropped. The content hash (§3.3) is over the pack
content, so a pack read from its source folder and the same pack read from
its archive have the same identity. Validation still reports what it finds
outside the pack content (`UNKNOWN_TOP_LEVEL`), so an author sees it: a note,
since an author's tooling belongs beside the pack. A reader MAY report a name
one letter (or a case) from `app`, `atoms`, `media` or `public` as a warning
instead: most likely that folder mistyped, its content left out.

A Markdown file directly in `atoms/` or directly in an atom-family directory
(`atoms/README.md`, `atoms/blocks/README.md`)
is documentation: pack content, not an atom, and not an unknown family
(`DOC_FILE`, info).

### 1.3 Media

Three places, one concept each:

| Path | What it is |
|---|---|
| `app/media/<key>.json` | One **media declaration**: which image or file the app needs and which page slots its address goes into. No bytes. Schema: [`schemas/pwpack-format.media-declaration.schema.json`](schemas/pwpack-format.media-declaration.schema.json). |
| `media/<name>` | The **bytes** a pack carries — generated, uploaded (a brief's attachments are uploads) or shipped with the pack. |
| `media/provenance.json` | One entry per file under `media/`: `{ path, hash, source, createdAt, model?, license?, origin? }` — where the bytes came from and their `sha256:` hash. `source` is `generated` (produced by a model), `uploaded` (added by a person; bytes a brief supplied are `uploaded`) or `provided` (shipped with a pack or supplied by the host). |

A declaration is
`{ kind: "image" | "file", purpose?, origin?, slots?: [{ surfaceKey, blockId, prop }], status?, url?, decorative?, file? }`:

- `key` is the declaration's file name without `.json`; it is how
  `app/plan.json` `media[]` and a pwapp's `publish.json` `media[]` name it.
- `origin` says where the asset came from: `uploaded` (added by a person,
  including a brief's attachments), `generated`, `library`, `placeholder`,
  `provided` (shipped with a pack or supplied by the host). The vocabulary
  is open; a reader accepts any non-empty string.
- `file`, when present, is the bytes' path **from the pack root** —
  `media/<name>`, e.g. `"media/logo.svg"`, the same form as
  `media/provenance.json` `items[].path`. It names one file directly in
  `media/` (font files sit in `media/fonts/` and are named by the theme's
  `fonts`, not by a declaration): no sub-directory, no `.` or `..` name, no backslash, and never
  `media/provenance.json`.
- `url` is the asset's address once it has one; a host that produces or
  receives the asset writes that address into the declared `slots` (a value
  a person put in a slot is never replaced, [plan §2](plan.md#2-media-needs)).

Rules:

1. A declaration that names a `file` MUST have its bytes at that path
   (`MEDIA_FILE_MISSING`), and `media/provenance.json` MUST list that path
   (`MEDIA_FILE_UNRECORDED`). Both are errors.
2. Every file under `media/` SHOULD be listed in `media/provenance.json`
   (`MEDIA_UNDECLARED`, warning) — a font file too, with its `license`; a
   licence text under `media/fonts/` (`media/fonts/*.txt`) needs no entry and
   is never `MEDIA_UNDECLARED` — and its recorded hash SHOULD match its bytes
   (`MEDIA_HASH_MISMATCH`, warning). A provenance record that does not parse
   or breaks its schema is an error (`MEDIA_PROVENANCE_INVALID`), and so is
   one naming a file the pack lacks (`MEDIA_PROVENANCE_PATH_MISSING`).
3. A declaration that parses as JSON but breaks its schema, or names more
   than 1 000 `slots`, is an error (`MEDIA_DECLARATION_INVALID`) and is not
   read. Anything under `app/media/`
   that is not a `<key>.json` directly in it is a warning
   (`APP_UNEXPECTED_FILE`): bytes belong in `media/`.
4. A pack MUST NOT carry `app/assets/` (§1 rule 8, `LEGACY_ASSETS_FOLDER`).
5. An SVG under `media/` is served as the app's own file, which a browser
   runs as a document when it is opened directly: it MUST pass the **SVG
   screen** below, else it is an error (`MEDIA_SVG_UNSAFE`). A tool that adds
   an SVG to the app refuses one that fails, and never rewrites it.

**The SVG screen.** Whether an SVG is a plain picture is decided by a strict
parse and an allowlist, never by searching its text. A file passes only when
it parses as XML whose root is `<svg>`, and holds none of:

- a DOCTYPE (and with it every ENTITY), a processing instruction other than
  the leading `<?xml …?>` declaration, or a reference other than `&amp;`,
  `&lt;`, `&gt;`, `&quot;`, `&apos;` and numeric ones (decoded before any
  check);
- an XML declaration whose `encoding` is other than UTF-8, ASCII or a
  single-byte ISO-8859 or windows-125x one, or a control character other than
  tab, line feed and carriage return: the screen reads the file as UTF-8, and
  in another encoding a browser finds its tags in other places;
- an element outside the allowlist — `svg`, `g`, `defs`, `symbol`, `use`,
  `a`, `switch`, `title`, `desc`, `metadata`, `style`, the shapes (`path`,
  `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`), text (`text`,
  `tspan`, `textPath`), paint servers and masks (`linearGradient`,
  `radialGradient`, `stop`, `pattern`, `clipPath`, `mask`, `marker`),
  `filter` and the `fe*` primitives other than `feImage`, and `animate`,
  `animateTransform`, `animateMotion`, `set`, `mpath` — so never `script`,
  `foreignObject`, `image`, `feImage` or `iframe`; nor any element with a
  namespace prefix;
- a namespace declaration other than the SVG namespace as the default and
  the XLink namespace as `xmlns:xlink`;
- an attribute whose name starts with `on`, a prefixed attribute other than
  `xlink:href`, `xml:space` and `xml:lang`, or a name that is not letters,
  digits and `-`;
- an `href` / `xlink:href` that is not a fragment of the same document
  (`#id`), and an `animate`, `set`, `animateTransform` or `animateMotion`
  whose `attributeName` is an `href` or an `on…` attribute;
- in **any attribute value** (a presentation attribute is CSS) and in a
  whole `<style>` element's text: a backslash (a CSS escape can spell
  anything), a comment, `@import`, a `url(…)` other than `url(#id)`, or a
  function that loads something — `image-set(`, `image(`, `cross-fade(`,
  `src(`, `element(`, `expression(`, `attr(`; in a `style` attribute or
  element also a quoted string, `-moz-binding`, `behavior` and
  `javascript:`; and anywhere a `javascript:` URL;
- an element inside `<style>` (a style holds text only);
- anything that does not parse: an unclosed tag, a stray `<`, mismatched
  tags, a duplicate attribute, text outside the root.

A file an editor wrote with its own namespaces is refused too; an SVG
optimiser writes the plain picture the screen accepts. The same screen
judges an SVG under `public/` (§1.4).

The same records appear in `app/plan.json` `media[]` (see [plan](plan.md)).
When a pwapp is built, the bytes are served at `pwpack/media/<name>`
([pwapp-format §1](pwapp-format.md#1-the-served-folder)).

### 1.4 Public files

`public/` holds files an app serves exactly as they are, at the root of the
published app: a favicon, a site-verification file, `.well-known/…`, a PDF a
page links to. `public/<path>` is served at `<path>` (`public/favicon.ico` →
`favicon.ico`, `public/.well-known/security.txt` → `.well-known/security.txt`);
a producer copies the bytes unchanged, never compiles, rewrites or renames
them, and keeps sub-folders. A pack that is not an app carries no `public/`
of use: it is pack content (§1.2) but no reader serves it.

A public file MUST NOT land on a path the build writes itself. These are
**reserved**, and a public file at one of them is an error
(`APP_PUBLIC_RESERVED`) — never a silent overwrite either way:

- `index.html`, `404.html`, `_headers`, `_redirects`, `robots.txt`,
  `sitemap.xml`, `llms.txt`, `llms-full.txt`;
- anything under `assets/`, `shims/`, `blocks/`, `engines/` and `pwpack/`
  ([pwapp-format §1](pwapp-format.md#1-the-served-folder));
- `<key>/index.html` for every page key of the app: the page's own document
  under path routing ([pwapp-format §1.1](pwapp-format.md#11-documents)),
  reserved under hash routing too, so that changing the routing never
  breaks the app;
- in an app with `locales`, anything under a non-default locale's prefix
  (`de/…`, [envelope §2.3](envelope.md#23-locales)): that folder is the
  locale's site.

The comparison is exact (case-sensitive, as paths are, §1 rule 6). A public
file beside a page's document (`public/docs/diagram.svg` for a page `docs`)
is not reserved.

**No script.** Script code enters an app only through its blocks, which are
compiled and pinned by hash ([pwapp-format §5](pwapp-format.md#5-integrity)).
A public file is static, and these are an error (`APP_PUBLIC_SCRIPT`):

- a file named `*.js`, `*.mjs`, `*.cjs` or `*.wasm` (compared in lower case);
- a markup file — `*.html`, `*.htm`, `*.xhtml`, `*.xml` — that
  holds a `script` element (with any namespace prefix), an attribute whose
  name starts with `on` (`onload`, `onclick`) and has a value, a `srcdoc`
  attribute, or a `javascript:` URL, each compared in lower case and an
  attribute's value with its character references decoded. Every `<` that can
  start a tag is read as one, inside a comment or an attribute too;
- a markup file whose tags cannot be told from its text alone: UTF-16, a
  control character other than white space, an `<!ENTITY` or `<!ATTLIST`
  declaration, an `<?xml-stylesheet` instruction, or `<` nested inside tags
  so often that reading them all is not linear in the file's size;
- an SVG (`*.svg`) that fails the SVG screen (§1.3): reported here as
  `APP_PUBLIC_SCRIPT`, as the reference reader does.

A static HTML file — a site-verification file, a plain document — is
allowed. A producer MAY be
stricter, and a host screens what it serves as it does block code
([hosting-security §4](hosting-security.md#4-screening-is-hygiene-not-a-boundary)).

## 2. `pwpack.json`

```json
{
  "id": "@pwpack/example/bakery",
  "version": "0.3.0",
  "formatVersion": "1.3",
  "name": "Acme Bakery",
  "description": "A bakery's site: menu, opening hours and a contact form.",
  "category": "marketing",
  "runtime": "5",
  "tokens": ["--pw-color-primary-ink", "--pw-color-surface"],
  "license": { "fork": true, "redistribute": false },
  "app": { "entry": "home", "surfaceOrder": ["home", "menu", "contact"] },
  "packs": [{ "id": "@pwpack/example/cards", "version": "1.2.0", "hash": "sha256:9f2c…" }]
}
```

| Member | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | The pack's id. A published pack's id is `@pwpack/<publisher>/<name>`. |
| `version` | string | yes | The pack's own semantic version. |
| `formatVersion` | `"MAJOR.MINOR"` | yes (since engine 5.0) | Version of this format (folder layout and `pwpack.json`). This document is `1.3` (§2.4). Engine 5.0 reads `1.3` and every later `1.x` and refuses anything else, absent included (`FORMAT_VERSION_UNSUPPORTED`). For a 4.x reader, absent meant the **pre-versioned layout**, not "latest". |
| `name` | non-empty string | no | The pack's display name, e.g. `"PhiWebs Foundation"`. Absent: a host shows the `id`. Since 1.1. |
| `description` | string | no | One or two sentences on what the pack is for. Since 1.1. |
| `category` | one of seven words | no | What the pack is, by the knowledge it carries: `foundation` (the primitive blocks every app stands on), `widgets` (richer functional components), `themes` (visual identity), `patterns` (how blocks compose; used while an app is made, not at runtime), `connectors` (links to outside systems), `capabilities` (functions an app calls: actions, expression helpers), `solutions` (a ready answer to one business need). A pack may hold atoms of several kinds; its category says what it is for. Any other value is invalid since engine 5.0 (a 4.x reader took any lowercase slug). Since 1.1. |
| `runtime` | `"MAJOR"` or `"MAJOR.MINOR"` | yes (since engine 5.0) | The **runtime contract** the pack binds to: the block, receipt, connector and runtime API surface it relies on, as the `MAJOR.MINOR` of the engine's runtime package (`"4"`, `"4.2"`). `"4"` says: any engine whose contract has major 4. `"4.2"` also says: a minor of at least 2, because the pack uses something 4.2 added. Digits only, no leading zeros, no range syntax (`"four"`, `"4.x"`, `"^4"`, `"4.2.1"` and a number are invalid). A tool that runs or builds the folder MUST refuse one whose `runtime` its engine does not implement (§2.6; validation: `RUNTIME_UNSUPPORTED`; the reference CLI also: `RUNTIME_CONTRACT_EXCLUDED`, an error in `pwf validate` and `pwf build`, for the app and every pack it pins). Absent: a 4.x engine judged the pack by `engines.pwfabric`; engine 5.0 refuses it (`RUNTIME_UNSUPPORTED`). Engine 5.0's contract is `"5.0"`. Since 1.3. |
| `engines.pwfabric` | semver range | no | Engine releases the pack runs on; the older way to state compatibility, read by a 4.x engine for a pack with no `runtime` and **ignored when `runtime` is present** (§2.6). Since engine 5.0 `runtime` is required, so the range never decides. Absent: no constraint is stated. A tool that runs or builds a folder judged by this range MUST refuse one whose range excludes the engine it runs (the reference CLI: `ENGINE_RANGE_EXCLUDED`, an error in `pwf validate` and `pwf build`, for the app and every pack it pins). A prerelease of the engine (`3.0.0-rc.1`) is judged as the release it leads to. |
| `requires` | array | no | Packs this one stands on. Each entry is `{ "id", "range" }`: `id` a bare pack name (`records`) or a scoped id (`@pwpack/records`, `@pwfabric/foundation`), `range` a semver range. A bare pack name is accepted for older files; producers SHOULD write the object form. |
| `tokens` | string[] | no | CSS custom properties the pack's blocks read from the host theme, each `^--[a-z0-9-]+$`, e.g. `["--pw-color-primary-ink"]`. List only those whose absence would be wrong, not ones the pack defines itself. An installer MAY check that the host theme provides them. Since 1.1. |
| `license` | `{ fork, redistribute }` | no | What the publisher allows: `fork` — copy an atom into another pack and change it; `redistribute` — publish that fork. Absent is **not** "both false": the consumer applies its own default. |
| `app` | `{ entry, surfaceOrder, notFound?, signIn? }` | no | Present only in an app. `entry` is the key of the entry page; `surfaceOrder` lists every page key in navigation order, each naming `app/surfaces/<key>.receipt.json` — a key may be nested, `docs/intro` naming `app/surfaces/docs/intro.receipt.json` (§2.5). `notFound` is the key of the app's own not-found page ([envelope §3](envelope.md#3-routing-and-links)): a receipt at `app/surfaces/<key>.receipt.json` that is not a route, so it is not in `surfaceOrder`. `signIn` is the key of the app's own sign-in screen ([session-protocol §5](session-protocol.md#5-the-gate)), not a route either. |
| `packs` | `{ id, version, hash }[]` | no | Declared pins: the exact pack builds this folder was made against. `hash` is the content hash of that build's `.pwpack`. An installer treats the list as an instruction to make those builds available. A tool that validates or builds the folder and does not have a pinned build at hand reports an error, the same for both (the reference CLI: `PIN_NOT_CACHED`, in `pwf validate` and `pwf build`; `pwf add` fetches it). |

Rules:

1. A reader MUST ignore members it does not know (a document written against a
   newer minor still reads), and SHOULD compare `formatVersion` to know whether
   it has understood everything.
2. A reader MUST NOT treat an absent `license` as a refusal or a grant.
3. A producer MUST list `app.entry` in `app.surfaceOrder`. A reader
   tolerates an entry missing from the order: the app still opens on its
   entry page, and validation warns (`APP_ENTRY_NOT_IN_ORDER`). A build does
   not write such an app, so the reference CLI refuses it when it validates and
   when it builds (`ENTRY_NOT_A_PAGE`, an error). `app.entry`
   and every key in `app.surfaceOrder` MUST have a receipt at
   `app/surfaces/<key>.receipt.json`; a missing one is an error
   (`APP_SURFACE_MISSING`). The order is the page list: a receipt whose key is
   neither `app.entry` nor in `app.surfaceOrder` nor `app.notFound` nor
   `app.signIn` is not served, and validation warns
   (`APP_SURFACE_NOT_SERVED`). `app.notFound` MUST have a receipt
   (`APP_SURFACE_MISSING`) and SHOULD NOT be in `app.surfaceOrder`
   (`APP_NOT_FOUND_IS_A_ROUTE`): a route's address answers "found".
   `app.signIn` MUST have a receipt too and SHOULD NOT be in
   `app.surfaceOrder` (`APP_SIGN_IN_IS_A_ROUTE`): it is drawn where it is
   needed, not linked to.
4. Two versions are distinct: `version` is the pack's; `formatVersion` is this
   format's; `runtime` (or, for older packs, `engines.pwfabric`) is the engine's.
   Changing one never implies changing another.
5. `name`, `description` and `category` describe the pack; they change
   nothing about how it is read, installed or run. `category`, when present,
   is one of the seven words above; a reader refuses any other value
   (`IDENTITY_INVALID`, since engine 5.0).

### 2.1 Rules beyond the schema

- `runtime` MUST match `^(0|[1-9]\d*)(\.(0|[1-9]\d*))?$`; the schema checks it.
- `engines.pwfabric` MUST be a valid semver range (`^2.0.0`, `~1.4`,
  `>=1.2.0 <3`, `1.x || 2.x`). The reference reader refuses an unparsable
  range; JSON Schema cannot check it.
- Rule 3 above (entry and pages exist) concerns other files and is checked by
  whoever opens the folder. So is the agreement of `app/plan.json` `surfaces`
  with `app` ([plan §3.1](plan.md#31-the-page-list)): `app.surfaceOrder` is
  the page list, and the plan's pages are derived from it.

### 2.2 Not the derived manifest

The list of atoms a pack contains, its content hash and its storage location
are **derived** from the folder (by the classification in §1.1 and by hashing
the archive). They MUST NOT be written into the folder by hand; a reader
computes them.

### 2.3 Two spellings of `requires`

Current packs write `requires` as pack ranges,
`[{ "id": "@pwpack/records", "range": "^2.0.0" }]` (see
`examples/pwpack-format/valid/requires-as-pack-ranges.json`). That is the
form producers SHOULD write. Some older files list bare pack names; readers
MUST accept both and treat a bare name as "any version".

### 2.4 Format versions

| `formatVersion` | What changed |
|---|---|
| `1.0` | The folder layout, `pwpack.json` (`id`, `version`, `formatVersion`, `engines`, `requires`, `license`, `app`, `packs`) and the archive. |
| `1.1` | Adds four optional `pwpack.json` members: `name`, `description`, `category` (a pack's own listing metadata, which used to live outside the format) and `tokens` (the host theme properties its blocks read). Nothing else changes. |

| `1.2` | Adds the app's `public/` folder (§1.4) to the folder layout and to the pack content (§1.2), and nested page keys (§2.5): `app/surfaces/<folder>/<key>.receipt.json` is the page `<folder>/<key>`; and, for an app with `locales`, `app/messages/<lang>.json` and `app/surfaces/<key>.<lang>.receipt.json`. |
| `1.3` | Adds one optional `pwpack.json` member, `runtime`: the runtime contract a pack binds to (§2.6). `engines.pwfabric` stays readable, and is ignored when `runtime` is present. Nothing else changes. |

1.1 is a minor version: a 1.0 reader reads a 1.1 file and ignores the new
members (rule 1). 1.2 is a minor version too, with one consequence a reader
of 1.1 cannot ignore: it leaves `public/` out of the pack content, so for a
folder that carries `public/` its content hash differs from a 1.2 reader's.
A producer that writes `public/` SHOULD write `"formatVersion": "1.2"`. A producer that writes any of them SHOULD write
`"formatVersion": "1.1"`; a reader accepts them under `1.0` too.

1.3 is a minor version: a 1.2 reader reads a 1.3 file and ignores `runtime`
(rule 1), judging the pack by `engines.pwfabric` if it has one. Adding it
changes no file and no hash, so a producer that writes `runtime` SHOULD write
`"formatVersion": "1.3"`, and a 4.x reader accepts it under any 1.x. Since
engine 5.0 a reader requires both: `formatVersion` `1.3` or later and
`runtime`.

### 2.5 Page keys

A page key is one or more **segments** joined by `/`; a segment is
lower-case `a-z0-9` words joined by `-` or `.` (`home`, `opening-hours`,
`v2.1`). A key with a folder names the receipt in that folder:

| Key | Receipt |
|---|---|
| `home` | `app/surfaces/home.receipt.json` |
| `docs/intro` | `app/surfaces/docs/intro.receipt.json` |
| `docs/api/errors` | `app/surfaces/docs/api/errors.receipt.json` |

The key is the receipt's path below `app/surfaces/` without
`.receipt.json`, and it is the page's address: `#/docs/intro` under hash
routing, `<base>docs/intro/` under path routing
([envelope §3](envelope.md#3-routing-and-links)). A folder is not a page:
`docs/intro` needs no page `docs`, and a page `docs` (`app/surfaces/docs.receipt.json`)
and pages under `app/surfaces/docs/` live side by side. Every rule that
names a key — `app.entry`, `app.surfaceOrder`, `app.notFound`, `app.signIn`,
the plan's `surfaces[].key`, `linksTo`, media slots' `surfaceKey` — takes a
nested key as written. A key with an empty segment, a leading or trailing
`/`, or a `.` or `..` segment names no receipt and is refused
(`APP_SURFACE_MISSING`: there is no such file to find).

### 2.6 The runtime contract

A pack declares what it needs from the engine as a **runtime contract**, not
as a range of engine versions. The engine implements one runtime contract,
`MAJOR.MINOR`: the major changes when the block, receipt, connector or runtime
API surface changes in a way that can break a pack, the minor when something
is added. Engine releases that do not touch that surface (a command-line or
pack-library change, say) do not move it, so they cannot put a pack out of
range.

A pack **fits** an engine when:

1. the pack's major equals the engine's major, and
2. the engine's minor is at least the pack's minor (a `runtime` of `"4"` names
   no minor and needs none).

| Pack `runtime` | Engine contract | Fits |
|---|---|---|
| `"4"` | `4.0`, `4.2`, `4.17` | yes |
| `"4.2"` | `4.2`, `4.3` | yes |
| `"4.2"` | `4.1` | no: the engine is older than the feature |
| `"4"`, `"4.2"` | `5.0` | no: another major |
| `"5"` | `4.9` | no: another major |

`runtime` decides. `engines.pwfabric`, if also written, is ignored; a reader
SHOULD say so (the reference CLI: `ENGINES_IGNORED`, info). Since engine 5.0 a
pack without `runtime` is refused (`RUNTIME_UNSUPPORTED`). A 4.x reader judged
such a pack by `engines.pwfabric`, and a pack with neither not at all.

A pack that uses a feature added in a minor SHOULD write that minor
(`"runtime": "5.1"`); one that does not SHOULD write the major only, so it
fits every engine of the major.

## 3. The `.pwpack` archive

The `.pwpack` is the folder packed so that the same folder always yields the
same bytes — the property that lets one hash identify a pack build whoever
produced it. It is named `<name>-<version>.pwpack`.

A `.pwpack` MUST be:

1. a **gzip**-compressed **tar** archive in the **ustar** format;
2. **rootless**: entry names are the folder-relative paths of §1, with no
   leading `./`, no `package/` or other prefix;
3. complete: one entry per file of the pack content (§1.2). A producer
   SHOULD write the pack content and nothing else; a reader ignores anything
   outside it when it computes the content hash;
4. **sorted**: entries in ascending byte order of their UTF-8 path;
5. **timeless and ownerless**: every entry carries the same fixed modification
   time, the same fixed file mode, and the same fixed owner and group ids and
   names, whatever the producing machine's clock, umask or user;
6. compressed with a gzip header whose **modification time is 0** and which
   carries no original file name.

### 3.1 Archive constants

A producer MUST write exactly the following. With them, rules 1–6 above are
checkable byte for byte up to the compressor (see §3.3).

**Entries**

| Constant | Value |
|---|---|
| Entries written | one per file, **plus one per directory** implied by a file path (`atoms/`, `atoms/blocks/`, …). No entry for the root itself. Nothing else: no links, devices, FIFOs, global PAX headers or GNU records. |
| Entry name | the path of §1 for a file; the path followed by `/` for a directory (`atoms/blocks/`). UTF-8, no `./`, no wrapper. |
| Order | all entry names (files and directories together) in ascending order of their UTF-8 bytes, compared byte by byte, a proper prefix first. A directory (`a/`) therefore precedes everything inside it. Not locale order: `Zeta.json` < `alpha.json` < `éclair.json`. |
| Type flag | `0` for a file, `5` for a directory. |
| Mode | `0000644` for a file, `0000755` for a directory (no executable bit is carried for files). |
| uid / gid | `0` / `0`. |
| uname / gname | empty (all NUL). |
| mtime | `0` (1970-01-01T00:00:00Z). |
| devmajor / devminor | `0` / `0`. |
| linkname | empty (all NUL). |
| Magic / version | `ustar\0` / `00` (POSIX ustar). |
| Size of a directory | `0`. |
| File data | the file's bytes exactly as they are in the folder: no line-ending, encoding or Unicode normalisation. A file with CRLF line endings keeps them. |

**Header encoding.** Numeric fields are zero-padded octal ASCII filling the
field minus one byte, followed by one NUL: mode, uid, gid, devmajor and
devminor as 7 digits + NUL; size and mtime as 11 digits + NUL. The checksum
is the unsigned byte sum of the header with the checksum field read as eight
spaces, written as 6 octal digits, NUL, space. Unused bytes are NUL.

**Long names.** A name that fits the 100-byte `name` field is written there
with an empty `prefix`. Otherwise the producer splits it at a `/` into
`prefix` (≤ 155 bytes) and `name` (≤ 100 bytes, non-empty), choosing the
**longest prefix that fits**. When no split fits, the entry is preceded by a
PAX extended header: type `x`, name `PaxHeader`, mode `0000644`, every other
field as above, whose data is the single record `<len> path=<full name>\n`
(`<len>` is the decimal byte length of the whole record, itself included),
padded to 512 bytes. The entry's own `name` field then holds the first 100
bytes of the full name (cut at a UTF-8 character boundary) and its `prefix` is
empty. No other PAX record is written.

**End of archive.** Each entry's data is padded with NUL to a multiple of 512
bytes. The archive ends with two 512-byte blocks of zeros and nothing after
them (no padding to a record size).

**Compression.** The tar is compressed as one gzip member (RFC 1952) with
DEFLATE at compression **level 9**, default strategy, a 32 KiB window
(windowBits 15) and memLevel 8. The header
carries **MTIME 0**, no FNAME, FCOMMENT, FEXTRA or FHCRC, and the **OS byte
3 (Unix)** whatever platform produced it.

**File name.** `<name>-<version>.pwpack`.

### 3.2 Reading an archive

A reader accepts a gzip-compressed tar (the normal case) and, for older
producers, a bare uncompressed tar. It tolerates what existing producers
emit: a `package/` wrapper on **every** file member (removed; a wrapper on
only some members is kept as an ordinary directory), `./` prefixes, explicit
directory entries (ignored except for the path check), ustar `prefix` names,
PAX `path` records, GNU long-name records, the old GNU magic (`ustar  `,
whose prefix bytes are not a prefix), any mode and any mtime.

A reader:

- MUST refuse an archive with a member — file or directory — whose name,
  after the `prefix`, PAX or GNU long name is applied, violates §1 rule 5;
- MUST refuse link members (symbolic and hard), devices, FIFOs and every other
  member that is neither a file nor a directory;
- MUST refuse an archive that names the same path twice (after unwrapping);
- MUST refuse an archive in which a path is both a file and a directory —
  the directory of another file or an explicit directory member (§1 rule 7);
- MUST refuse a malformed stream: not gzip and not tar, a corrupt gzip stream,
  a header checksum that matches neither the unsigned nor the signed sum, a
  numeric field that is not octal, a member truncated by the end of the stream;
- MUST refuse an archive without `pwpack.json` at its root (reported by
  validation, after the archive has been opened);
- MUST enforce size limits, and SHOULD verify the content hash (§3.3) against
  the pin or listing that named the archive before installing anything from
  it.

**Limits.** The reference reader's defaults, which the limit fixtures assume,
are: 64 MiB of archive as given, 128 MiB of tar after decompression (the
decompression-bomb ceiling), 5 000 members (files, directories and links
together), 20 MiB per file and 50 MiB of file data in total. A PAX `path`
record or GNU long name over 4 096 bytes is refused as it is read
(`UNSAFE_PATH`), before §1 rule 5 is applied to the name. Validation also
refuses a `pwpack.json` over 256 KiB (`IDENTITY_INVALID`), a
`media/provenance.json` with more than 10 000 entries
(`MEDIA_PROVENANCE_INVALID`) and a block with more than 1 000 origins for one
directive (`BLOCK_ORIGIN_INVALID`). A size field in
base-256 encoding is beyond every limit. A reader MUST open every archive
within these limits; it MAY be configured with lower ones, and then its own
limit fixtures differ.

### 3.3 Content hash

The identity of a pack build is its **content hash**, computed from the
folder — never from the archive bytes:

1. For every file of the pack content (§1.2), take its path (§1, UTF-8) and
   the lower-case hexadecimal SHA-256 of its bytes. Files outside the pack
   content do not contribute.
2. Form one line per file: `<path>` `\0` (one NUL byte) `<sha256 hex>` `\n`.
3. Sort the lines by the UTF-8 bytes of the path (the order of §3.1).
4. The content hash is `sha256:` followed by the lower-case hexadecimal
   SHA-256 of the concatenated lines.

Directories do not contribute; an empty pack hashes the empty string. The
textual form is always `sha256:<64 hex>`; where a pin (`packs[].hash`) or a
listing names a pack build, it carries this value.

The content hash depends only on the paths and bytes of the pack content, so
the same pack has the same content hash whether it was read from its source
folder (with its tooling) or from any archive layout §3.2 accepts. The SHA-256 of the `.pwpack` bytes is **not** the identity: two
conforming producers whose DEFLATE implementations differ (zlib builds and
versions are free to choose different matches at the same level) write
different compressed bytes for the same tar. A reader MUST NOT reject an
archive because its own re-packing compresses differently. Some existing
producers record the SHA-256 of the archive bytes as a listing's
`contentHash`; that value identifies one file, not the pack build.

## Conformance

- `examples/pwpack-format/valid/*.json` and `invalid/*.json` — `pwpack.json`
  documents, checked against the JSON Schema and the reference schema.
- `fixtures/pwpack/<case>/` — a pwpack folder (`input/`) and what a
  conforming implementation answers for it (`expected.json`): whether it is
  valid, the codes below, its content hash (§3.3), its atoms (§1.1) and,
  informatively, the SHA-256 of the reference archive. See
  [fixtures/README.md](fixtures/README.md).
- `fixtures/pwpack-archives/<case>.pwpack.b64` — archives a conforming
  producer never writes (hostile names, links, malformed streams, crossed
  limits) and layouts older producers do write, base64-encoded so that no
  hostile path ever exists as a file; `<case>.expected.json` gives the
  verdict.
- `roundtrip/<app>/` — whole apps, for the round-trip rule of
  [roundtrip/README.md](roundtrip/README.md).
- `test/fixtures.test.mjs` checks every content hash with nothing but the
  spec; an implementation is checked against the verdicts by a runner that
  drives it through a small adapter (fixtures/README.md).

A producer conforms to §3.1 when its archive of a fixture folder reads back to
the same content hash and, given a DEFLATE implementation that compresses the
same input to the same bytes, is byte-identical to the reference archive.

### Codes

A reader reports what it finds with these codes. The fixtures name them, so
two implementations can be compared case by case; an implementation MAY use
its own messages, and MAY report more than one finding for a case, but the
set of codes per severity is what conforms.

**Read codes** — the folder or archive cannot be opened at all. The first
problem met is reported and nothing is returned.

| Code | Meaning |
|---|---|
| `UNSAFE_PATH` | A member or file name violates §1 rule 5. |
| `LINK_ENTRY` | A symbolic or hard link (archive member, or a link in a folder on disk). |
| `UNSUPPORTED_ENTRY` | A device, FIFO or other member that is neither a file nor a directory. |
| `DUPLICATE_ENTRY` | The same path twice (after unwrapping). |
| `PATH_CONFLICT` | A path that is both a file and a directory (§1 rule 7). |
| `GZIP_INVALID` | Neither gzip nor tar, or a corrupt gzip stream. |
| `TAR_INVALID` | Bad header checksum, non-octal numeric field, truncated member, malformed PAX record. |
| `ENTRY_TOO_LARGE` | One file over the per-file limit, or a base-256 size field. |
| `TOO_MANY_ENTRIES` | More members than the limit. |
| `PACK_TOO_LARGE` | The archive, the decompressed tar or the sum of file sizes over its limit. |
| `NOT_A_DIRECTORY` | The folder to read does not exist or is not a directory. |

**Validation codes** — the pack was opened; these describe its content. Only
an `error` makes the pack invalid.

| Code | Severity | Meaning |
|---|---|---|
| `UNSAFE_PATH` | error | A path in an in-memory pack violates §1 rule 5. |
| `PATH_CONFLICT` | error | A path in an in-memory pack is both a file and a directory (§1 rule 7). |
| `IDENTITY_MISSING` | error | No `pwpack.json` at the root. |
| `IDENTITY_INVALID` | error | `pwpack.json` is not JSON, or breaks its schema (§2, §2.1). |
| `APP_SURFACE_MISSING` | error | `app.entry`, an `app.surfaceOrder` key, `app.notFound` or `app.signIn` has no `app/surfaces/<key>.receipt.json`. |
| `APP_PLAN_SURFACE_MISMATCH` | error | `app/plan.json` carries `surfaces` that disagree with `app`: compared with `app.entry` and `app.surfaceOrder` only: a page of `app.surfaceOrder` it does not list, an `applied` entry for a key that is neither (an entry for `app.notFound` or `app.signIn` is optional and accepted, `applied` included), or `isEntry` on a page other than `app.entry` ([plan §3.1](plan.md#31-the-page-list)). |
| `APP_LAYOUT_INVALID` | error | `app/layout.receipt.json` carries a member that belongs to a page: `title`, `titleTemplate`, `description`, `appearance`, `layout`, `path` or `noindex` ([receipt §4](receipt.md#4-the-layout)). |
| `APP_LAYOUT_SLOT` | error | `app/layout.receipt.json` does not hold exactly one page slot (`{ "type": "pw:page" }`), or its slot carries more than `type` and `id`, or sits inside a repeat ([receipt §4](receipt.md#4-the-layout)). |
| `APP_PUBLIC_RESERVED` | error | A file under `public/` lands on a path the build writes itself: a fixed file of the served folder, one of its runtime folders, a page's `<key>/index.html`, or (with `locales`) anything under a non-default locale's prefix (§1.4). |
| `APP_PUBLIC_SCRIPT` | error | A file under `public/` is script: `*.js`, `*.mjs`, `*.cjs`, `*.wasm`, markup (`*.html`, `*.htm`, `*.xhtml`, `*.xml`) that holds script or cannot be read for it, or an SVG that fails the SVG screen (§1.4, §1.3). |
| `APP_LOCALES_INVALID` | error | `app/plan.json` `locales` / `defaultLocale` are not coherent: `defaultLocale` missing or not one of `locales`, two locales with one address prefix, a flat `messages` beside `locales`, or a `locale` other than `defaultLocale` ([envelope §2.3](envelope.md#23-locales)). |
| `APP_ADDRESS_CONFLICT` | error | In an app with `locales`, two pages share an address in one locale, a receipt's `path` equals another page's key or address, a key or segment path starts with a locale prefix, `path` names an undeclared locale or sits on the entry page, or a page key ends in `.<lang>` ([envelope §2.3](envelope.md#23-locales)). |
| `FONT_FILE_INVALID` | error | A file a theme's `fonts` names is missing, is not WOFF2 (its name does not end in `.woff2` or its bytes do not start with `wOF2`), or is larger than 500 KB ([appearance §3.3](appearance.md#33-fonts)). |
| `MEDIA_SVG_UNSAFE` | error | An SVG under `media/` fails the SVG screen (§1.3): a DOCTYPE or entity, an element or attribute outside the allowlist, an event attribute, a link or `url()` outside the file, loading CSS, or markup that does not parse. |
| `DUPLICATE_ATOM` | error | Two different directories yield the same `kind:id` (§1.1), e.g. `atoms/blocks/a/b.c/` and `atoms/blocks/a.b/c/`. |
| `JSON_INVALID` | error | A `.json` file under `app/` does not parse. |
| `APP_CONTENT_UNDECLARED` | error | `app/content/<typeId>.json` names no entity of `app/definitions/entities.json`. |
| `APP_CONTENT_INVALID` | error | `app/content/<typeId>.json` is not `{ "data": [ … ] }`. |
| `APP_CONTENT_ID` | error | A content record's `id` is missing, not a UUID, or repeated in its file. |
| `MEDIA_PROVENANCE_INVALID` | error | `media/provenance.json` does not parse or breaks its schema. |
| `MEDIA_PROVENANCE_PATH_MISSING` | error | `media/provenance.json` names a file the pack does not carry. |
| `MEDIA_DECLARATION_INVALID` | error | An `app/media/<key>.json` that parses but breaks its schema (§1.3 rule 3). |
| `MEDIA_FILE_MISSING` | error | A media declaration's `file` names bytes the pack does not carry (§1.3 rule 1). |
| `MEDIA_FILE_UNRECORDED` | error | A media declaration's `file` has no entry in `media/provenance.json` (§1.3 rule 1). Not reported when the record is itself invalid. |
| `LEGACY_ASSETS_FOLDER` | error | A file under `app/assets/`, which is not part of the format and is not read (§1 rule 8). Declarations go in `app/media/`, bytes in `media/`. |
| `JSON_INVALID` | warning | Any other `.json` file does not parse. |
| `CASE_CONFLICT` | warning | Two paths that differ only in case or Unicode normalisation (the lower case of their NFC form is equal), or a file and a directory that do; one is lost on a case-insensitive file system (§1 rule 6). |
| `UNKNOWN_TOP_LEVEL` | info | A top-level entry outside the pack content (§1.2), other than an authoring entry: root `*.md`, `*.mjs` and `*.cjs` files, `package.json`, `tsconfig.json`, and the folders `scripts/`, `server/`, `test/`, `tests/` and `node_modules/` (5.3; none of them is pack content). A name one letter from a pack folder is a warning (§1.2). |
| `UNKNOWN_ATOM_FAMILY` | warning | A directory under `atoms/` that is not a family of §1.1, or a file directly in `atoms/` that is not Markdown. |
| `LAYOUT_ROOTLESS` | error | Atom families at the root (the pre-`atoms/` layout). An error since engine 5.0; a 4.x reader warned. |
| `LAYOUT_MIXED` | error | `atoms/` and root atom families together. An error since engine 5.0; a 4.x reader warned. |
| `FORMAT_VERSION_UNSUPPORTED` | error | `formatVersion` is not one this reader takes: engine 5.0 reads `1.3` and every later `1.x`; an older `1.x`, a newer major or a malformed value is refused. (A 4.x reader warned `FORMAT_VERSION_NEWER` for a newer major.) |
| `RUNTIME_UNSUPPORTED` | error | `runtime` is absent, or names a contract this engine does not implement (engine 5.0: `"5"` or `"5.0"`). Since engine 5.0 a pack without `runtime` is refused; `engines.pwfabric` alone no longer authorizes a build. |
| `BLOCK_EVENT_INVALID` | error | A block manifest's `definition.events` is not a list of `{ name, description, payload? }` with unique `<namespace>:<name>` names (block-manifest.md). |
| `CAPABILITY_INVALID` | error | A capability manifest's `namespace` is not `^[a-z][a-z0-9_]{0,31}$`, a `helpers` or `actions` entry lacks a valid unique `name` or a `description`, or it declares neither (capability-module.md). |
| `CAPABILITY_NAMESPACE_DUPLICATE` | error | Two capability atoms of the folder claim one namespace. |
| `CAPABILITY_NOT_CALLABLE` | warning | A capability atom declares no `namespace`: no app can call it (the 4.x declaration form). |
| `APP_ENTRY_NOT_IN_ORDER` | warning | `app.entry` is not listed in `app.surfaceOrder`. §2 rule 3: a producer MUST list it; a reader tolerates it and still opens the app on its entry page. |
| `APP_SURFACE_DUPLICATE` | warning | `app.surfaceOrder` lists a key more than once. |
| `APP_SURFACE_NOT_SERVED` | warning | A receipt `app/surfaces/<key>.receipt.json` whose key is neither `app.entry`, nor in `app.surfaceOrder`, nor `app.notFound`: the app does not serve it (§2 rule 3). |
| `APP_NOT_FOUND_IS_A_ROUTE` | warning | `app.notFound` is also in `app.surfaceOrder` (§2 rule 3). |
| `APP_SIGN_IN_IS_A_ROUTE` | warning | `app.signIn` is also in `app.surfaceOrder` (§2 rule 3). |
| `APP_CONTENT_UNREADABLE` | warning | `app/content/<typeId>.json` fills a collection the access rules let nobody read except their `own` records: no visitor sees the content ([data-protocol §6.1](data-protocol.md#61-content)). |
| `APP_ACCESS_RULE` | warning | An `access.rules[]` entry in `app/definitions/auth.json` names no declared entity, a subject that is not `public`, `member` or one of `access.roles`, or a word that is not a verb; a rule with no verb grants nothing ([definitions, `access`](definitions.md#access)). |
| `APP_UNEXPECTED_FILE` | warning | A file under `app/surfaces/` (at any depth) that is not `<key>.receipt.json` (or `<key>.<lang>.receipt.json` for a declared locale) with each folder and the name a key segment (§2.5), a file under `app/messages/` that is not `<lang>.json` for a declared locale, or under `app/media/` or `app/content/` that is not `<key>.json`. |
| `MESSAGES_LOCALE_MISSING` | warning | A message id the default locale's catalogue sets is missing from another locale's `app/messages/<lang>.json`, or set there to `""` (untranslated): that locale falls back to the default's word ([envelope §2.3](envelope.md#23-locales)). |
| `FONT_FILES_MISSING` | warning | A family a typography token names first is neither a generic family nor in the theme's `fonts`: it is drawn in its fallback. Add its files under `media/fonts/` and list them in `fonts` ([appearance §3.3](appearance.md#33-fonts)). |
| `FONT_METRICS_UNREADABLE` | warning | A font file's metrics (units per em, ascender, descender, line gap, advance widths) cannot be read: its stand-in face is a plain `local()` font without overrides, and the text may move when the file arrives ([pwapp-format §2.3](pwapp-format.md#23-fonts)). |
| `MEDIA_HASH_MISMATCH` | warning | A media file's bytes disagree with the `sha256:` hash its provenance records. |
| `MEDIA_UNDECLARED` | warning | A file under `media/` without an entry in a valid `media/provenance.json`. Not reported when the record is itself invalid (`MEDIA_PROVENANCE_INVALID` covers it). |
| `DOC_FILE` | info | A Markdown file directly in `atoms/` or in an atom-family directory: documentation, not an atom (§1.2). |

**Build codes** — a build of an app judges the packs it pins
([hosting-security §7](hosting-security.md#7-which-code-runs)); since engine
5.0. They describe the build, not a pack's content, so no fixture names them.

| Code | Severity | Meaning |
|---|---|---|
| `PACK_PIN_MISMATCH` | error | The copy of a pinned pack the build reads does not have the content hash its pin names. |
| `PACK_NOT_APPROVED` | error | Under a strict operator policy, a pack whose digest is not listed and that has no `view/1` rendering for every block. |
| `PACK_VIEW_ONLY` | info | Under a strict operator policy, a pack whose digest is not listed, drawn from its `view/1` data only. |
| `TRUST_POLICY_INVALID` | error | The operator's trust list does not parse, or holds an entry that is not a pack digest. |
| `EXECUTION_BLOCKED` | error | The execution contract refuses a block or capability the app uses (the app's id, its pack id, version or atom id is not one it takes, or a capability of a pack drawn from `view/1` data). |
| `CAPABILITY_NAMESPACE_INVALID` | error | A capability atom of the app or a pinned pack names a namespace an app cannot write. |
| `CAPABILITY_NAMESPACE_DUPLICATE` | error | Two capability atoms among the app and its pinned packs claim one namespace. |
| `CAPABILITY_NOT_COMPILED` | error | The app uses a capability whose module did not compile. |

The atoms a fixture lists are `{ kind, id }` per §1.1, one per `kind:id`,
sorted by kind and then id in UTF-8 byte order.
