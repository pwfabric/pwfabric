---
status: draft
formatVersion: "1.0"
---

# The app folder and `app.json`

A [pwapp](pwapp-format.md) is an app a static host serves on its own: a shell
page, a runner, compiled blocks. An **app folder** is the other way an app
travels: the app **as data only**, for a **host** — a portal, a dashboard, a
console — that already carries the runner, the renderer and the blocks, and
shows several apps in one page. An app folder holds no script and no markup of
the app's own; the host's code runs it.

This document specifies the app folder, its `app.json`, the one check that
decides whether a host can open an app, the session a hosted app gets, how
apps link to each other, and the **edit policy** that lets a site's
maintainers change an app's files in a library without the app's author.

Schemas: [`schemas/app-manifest.schema.json`](schemas/app-manifest.schema.json)
(`app.json`) and [`schemas/edit-policy.schema.json`](schemas/edit-policy.schema.json)
(`app/definitions/edit-policy.json`); both hand-written from the reference
runner and contracts.

**Why draft.** One implementation writes and reads app folders. The status
moves to stable when a second host opens one. `app.json` carries `signature`
and `license` members that are reserved (§2).

## 1. The folder

```
<appId>/
  app.json                      what the app says about itself (§2)
  app.bundle.json               OPTIONAL: every file a host reads to open it, in one (§1.1)
  pwpack/
    project.json  …             the envelope's data files (envelope.md): definitions, receipts, words, media
    engines.json                declared connector engines, as data (§1.2)
```

`<appId>` is the folder's name and the app's identity in the host:
lower-case letters, digits and dashes, starting with a letter or a digit
(`^[a-z0-9][a-z0-9-]*$`). A host MUST refuse to open an id that is not that
before it reads anything.

The folder carries **no code**: no `.js`, `.mjs`, `.cjs`, `.html` or `.htm`
file, and no `blocks/`, `assets/` or `shims/` folder. The blocks and the
renderer are the host's. A producer MUST NOT write one; a reader MUST ignore
any it finds.

The reference command is `pwf build --out-app <folder>`: from a built app it
keeps `pwpack/**` (minus code) and writes `app.json`.

### 1.1 The bundle

`app.bundle.json` is `{ "v": 1, "hash": "<content hash>", "files": { "<path>":
<parsed JSON> } }`: the app's `app.json` and the files a host needs to draw the
first page, so one request opens the app. A host uses it only when `hash`
equals the `contentHash` of `app.json`; a bundle that disagrees is not used. A
browser copy of a bundle is keyed by library, app and content hash, so a
changed app is a new entry, and holds **definitions only: never a token and
never data**.

### 1.2 Engines

An app that reads an outside API names it through a connection whose engine is
a **declaration** ([connector-manifest §3](connector-manifest.md#3-the-engine-declaration)).
The folder lists the declarations in `pwpack/engines.json`, as data. An app
that carries a **compiled** engine (a module) cannot be an app folder: the
producer refuses it (`OUT_APP_BUNDLED_ENGINE`) and the author declares the
engine as data.

## 2. `app.json`

```json
{
  "id": "orders",
  "title": { "en": "Orders", "fr": "Commandes" },
  "description": { "en": "Open orders and their status" },
  "version": "1.2.0",
  "engine": "4.0.0",
  "entry": "home",
  "requires": {
    "identity": "oidc",
    "issuer": "https://login.example.com/tenant-1/v2.0",
    "scopes": ["Records.Read"],
    "resources": ["https://api.example.com"],
    "server": false
  },
  "blocks": ["content-list", "button"],
  "order": 1,
  "visible": true,
  "host": { "followTheme": true, "followLanguage": false },
  "audience": ["orders-admin"],
  "signature": null,
  "license": null
}
```

| Member | Required | Meaning |
|---|---|---|
| `id` | yes | The app's id (§1); a non-empty text. |
| `title` | yes | Text by locale tag (`{ "en": "Orders" }`); at least one non-empty text. |
| `description` | no | Text by locale tag. |
| `icon` | no | A text the host resolves (a name, or an address). |
| `version` | yes | The app's own version (`pwpack.json`). |
| `engine` | yes | The engine version the app was built with. A host that carries an older engine than the app's (by major and minor) cannot open it (§3). |
| `entry` | yes | The page the app opens on. |
| `requires` | yes | What the app needs of its host (§2.1). |
| `blocks` | yes | **Every block type the app uses** (a list of names): the host must carry them all. A producer writes the types found in the app's definitions and receipts, sorted. |
| `order`, `visible` | no | The card's place (ascending) and whether it shows. Display only: **not permission**. |
| `host` | no | What the app lets its host decide (§2.2). Default: nothing. |
| `audience` | no | Group keys: who sees the card (§2.3). Absent or empty: everyone. |
| `signature`, `license` | reserved | `null`. Reserved for a sealed signature and licence; a reader ignores them. |

The file is read **leniently** in what it adds (an unknown member is carried)
and **strictly** in what it needs: a reader refuses an `app.json` that has a
problem in the list below, naming every problem —

- `id`, `version`, `engine` or `entry` is not a non-empty text;
- `title` has no non-empty text;
- `requires.identity` is not `oidc`, `password` or `none`;
- `requires.scopes` or `requires.resources` is not a list of texts, or
  `requires.issuer` is not a text;
- `requires.scopes` is non-empty and `requires.resources` is empty or absent;
- `host` is not an object of booleans;
- `audience` is not a list of texts;
- `blocks` is not a list of texts.

### 2.1 `requires`

| Member | Meaning |
|---|---|
| `identity` | How the app signs people in: `oidc` (an external issuer, [definitions](definitions.md#authjson)), `password` (the app's own door) or `none` (nobody signs in). |
| `issuer` | For `oidc`: the issuer the app signs in at. A host signed in at **another** issuer asks for a separate sign-in. |
| `scopes` | The permissions the app reads with, as its issuer's API spells them (the declared scopes without `openid`, `profile`, `email` and `offline_access`). |
| `resources` | The API addresses a token may be handed out for. **REQUIRED when `scopes` is non-empty: there is no default resource.** |
| `server` | `true`: the app uses a connection with a secret key and so needs a server. |

An app that needs no sign-in has identity `none` and always opens in a hub.

### 2.2 `host`

`followTheme` — the host's light or dark is the app's, and the app hides its own
toggle. `followLanguage` — the host's language is the app's, and the app hides
its own language switch. The host's bell and account menu **always** replace the
app's.

### 2.3 `audience`

A person who holds **none** of the groups (compared without case) does not see
the card, and the app is **not opened by its address either**. It is visibility,
not authorisation: the data's own API still decides who can read it.

## 3. The check: can this host open this app?

One function decides, for every host, so every host shows the same states. The
host states what it can give (`HostCapabilities`): its `identity`, its `issuer`,
the `scopes` its session holds, the `consentable` scopes it can still ask a
person or an administrator for, whether a `server` is reachable, the `engine`
version it carries, the block types it carries, and the `groups` the signed-in
person holds. The result is one **status**, taken in this order:

| Status | When |
|---|---|
| `no-access` | `audience` is set and the person holds none of its groups. The card is not shown at all. |
| `unsupported-here` | The app needs a server and the host has none; or it asks for scopes the host's session lacks **and** cannot ask for (same identity and issuer, the scope not consentable). |
| `needs-newer-hub` | The host lacks a block type the app lists (reported as `missingBlocks`), or the app's engine is newer than the host's (major, then minor). |
| `separate-sign-in` | The app's identity is not `none` and is not the host's, or it is `oidc` at an issuer other than the host's. |
| `needs-consent` | Scopes are missing but the host can ask for them (reported as `missingScopes`). |
| `opens` | None of the above. |

A host MUST NOT open an app whose status is not `opens`: for `needs-consent`
it asks for the scopes first, for `separate-sign-in` it asks the person to
sign in at the app's own identity, and for every other status it shows the
card's state and reads nothing more of the app.

## 4. The session a hosted app gets

A child app runs on **the host's** sign-in. The host hands it a session that:

- carries the parent's identity (the person) and signs out through the parent;
- answers a token request **only for the resources the app declared**
  (`requires.resources`): a request that names none is answered for the first
  one, and a request for another resource is answered with no token — the
  parent is not even asked;
- has **no door token** ([session-protocol §3.4](session-protocol.md#34-the-door-token))
  and **no sign-in of its own**.

A block's code still runs in the host's page, so the session is a second line
of defence: where a token carries more than was asked for, the blocks are the
limit.

## 5. Links to sibling apps

A link whose address is `app:<appId>/<page>` names a page of another app. The
host resolves it: in a hub the address is `/<appId>/<page>` under the host's
own. A page that runs on its own resolves it through `navigation.json` `apps`
([definitions](definitions.md#navigationjson)): the app's base address plus
`/<page>`. An app the host does not know **leaves the link as written**, inert.
The `<appId>` of a link MUST be a plain folder name (§1).

## 6. The edit policy

A site's maintainers — people who keep its words, pictures and a few settings
current — need to change some of an app's JSON files without the app's author
and without a rebuild. The app declares **what** they may change; everything
else is locked.

`app/definitions/edit-policy.json`:

```json
{
  "version": 1,
  "source": { "connection": "library", "url": "https://files.example.com/site/{file}", "timeoutMs": 4000 },
  "files": {
    "appearance.json": {
      "paths": {
        "theme.colors.primary": { "format": "color" },
        "theme.typography.fontFamily": { "font": true }
      }
    },
    "surfaces/home.receipt.json": {
      "paths": { "blocks.id:hero.props.title": { "text": true } },
      "blocks": { "siteEditable": true, "removable": ["promo"], "reorderable": ["main"] }
    }
  }
}
```

| Member | Meaning |
|---|---|
| `version` | `1`. |
| `source` | Where the library's copies are read: `url` is `https://` and contains `{file}` (and may name `{key}` placeholders from the connection's `config`); `connection` names the connection that supplies the token; `timeoutMs` bounds the read. |
| `files` | The files (relative to `pwpack/`, an envelope `.json` file name) a library may replace, each with its rules. A file not listed here **never** comes from the library. |
| `files.<file>.paths` | Allowed paths, as `pattern → rule`. |
| `files.<file>.blocks` | `siteEditable` (`true`: a prop its block manifest marks [`siteEditable`](block-manifest.md#prop-descriptor) may change in this file), `removable` (block ids that may be removed), `reorderable` (container ids, or `"*"`, whose children may be re-ordered). |

**Paths.** Object keys joined by `.`. An array whose items are objects with a
string `id` is addressed by `id:<id>` (`blocks.id:news-panel.props.title`);
any other array by its whole path. In a pattern `*` matches one segment and a
trailing `**` one or more.

**A rule** says what a value may be; it has at least one of:

| Member | A value passes when |
|---|---|
| `text` | a plain text: no `<` or `>`, no control character, at most 600 characters. |
| `format` | `color` (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, or `rgb()`/`rgba()`/`hsl()`/`hsla()`), `length` (`8px`, `1.5rem`, with `px`, `rem`, `em`, `%`, `vh` or `vw`) or `https-url` (an `https:` address with no user information, or a `data:image/` of svg, png, jpeg, webp or gif up to 60 000 characters). |
| `font` | a CSS font stack whose **first family** the app's own theme declares (`theme.fonts[].family`). |
| `shape` | it fits this JSON-Schema subset ([block-manifest](block-manifest.md#prop-shape)); a text must also be plain (at most 2000 characters unless `maxLength` says less). |

**Editable files.** Whatever a policy says, only these files can ever come from
a library (an allowlist): `appearance.json`, `navigation.json`,
`layout.receipt.json`, `surfaces/**/*.receipt.json` (a page's receipt, in its
folder when its key is nested) and `messages/*.json`. Every other file of the
envelope carries trust and is **never** editable: `auth.json` (who may sign in,
and where), `connections.json` (what the app may reach), the engine and
connector declarations, `definitions/` files, `project.json`, `pwpack.json`,
and the edit policy itself. A path with `..` or a backslash is not a file.

**Never editable.** A path with any of these segments is refused as a
**policy**: `capabilities`, `dataSources`, `query`, `filter`, `connector`,
`connection`, `connections`, `entityType`, `entities`, `routes`, `addresses`,
`access`, `rules`, `auth`, `identity`, `scripts`, `actions`, `url`, `endpoint`,
`headers`, `token`, `secret`, `type`; the places a credential, a code or a
visitor is sent to, and who the app is: `tokenUrl`, `authorizeUrl`, `jwksUri`,
`issuer`, `loginUrl`, `registerUrl`, `logoutUrl`, `sessionUrl`, `startUrl`,
`gatewaySessionUrl`, `gatewayLogoutUrl`, `apiBase`, `resource`, `scopes`,
`doorScope`, `host`, `engine`, `clientId`, `redirectUri`, `endSession`; and a sign-in
provider's members: `providers`, `userinfoUrl`, `emailLookup`,
`authorizeParams`, `clientType`, `clientAuth`, `scopeSeparator`, `pkce`,
`trustEmail`. A
wildcard never opens them: they are enforced on the concrete path too. A policy
that is not `version` 1, whose `source.url` is not `https://` or lacks `{file}`,
that names a file outside the editable files above, that allows a locked path,
or whose rule has none of `shape`, `format`, `font` or `text`, is itself
invalid. (Engine 4.0 refused a policy only for a locked path; a policy that
listed `auth.json`, `connections.json` or another trust-bearing file is refused
since 4.1: move the setting out of the library.)

**Judging an edit.** The judge diffs the edited file against the **bundled**
one and accepts it only when **every** difference is allowed. A file that is
not a JSON object, breaks a rule or touches a locked path is **refused
whole**, listing every reason; the host keeps the bundled file and reports why
(the library's file history is the audit and the rollback). Besides the rules:

- a string that holds `{{` is never allowed: a binding expression would read
  data the page did not bind. This holds for **every string inside** an edited
  array or object value, at any depth, not only a top-level string;
- a value that is an array or an object is checked all the way down: every
  string in it is plain text (no markup, no control characters), no key in it
  is a locked segment, `__proto__`, `constructor` or `prototype`, it is nested
  at most 8 levels deep and holds at most 2000 values; one breach refuses the
  edit whole;
- a **prop** of a block may change only when its manifest marks it
  `siteEditable` and the file's policy sets `blocks.siteEditable`, within the
  prop's shape narrowed by the `siteEditable` keywords (a stricter maximum or
  minimum wins; an `enum` keeps the values both allow); a text there must be
  plain, at most 2000 characters;
- a block may be **removed** only if its id is in `removable`, and its siblings
  **re-ordered** only under a container in `reorderable` (or `"*"`) — both only
  in a block tree (a `blocks` or `children` array of typed blocks);
- an **added** member or element is never allowed; the tree itself, the block
  types and every other id-array stay as they are.

The judge is pure and has no dependency, because it ships to every visitor. The
reference is `checkEditedFile` of `@pwfabric/contracts/edit-policy`, which the
reference CLI runs offline as `pwf validate --edited <dir>`. What a host does
with the verdict is [hosting-security §6](hosting-security.md#6-app-files-edited-in-a-library).

## 7. Mounting an app into a page

A page that is not an app's own mounts the app into an element, instead of
letting it own the page. The reference runner exposes this as `mountApp`; the
contract is:

- The app draws **only inside the target element**. It never touches the
  document's `location`, `history` or `document` outside it: its address lives
  in an **address adapter** the host gives it (in memory, in the URL fragment
  under a prefix, in the path under a prefix, or under another adapter's
  prefix). A link the app authored as an absolute path (`/orders?x=1`) is the
  app's **own** address; a link to another origin is not the app's to follow.
- The host provides the **blocks** (modules it already carries: nothing is
  fetched or evaluated from the app's folder, the `static` source), or the
  standalone page fetches them, checks their hashes and imports them (the
  `dynamic` source).
- The host provides the session (§4), services (the host's bell and account
  menu replace the app's), the appearance it wants followed (§2.2), and
  receives the app's title, navigations and errors.
- An unmounted app tells the host nothing.
- State that belongs to one instance (which element it owns) is **per
  instance**: two apps mounted in one page do not share it.

## 8. The app library

A host lists and opens apps through a **library** over a **source** of app
folders:

- the source lists the app ids the signed-in person can see, and reads a JSON
  file inside an app's folder (`app.json`, `pwpack/project.json`, …); it MAY
  provide the app's bundle (§1.1);
- the library reads each app's `app.json` **once** and asks §3's check for each
  card; the cards a person's groups exclude (§2.3) are left out;
- `check(appId)` answers the status of one app, or `missing` when there is no
  readable `app.json`;
- `open(appId, …)` mounts the app (§7) with the host's blocks and the
  scoped session (§4), and `prefetch(appId)` starts reading the app's bundle
  and the block modules of its first page in the background — it never
  rejects and does nothing twice;
- an app lives under `/<appId>` of the host's own address, and a link from one
  app to another (§5) is resolved by the library.

## Rules beyond the schema

- `id` MUST equal the folder name and match `^[a-z0-9][a-z0-9-]*$`.
- `requires.scopes` non-empty requires `requires.resources` non-empty (§2).
- `app.json` MUST NOT be written for an app that ships a compiled engine (§1.2).
- A policy file's paths MUST NOT contain a locked segment (§6).

## Conformance

- `examples/app-manifest/{valid,invalid}/*.json` — `app.json`.
- `examples/edit-policy/{valid,invalid}/*.json` — `edit-policy.json`; the
  rules beyond the schema (§6, locked segments, `https://` and `{file}`) are
  checked as code.
