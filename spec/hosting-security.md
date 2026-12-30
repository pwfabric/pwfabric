---
status: draft
formatVersion: "1.0"
---

# Hosting security

A published app runs code that its author did not write line by line: blocks
from packs, the app's own blocks, compiled engines. Everything that code can
reach, it can reach as the app. This document states what a host must do so
that reach stays inside the app, and what the reference engine does and does
not promise.

**Why draft.** The session storage of §3 is what the reference runner does
today; a cookie-based session for the app door is specified as preferred, not
yet as the only way. The status moves to stable when both the runner and a
session server implement the HttpOnly flow end to end.

## 1. The origin

An app MUST be served from an origin that carries no other privileges.

- No studio, admin, account or other application is served from the same
  origin, and none of their cookies are scoped to it (a cookie set for a
  parent domain counts).
- Nothing else writes `localStorage`, `sessionStorage`, IndexedDB or the
  Cache API of that origin.
- The origin is not on any other service's CORS allowlist with credentials,
  except the app's own session server.

Block code runs with the full authority of the page. Same-origin separation is
the only boundary the browser enforces between an app and anything else, so a
host that puts an app next to something privileged has given every block that
privilege. One origin per app (`<app>.apps.example`) is the simplest way to
meet this; several apps of one owner MAY share an origin when they share
everything else too. Apps on one origin share the sign-in: the script of each can
ask for the other's token and end its session, whatever the runner checks.

## 2. The Content Security Policy

A host SHOULD serve the policy the app was published with
([pwapp-format §2.1](pwapp-format.md#21-content-security-policy),
`publish.json` `csp.policy`, or the `_headers` file) as a
`Content-Security-Policy` response header on every page path. On the app's
own media (`pwpack/media/*`) it serves that policy with `frame-ancestors
'self'` in place of `'none'`, or before the sites the app lists
([pwapp-format §2.1](pwapp-format.md#21-content-security-policy)): the app
may frame its own documents, and only the sites it names in `app/plan.json`
`frameAncestors` may frame it. The headers an app declares itself
([pwapp-format §2.6](pwapp-format.md#26-the-apps-headers-and-redirects))
add to the engine's and never replace this policy. The policy
limits where block code can send data and what it can load; it does not limit
what block code can do with the data it can already read.

## 3. The session and block code

The reference runner keeps the app door's session token, and an external
issuer's refresh token, in `sessionStorage`
([session-protocol](session-protocol.md)); in `localStorage` it keeps no token,
only how often a sign-in's token was rotated and how often the person signed out
([session-protocol §3.3](session-protocol.md#33-tokens-and-refresh)), and a digest of
the session a gateway has not yet confirmed as ended
([§4.4](session-protocol.md#44-sign-out)). Block code runs in the same page and
can therefore read it. A host:

- SHOULD prefer the HttpOnly session-cookie flow: the app origin's
  `/_auth/*` endpoints keep the session in an `HttpOnly` cookie scoped to that
  origin, and the browser holds a token only for as long as it needs one;
- SHOULD keep session lifetimes short and revoke a session server-side on
  sign-out;
- MUST NOT give an app's visitor token any authority outside that app
  ([session-protocol §1](session-protocol.md#1-a-visitor-is-not-a-host-user)).

An app's public files ([pwpack-format §1.4](pwpack-format.md#14-public-files))
are served from its origin under the same policy. They carry no script — a
reader refuses a script file or markup with a script in it — so code reaches
the page only through blocks; an HTML file there is a static document of
the app.

A script an app declares ([envelope §2.2](envelope.md#22-scripts-and-consent))
runs in the page too, with the same authority as block code, and is not
pinned by hash unless its entry carries an `integrity`. The policy lets it
reach only the origins it declares.

## 4. Screening is hygiene, not a boundary

A producer or a marketplace MAY screen block source (forbidden APIs, network
calls, obfuscation) before publishing it. That catches mistakes and lazy
abuse; it does not stop a determined author, because what code does at run
time cannot be decided from its text. Hosts MUST NOT rely on screening for
isolation. The boundaries are §1 (the origin) and §2 (the policy); §7 decides
which code runs, not what running code can reach.

## 5. The preview bridge

An authoring host MAY show an app's pages in an iframe served from a separate
preview origin, which meets §1 for the author's own session. To keep the
preview live without a rebuild, the reference runner has a bridge through which
the framing page pushes a page and the project theme into the running app.

- It is preview-only and off by default. The runner adds a `message` listener
  only when the shell calls `runApp({ previewBridge: { allowedOrigins } })`.
  A host MUST NOT enable it in a published app's shell; published apps never
  listen.
- It is defined by an exact-origin and nonce handshake:
  - `allowedOrigins` are compared to `MessageEvent.origin` with string
    equality. No suffix, prefix or wildcard matching; an entry that is not a
    canonical `http(s)` origin is discarded.
  - A message counts only when `event.source` is `window.parent`.
  - Each page load draws one nonce of at least 128 bits from
    `crypto.getRandomValues`. The runner posts
    `{ type: "pw:preview-ready", nonce, pageKey }` to the parent once per
    allowed origin, each with that origin as `targetOrigin`. It posts again
    after every page change, with the same nonce.
  - The parent answers `{ type: "pw:preview-hello", nonce }`. Until it does,
    nothing else is read. After it, only the origin that answered is heard, and
    every message carries the nonce.
- Payloads are validated before rendering. They are capped at 2 MiB of
  serialized JSON, unknown `type`s are dropped, and the rest is checked against
  the surface and appearance shapes. There are two kinds:
  - `{ type: "pw:surface-update", nonce, pageKey?, surfaceId?, surface: { blocks, appearance?, capabilities? } }`
    applies only to the page on screen, and only when it names that page.
  - `{ type: "pw:project-theme", nonce, theme }` is resolved like
    `pwpack/appearance.json` and reaches the renderer as an appearance
    reference. It is never injected as CSS.
- Every refusal is silent. Nothing is posted back.
- A pushed block type that the app's block manifest lacks is drawn as a
  "rebuild needed" placeholder. No code is loaded for it.

The bridge gives the framing origin the same power over the preview that the
author already has over the app's source. It gives no other origin anything.

## 6. App files edited in a library

An app MAY let a site's maintainers change some of its JSON files — words,
colours, a picture's address, the order of blocks — from a document library,
without a rebuild ([app-manifest §6](app-manifest.md#6-the-edit-policy)). This
is a new way for text to reach a running page, so the host holds the line:

- **An allowlist of files comes first.** Whatever the policy says, only
  `appearance.json`, `navigation.json`, `layout.receipt.json`,
  `surfaces/**/*.receipt.json` and `messages/*.json` can come from a library
  ([app-manifest §6](app-manifest.md#6-the-edit-policy)). `auth.json`,
  `connections.json`, the engine and connector declarations, `definitions/`,
  `project.json`, `pwpack.json` and the edit policy itself are never read from
  a library, and a host MUST refuse an edited copy of one even if a policy
  names it.
- **The policy decides, the host enforces.** Only the files
  `app/definitions/edit-policy.json` lists (within that allowlist), only at the paths and within the
  values it allows, and **nothing the policy cannot open** — data sources,
  queries, connections, routes, access rules, identity, scripts, actions,
  addresses, block types. A host MUST judge an edited file against the
  **bundled** copy with the reference judge (`checkEditedFile` of
  `@pwfabric/contracts/edit-policy`, or an implementation with the same
  verdicts) before drawing it, and a file that fails is **refused whole**: the
  host keeps the bundled file and reports why. An edit never reaches the page
  half applied.
- **Plain values.** An edited string holds no markup (`<`, `>`) and no
  `{{…}}` binding expression: an expression would read data the page did not
  bind. The same holds for every string nested in an edited array or object,
  at any depth (at most 8 levels and 2000 values, and no locked or
  `__proto__`, `constructor`, `prototype` key inside it).
- **A size cap.** A host does not read a library file larger than 1 MB
  (1,000,000 bytes), as it does not write one: it draws the bundled copy
  instead. A picture address is `https:` with no user information, or a small
  `data:image/` address; a font is a family the app's own theme declares.
- **The app-files host surface.** A block that lets an administrator edit the
  files (an administration block) never fetches them and never sees a token.
  The host provides, per page, `globalThis.__pwfabric_appfiles_io`:

  | Member | Does |
  |---|---|
  | `policy()` | The app's edit policy. |
  | `bundled(file)` | The shipped copy of a declared file. |
  | `read(file)` | The copy the library holds (the remembered one of this identity, refreshed). |
  | `write(file, text)` | Judges `text` against the shipped copy; on a pass `PUT`s it to the library **with the signed-in person's own token**; then refreshes the remembered copy of that identity. A path the policy does not declare, or text that does not pass, is refused and **nothing is sent**. |

  The token stays with the host: the library authorises the write, so a person
  who may not write there cannot, whatever the page does. The library's address
  is `https` (loopback `http` only for development): the host never sends the
  person's token to another `http:` address and says why.
- **The remembered copy is per identity.** The copy of a file a host remembers
  (to draw the next page without asking again) is keyed by the signed-in
  identity, so one person's edit is never drawn to another.

## 7. Which code runs

Since engine 5.0 a build and a runner decide which pack code runs natively
in the page, instead of running whatever a folder holds. Running natively
means the full authority of §1; nothing in engine 5.0 isolates a block that
runs.

### 7.1 Pins

The app's own source is always compiled: it is the author's code. A pack the
app pins (`pwpack.json` `packs[]`, [pwpack-format §2](pwpack-format.md#2-pwpackjson))
is compiled only when the content hash of the copy the build reads
([pwpack-format §3.3](pwpack-format.md#33-content-hash)) equals the pin's
`hash`. A pin without a hash makes `pwpack.json` invalid (`IDENTITY_INVALID`),
a copy that differs is `PACK_PIN_MISMATCH`; both are errors. The pin is renewed by adding the pack
again, never by editing the cached copy.

### 7.2 The operator's policy

The **build operator** (a hosted builder, a CI), not the app tree, chooses the
policy:

| Policy | Set by | A pack that matches its pin |
|---|---|---|
| `pinned` | neither variable below | runs natively. |
| `strict` | `PWF_TRUSTED_PACKS` (the digests), `PWF_TRUSTED_PACKS_FILE` (a file of them), or both | runs natively when its content hash is listed; else is drawn from its `view/1` data when every block it ships has some (`PACK_VIEW_ONLY`, info); else is refused (`PACK_NOT_APPROVED`, error). |

A list holds pack digests (`sha256:` and 64 lower-case hex digits, as
`pwf pack` prints them), separated by commas, spaces or newlines, or as a JSON
array of strings; with both variables set the lists are joined. An entry that
is not a digest, or a list that does not parse, is `TRUST_POLICY_INVALID`
(error) and nothing is built. A refused pack is left out of the build, which
still reports every other finding and then fails.

**`view/1`.** A block of a pack admitted this way is never compiled from its
code. Beside its `component.tsx` it carries `view.json`:

```json
{ "profile": "view/1", "root": { "kind": "stack", "children": [{ "kind": "text", "text": "Opening hours" }] } }
```

| Rule | Limit |
|---|---|
| `view.json` | exactly `profile` (`"view/1"`) and `root`; at most 8 192 bytes |
| a node | exactly two members: `{ "kind": "text", "text" }` or `{ "kind": "stack", "children" }` |
| `text` | a string of 1 to 512 characters |
| `children` | 1 to 16 nodes |
| the tree | at most 64 nodes, at most 6 levels |
| the manifest | `name` matches `^[a-z][a-z0-9-]{0,63}$` |

The producer draws the text lines in order, each as a paragraph in a
`section`, as plain text; the block takes no props. A pack qualifies only when
it has at least one atom and every atom is such a block (`component.tsx`, not
`bundle.mjs`); any other atom, or any block without a valid `view.json`, and
the pack is refused.

### 7.3 In the browser

- **Manifests.** With `manifestLocks` ([pwapp-format §2](pwapp-format.md#2-the-shell))
  the runner verifies the block and engine manifests against the build's
  hashes before it uses them.
- **Modules.** Before a block module enters the page, the host decides
  `trusted`, `isolated` or `blocked` (`runApp`/`mountApp` `authorizeBlock`).
  Only a module decided `trusted` is loaded: the page has no isolation
  adapter, so a host that answers `isolated` keeps the module out, as
  `blocked` does. Without `authorizeBlock`, blocks the host carries itself
  (`staticBlocks`) are trusted, and a fetched module is decided by
  `defaultBlockDecision` from its entry in the block manifest:

  | `integrity` | `execution` in the entry | Default |
  |---|---|---|
  | missing or blank | any | `blocked` |
  | present | absent (a host that does not write it) | `trusted` |
  | present | `trusted` with `native` | `trusted` |
  | present | `isolated` with `view/1` | `trusted` |
  | present | any other pair | `blocked` |

  `execution` is the build's own decision (§7.4). An `isolated` entry with
  `view/1` loads because its module is the display component the build
  generated from the pack's `view.json` (§7.2), not the pack's code; it runs in
  the page like any other block. The `integrity` is verified before evaluation
  ([pwapp-format §5](pwapp-format.md#5-integrity)).
- **Engines.** An engine module runs only with an `integrity` and, when the
  host passes `authorizeEngine`, its approval. An app folder read from a library
  writes its own `integrity`, so there only the host's approval counts. A blocked block type or engine is said on
  the console, never dropped silently; only trusted modules are fetched
  ahead.

### 7.4 The execution decision

`decideExecution` (`@pwfabric/contracts`, `isolation.ts`) is the decision a
host makes for one executable atom against pins it supplies itself. A pin
names app, pack, version, atom, kind, placement and three digests (source,
closure, artifact) exactly — no ranges, wildcards or names — with a mode
(`trusted` or `isolated`), a profile (`view/1`, `compute-js/1`,
`compute-wasm/1`, `broker/1`), grants and a policy epoch. A pack's request is
a claim, never a grant. The decision is `blocked` unless exactly one pin
matches, the profile fits the kind, the epoch is current, the pin grants
every grant the request requires and none it does not ask for, and, for
`isolated`, the host supports the profile.
The contract isolates nothing itself.

## Conformance

- `examples/edit-policy/{valid,invalid}/*.json` — the policy; the rule that no
  allowed path runs through a locked segment is checked as code.
- `examples/pwapp-format/{valid,invalid}/*.json` carry `publish.json` with and
  without a well-formed `csp`.
- In the engine repository, the CLI's browser end-to-end test serves the
  round-trip apps under their policy, requires zero violations, and checks
  that a block fetching an undeclared origin is blocked.
