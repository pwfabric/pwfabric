# @pwfabric/runner

The pwapp runner: a browser ES module that runs a built pwapp. It loads the
pwpack envelope, routes pages (hash or path), assembles navigation, and runs
the sign-in bridge. Since 4.4.0 the package also holds the renderer it draws
with, the former `@pwfabric/embed` (see [Embed](#embed-the-renderer)). `pwf build`
copies `runner.js` and `embed.js` into every app's `assets/`; you rarely import
either yourself.

## Install

```bash
pnpm add @pwfabric/runner
```

ESM only: import it from an ES module (`"type": "module"` or `.mjs`). Node 22+. It runs in the browser, not in Node.

```js
import { runApp } from '@pwfabric/runner'

runApp({ source: './pwpack', blocks: './blocks/', engines: './engines', router: 'hash' })
```

Under `router: 'path'`, the app's relative asset URLs resolve against the
shell's `<base href>`; a host serving the app under a sub-path should inject
one. See [self-hosting](https://pwfabric.com/self-host).

A host that republishes an app under the same addresses should pass the
publish as `version` (`runApp({ …, version: 42 })`): every file the runner
reads under `source` — `project.json`, `auth.json`, `navigation.json`,
`appearance.json`, `connections.json` and the receipts — is then asked for
as `<file>?v=42`, so a cached file from the previous publish is never read
beside a new one. Without `version` the addresses are unchanged.

## Signing in at an external issuer, and a token per resource

An app whose `auth.json` is `topology: "external"` signs its visitor in with
OAuth 2.0 authorization code + PKCE as a public client at the issuer it names;
`pwf build` writes the envelope's `auth.json` from that declaration (`issuer`,
`clientId`, `scopes` with `offline_access`, `doorScope`, `resource`, `apiBase`,
stated endpoints), so the sign-in works on any static host. The redirect URI is
the app's base. The refresh token lives in `sessionStorage`.

A connection may name the `resource` (RFC 8707) its API verifies tokens for.
`AuthBridge.getAccessToken(resource)` answers the session token for no
resource, or the app's own `resource`; for any other resource it redeems the
refresh token with `resource=` on the refresh grant, keeps that token until
30 s before it expires, shares one request per resource and runs redemptions
one after the other (a refresh token an issuer rotates is carried forward). With
no refresh token, or when the issuer refuses the refresh (4xx), the session
ends and the visitor is asked to sign in; an issuer that cannot be reached
leaves the session alone. A host that signs the visitor in itself answers
`window.__pwfabric_getToken(resource)` with the connection's resource (or the
app's own). A `rest` source needs no `authProviderRef` when its address is under
the app's `apiBase` or a connection's `resource` address.

Signing out revokes the refresh token when the issuer's discovery document names a
`revocation_endpoint` (read only by an app that states no endpoints of its own).

### Signing out at the issuer too

Signing out ends the app's session, in every tab of it. The issuer keeps its
own, so the next "Sign in" may open the last person's account without a
question. An app that wants both ended says so in `auth.json`:

```json
{ "topology": "external",
  "issuer": { "issuer": "https://id.example.test", "clientId": "app-1", "endSession": true } }
```

- `endSession: true` uses the `end_session_endpoint` of the issuer's discovery
  document (OpenID Connect RP-Initiated Logout 1.0); an address
  (`"https://id.example.test/logout"`) is used as stated.
- **Register the app's base as a post-logout redirect address at the issuer**:
  the same address as the redirect URI, the slash at its end included. An issuer
  matches it exactly, and shows a page of its own for one it does not know.
- The person is signed out of the app first, whatever the issuer does. The page
  then leaves for the issuer, which sends them back to the page they were on.
- The ID token goes along as `id_token_hint` while the page has one. It is kept
  in memory only: after a reload whose renewal brings none, the issuer may ask
  the person whether to sign out.
- An issuer without the endpoint, or one that does not answer within five
  seconds, leaves the person on the page. Until it has confirmed a sign-out, the
  next sign-in in that tab asks for `prompt=login`, unless `authorizeUrl` has a
  `prompt` or `max_age` of its own.
- A page inside a frame, and one whose host brokers the tokens, stays where it is.

## Mounting an app into a page that is not its own

`runApp` owns the page: the document, the browser address, the title. A host
that shows several apps (a portal, a dashboard, a console) mounts them
instead:

```js
import { mountApp, staticBlocks, hashAddress } from '@pwfabric/runner'

const app = await mountApp({
  target: document.getElementById('slot'),
  source: { /* where the app folder is read from */ },
  blocks: staticBlocks({ 'content-list': ContentList }), // modules the host already carries
  engines: async () => engineManifest,                  // the declared connector engines (data), or null
  renderer: '/assets/embed.js',
  address: hashAddress('/orders'),                      // the app's addresses live under #/orders/…
  session,                                              // the host's sign-in, see scopedSession
  onTitle: (title) => (document.title = title),
})
```

- **Session**: the page is drawn anew when `session` tells its subscribers of another
  person (`user.id`) or other roles; anything else that changes for the same person (a tenant,
  a plan) is read in place and fetches nothing again, so a host that changes it unmounts and
  mounts the app.
- **Address adapters**: `memoryAddress`, `hashAddress(prefix)`, `pathAddress(base, prefix)` and
  `prefixedAddress(outer, prefix)` say where the app's current address is read
  and written. The hosted router never touches `location`, `history` or
  `document`; a link the app authored as an absolute path (`/orders?x=1`) is
  its own address, a link to another origin is not the router's.
- **Blocks**: `dynamicBlocks` (fetched, hash-checked, imported as `blob:`: what a
  standalone page does) or `staticBlocks` (modules the host carries; nothing is
  fetched from the app's folder).
- **Sibling apps**: a link `app:<appId>/<page>` is resolved by the host (the
  library does it) or, in a standalone page, by `navigation.json`
  `{ "apps": { "<appId>": "<base address>" } }`. An unknown app leaves the link as written.

## App folders, `app.json` and the library

`pwf build --out-app <folder>` writes a JS-free app folder: `app.json` and
`pwpack/` (definitions, receipts, media, `engines.json`). `app.json`:

```json
{
  "id": "orders",
  "title": { "en": "Orders", "fr": "Commandes" },
  "version": "1.2.0",
  "engine": "4.0.0",
  "entry": "home",
  "requires": {
    "identity": "oidc",
    "issuer": "https://login.example.com/tenant/v2.0",
    "scopes": ["Records.Read"],
    "resources": ["https://api.example.com"],
    "server": false
  },
  "blocks": ["content-list", "button"],
  "order": 1,
  "visible": true,
  "host": { "followTheme": true, "followLanguage": false },
  "audience": ["orders-admin"]
}
```

`requires.identity` is `oidc` (an external issuer), `password` (the app's own
door) or `none`. An app that asks for `scopes` must declare the `resources` they
are for: there is no default resource, and the first one answers a token
request that names none. Titles and descriptions are text by locale tag.
`audience` hides the card from people outside those groups (the app is not
opened by its address either).

`parseAppManifest(json)` reads one; `checkApp(manifest, hostCapabilities)` is the
one place that decides whether a host can open it (`opens`, `needs-consent`,
`separate-sign-in`, `unsupported-here`, `needs-newer-hub`, `no-access`);
`scopedSession(parent, requires)` gives a child app a token only for its declared
resources. `createAppLibrary({ source: httpLibrarySource(url), blocks, session, host, renderer, address, … })` lists the
cards (`entries()`), checks (`check(appId)`), prefetches and opens an app
(`open(appId, { target, … })`) with the hosted router, the host's session and
the host's theme and language where the app asked to follow them.

An app folder may be written by people the host does not trust with its session,
so the host has the last word on two things:

- `tokenAddresses: ['https://api.example.com/v1']`: the addresses (and what is
  under them) the session's tokens may be sent to. No other address an app's
  files name gets one, and a connection or an app file there is not asked for.
- `authorizeEngine: (entry, appId) => boolean`: whether an engine module a
  folder names is loaded. The folder writes the module's `integrity` too, so it
  vouches for nothing here.

Without `tokenAddresses` a token goes only to the web address of the resource it
is for (a connection's `resource`, else the first of `requires.resources`). Give
the list when a resource is no web address (`api://…`), when its API answers at
another address, or when the session answers every resource with the same token.
Without `authorizeEngine` no module is loaded. The console names what was
refused and the setting that allows it.

`mountApp` takes `authorizeTokenAddress(address, resource)` for the first and
`authorizeEngine(entry)` for the second.

An app's browser storage (its kept rows, `sessionState`, the consent, colour and
language choices) is named by `storageScope`, else by `project.id`.
`createAppLibrary` gives each folder its own; a host that calls `mountApp` for
several apps should too, since two of them may say the same id.

## Following the address from a block

When the runtime changes the page's address (a link it follows, a route change, `popstate`), it dispatches one `pw-locationchange` event on `window`; `event.detail.href` is the new `location.href`. A block listens for it instead of patching `history.pushState`:

```js
window.addEventListener('pw-locationchange', (e) => read(e.detail.href))
```

Nothing is dispatched on a server, and the runtime never replaces the global `history` methods. An address changed by the page's own code, outside the runtime, is not announced.

## Editing an app's files from a block

When the app declares an edit policy (`@pwfabric/contracts/edit-policy`) for files
in a library, the runner exposes `globalThis.__pwfabric_appfiles_io` =
`{ policy(), bundled(file), read(file), write(file, text) }` to blocks. A block
never fetches and never sees the token: `write` takes only a declared path,
judges the text with `checkEditedFile` (a refusal lists the reasons and sends
nothing), then PUTs it with the signed-in user's own token.

## Main exports

| Export | What it is |
|--------|------------|
| `runApp` | Boot a pwapp |
| `mountApp`, `hostOf`, `registerHost` | Mount an app into an element of a page that is not its own |
| `memoryAddress`, `hashAddress`, `pathAddress`, `prefixedAddress`, `createHostedRouter` | Where a mounted app's address lives |
| `dynamicBlocks`, `staticBlocks` | Where a mounted app's blocks come from |
| `parseAppManifest`, `checkApp`, `scopedSession` | `app.json`, the open check and the child session |
| `createAppLibrary`, `httpLibrarySource` | A library of app folders: cards, check, prefetch, open |
| `createRouter`, `resolveRouterMode` | The hash/path router |
| `createAuthBridge`, `bootSession`, `mountSignInGate`, `createAccountController` | Sign-in and session |
| `assembleNav`, `assembleFooter`, `composeTitle`, `renderNotFound` | Page assembly |
| `sessionDataCache`, `buildEntityFacade` | Data access |
| `THEME_PRESETS`, `RUNNER_MESSAGES`, `runnerMessages` | Theme presets; the runner's message ids and their neutral fallbacks (the app's `messages` win) |

## Entry points

| Import | Contents |
|--------|----------|
| `@pwfabric/runner` | The bundled browser module `dist/runner.js` (the only entry point) |

## Embed, the renderer

Renders a PWFabric surface anywhere, with the same renderer as `@pwfabric/runtime`. Two modes:
**thin** fetches the surface and its render grants from an API; **fat** renders
an inline surface, its block bundles and appearance fully offline, with no
backend. A `data-pw-surface` auto-loader is wired on load. Use `@pwfabric/runner/embed` for the renderer.

```bash
pnpm add @pwfabric/runner react react-dom
```

`react` and `react-dom` (18 or 19) are optional peers: only `@pwfabric/runner/embed` needs them.

| Import | Contents |
|--------|----------|
| `@pwfabric/runner/embed` | `PWFabric` (also the default export: `{ render, renderFat, loadThin, autoload }`), `renderFat`, `fatCoreOptions`, `loadThin`, `grantsToDescriptors`, `buildFatHtml`, `loadBlocks`, `mountSurface`, `autoload`, and the types (`EmbedMode`, `EmbedSource`, `RenderFatOptions`, `LoadThinOptions`, …) |
| `@pwfabric/runner/embed.js` | The self-contained browser bundle `dist/embed.js`, for a `<script>` or a host that ships it as a file. It also seeds the globals blocks import (`__pwfabric_*`). Since 5.0 there is no `@pwfabric/authoring` global: a block declares its props in `manifest.json` |
| `@pwfabric/runner/static.js` | The same renderer with React's string renderer, `dist/static.js`: a build evaluates it in an isolated context to write each page's first frame as HTML (`PWFabricStatic.registerBlocks`, `renderStatic`; pwapp-format section 2.5). It never ships to a visitor |

## Licence

Business Source License 1.1 — see `LICENSE`. Source-available, not open source: anyone may read it, change it, redistribute it and use it outside production (evaluation, development, testing). In production, the community grant covers an individual acting for themselves, for non-commercial purposes (personal projects, learning, hobby); production use by or for a business or other organisation, for a client or an employer, or for a commercial purpose, needs a commercial licence. Offering PWFabric itself as a service is not permitted under the grant. Each version becomes Apache-2.0 on the Change Date in `LICENSE`. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
