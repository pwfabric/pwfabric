# @pwfabric/runner

## 5.6.0

No changes in this package; released with the rest of the engine.

## 5.5.0

- **Security, and a changed default: `createAppLibrary` gives an app folder less unless the host allows more.**
  - What changed: a token of the host's session is sent only to the web address of the resource it is for, and an engine module named in an app's folder is not loaded.
  - Who may notice: a host that opens apps with `createAppLibrary` and has an app (1) whose resource is no web address (`api://…`), (2) whose API answers at another address than its resource, or (3) that ships a compiled engine module. Such a connection then answers an error, and the console names the address or the module and the setting to add.
  - What to add: for (1) and (2) `tokenAddresses: ['https://api.example.com/v1']`, with every address the library's apps may use, since the list replaces the default; for (3) `authorizeEngine: (entry, appId) => …`. A host whose session answers every resource with the same token should give the list in any case.
  - Not affected: apps opened with `runApp`, a host that calls `mountApp` itself, and connections declared on the address of their resource.
- Added: `createAppLibrary` takes `tokenAddresses` (the addresses the host's tokens may be sent to) and `authorizeEngine` (which engine modules of an app's folder may be loaded); `mountApp` takes `authorizeTokenAddress`. For `mountApp` and `runApp` nothing changes without them.
- **Security: an app's own icons (`project.json` `icons`) are sanitised when the app is mounted too**, not only by the build. An icon the build wrote is drawn as before; one that holds no drawing is left out.

## 5.4.0

- **A visitor who scrolls before the app has started stays where they are.** On a slow connection the first frame can be read while the runner is still loading; when it started, a page opened at `#section` went back to the section, and any other page to its top. The page's first-paint script now notes the visitor's own scroll and the runner respects it. A visitor who has not scrolled lands on the section as before. Needs an app built with this version's `pwf`; an app mounted into a host's page (`mountApp`) is as before.

## 5.3.3

- **A manifest left in the browser's cache by the previous build no longer stops the app.** `blocks/manifest.json`, `engines/manifest.json` and `capabilities/manifest.json` keep their names across builds, so after a publish a browser could answer with the old one: it did not match `manifestLocks`, and the page stayed as its first frame with `[pwapp] unapproved blocks manifest` in the console. The runner now asks for it once more past the HTTP cache and verifies that answer. One that still does not match stops the app with the same error.

## 5.3.2

- **Security: an entity in a `<style>` of the first frame stays as written.** The build turned `&quot;` in a block's stylesheet into a quote, so a string could end early, and the frame differed from what the browser draws.
- **Security: a link cannot choose the host of a request through another state key.** The keys an endpoint's host, or a whole endpoint, is read from were not seeded from the address, but the keys those are made from (an `initialState` template, a `setState` action) were, as were keys read as `state['key']` and those after a `?` or `/` inside the expression. None of them is seeded now, nor taken from the tab's session when a link put them there on another page.
- **Security: a link cannot fake how an action ended.** The `statusKeys`, `loadingKey`, `errorKey` and `resultKey` of an action are not seeded from the address, as a form binding's `statusKeys` never were. A page that lists such a key in `urlState` still takes it from there.
- **Security: an address that starts with `//host/` does not turn the app's links into links to that host.** Under hash routing file links, and under path routing without a `<base href>` every page link, were written after the address's path as it stood.
- A link to `/constructor`, or another name every object answers to, no longer breaks a page of an app with `locales`: it is a link to an unknown page, which shows the not-found page.
- **Security: in thin mode the visitor's token goes only to `GET` sources under `apiBaseUrl`.** It followed every source on the API's origin, so whoever wrote the surface could have a `DELETE` or a `POST` sent as the visitor when the page loaded, or a request to another path of a shared host. Such a source is now sent without the token, and a write method is said in the console. The source's own `Authorization` and method-override headers are left out beside the token.
- **Security: thin mode refuses an `apiBaseUrl` over plain `http` when it has a token to send** (`localhost` and the other loopback addresses stay allowed), as every other token of the runner. The first request sent it in the clear.
- **Security: when one person follows another in a tab, nothing read for the first reaches the second.** Two people whose tokens name nobody (opaque tokens, no profile) counted as one and shared the rows on screen, the tab's kept rows and a library's edited files. Pages, the layout, the words and a library's theme read for one person were drawn for the next. The rows a tab kept stayed in `sessionStorage` when a session had expired and the sign-in wall came up. A page still on its way at a sign-out was drawn behind the wall. A renewed token is still the same person: the page and what is typed stay.
- **Security: a sign-out the session gateway did not hear is not undone by the next page load.** The gateway's cookie signed the person in again. The runner now keeps a digest of that session in `localStorage` (`pwapp_signed_out:<the gateway's logout address>`) until the gateway has confirmed the sign-out, refuses it meanwhile and asks the gateway again.
- **Security: signing out revokes the refresh token** at an issuer whose discovery document names a `revocation_endpoint` (RFC 7009). An app that states both `authorizeUrl` and `tokenUrl` reads no such document, and nothing is sent. The session at the issuer is ended only with `endSession`, as before.
- **Apps opened with `createAppLibrary` keep their browser storage apart, by the library's address and the folder.** Two folders whose `project.json` said the same `id` shared their rows, `sessionState` and choices. A source without `scope` names them by the folder and the `project.id`. What such an app had stored before (a consent, a colour or language choice, the tab's session, rows and state) is not read again: it starts once without it. `mountApp` takes `storageScope` for the same; without it, and for a standalone app, the keys are as before.
- An app unmounted while its words were loading no longer draws itself again into the emptied target.

## 5.3.1

- Added: **signing out can end the session at an external issuer too** (OpenID Connect RP-Initiated Logout). With `endSession` in `auth.json` (`true`, or the endpoint's address) every sign-out control signs the person out of the app first, then takes the page to the issuer's end-session endpoint and back to the page they were on. The app's base has to be registered at the issuer as a post-logout redirect address. Until the issuer has confirmed it, the next sign-in in the tab asks for `prompt=login`. Without `endSession` nothing changes: signing out ends the app's session only, and the issuer may let the next sign-in pass without a question.
- `mountApp`: an app's expressions and actions run its own capability modules, also beside another app in the page with a capability of the same namespace; the module loaded last answered for both. `render`, `renderFat` and `mountSurface` take `capabilityScope`. Bundled connector engines of the same id are kept apart too (see the runtime's changelog).
- `staticBlocks`: two apps in one page that each carry a block of the same type keep their own module; the one registered last was drawn in both. The descriptors' `moduleUrl`, which is never fetched, is `static:<type>#<n>`.
- **Security: signing out through the app's own door, or signing in over somebody else, takes the page off the screen at once.** In an app that does not require sign-in, the rows of the person who left stayed until the next page's receipt had come, and for good when it could not be had. A session ended by the issuer or the host already did this.
- A keyed write retried with the same input in another member order returns its first result; it was refused as `invalid_input`.
- A write whose `authorize` or `confirmWrite` threw leaves its idempotency key unused, since the handler never ran. The key stayed `failed`, and every retry with it answered `failed` without writing.
- **Security:** an app file from a library is judged in linear time (see the contracts' changelog), so it can no longer stop the page that reads it.

## 5.3.0

- An app opened inside a host page (`mountApp`, `createAppLibrary().open`) draws its page as a surface of its own id (`pwapp-<instance>`), so its dark palette stays on it. In dark mode the host's own header took the colours of the app it had opened. A page-owning app (`runApp`) is unchanged.
- The claims of an id token are read as UTF-8: a name outside ASCII ("Gökçe") reached `session.user.name` as Latin-1 mojibake ("GÃ¶kÃ§e"). The same for the nonce check and the cache key of app files.
- `staticBlocks`: a block module that loaded before the renderer had defined the runtime (a head start from `warm`, or a host that preloads its modules) is registered by the next `prepare`. Its load had settled, so it was never registered and the page stayed empty.
- **Signing out clears what the visitor carried in the tab** (`sessionState`, sessionStorage `pwapp_state:<app>`): a sign-out from the page, from the pill, or heard from another tab or the issuer. The next person on a shared computer found it.
- The `download` action works in an app with its own sign-in; it answered "not connected". The engine registry is built for declared engines without an outside issuer, and a connection that no source names gets its engine too. The session token goes only to a connection declared on the app's own API, never to another host.
- An app with a single right-to-left `locale` (`"locale": "ar"`) sets `<html lang>` and `dir="rtl"` on the document it owns, as an app with `locales` did. `directionOf` is exported.
- The session bar, its error line and the sign-in wall carry `data-pw-print="hide"` and are left off paper; the shell sheet hides `[data-pw-print="hide"]` under `@media print`.
- **The tab's `sessionState` belongs to the person who wrote it.** Each signed-in write records its owner beside it; at boot and at every sign-in it is cleared when another person (or nobody) is there, and an expired app session read back from the tab takes it along. A session that expired, or a tab closed without signing out, left one person's basket for the next person who signed in. What was written signed out still carries into the first sign-in.
- `ownRecordsSource` rewrites an own-records `entity` source with `recordId` into a read of that one record (`<base>/records/<T>` with `recordId`), answered by the `view` grant: a record a visitor may view but not list (a confirmation, a shared link) needs no `list` grant.
- A light-only page (`appearance.mode.policy: "light"`) stays light on a dark device in an app whose other pages have a dark palette. The shared frame stylesheet scoped a page's dark rules only when they read `[data-pw-surface]`; the id-less form 5.3 writes (`[data-pw-surface=""]`) was shared as written, and every page wore it. `scopeSharedStyle` scopes every surface selector, with or without an id.
- **Security:** the keys `seedStateFromQuery` and `seedStateFromSession` put into `initialState` are named in the persistence config's `visitorState`, so the renderer reads their text as a value, never as an expression.
- `staticBlocks` never evaluates a host block module before the runtime exists: `warm` waits for `prepare` until then. Evaluated early, a module that needs what the renderer seeds failed, the browser kept that failure for every later import, and the renderer fell back to fetching `static:<type>` (a page drew nothing).
- A link to the same page with another query that changes what the page reads (`/book?what=checkup`) draws the page anew as before (another step, another record: its blocks start from the seeds), and now arrives like a page: focus goes to its heading and its title is said. It fell to `<body>` with the link pressed.
- Back to a page puts it where it was left: the entry being left keeps its scroll (`history.state.pwScrollY`), and after `popstate` it is put back once the page is long enough (tried again as the page fills in, until reached, the reader scrolls, or 3 s). Back from a record put the reader at the top of the list. The runner sets `history.scrollRestoration` to `manual`, and keeps the scroll also when a page is left by a document load (`pagehide`), read back when Back opens it again.
- A value derived from `today()` or `now()` in an attribute is the visitor's day, not the build's: a date field's `max: "{{today()}}"` stayed the build day (React keeps an attribute that differed at hydration), so from the next day the form refused today, and a `min` let past days be chosen. A first frame is drawn and hydrated with no clock (`FIRST_FRAME_CLOCK`, both empty), and the update after hydration brings the visitor's day. The build stays the same bytes on every run.
- `rewriteHrefs` cuts a link's query at a `?` or `#` outside `{{…}}` (`linkPathEnd`), and leaves a link whose page holds an expression for the renderer, as one that starts with an expression.
- The account control asks for the word `account.profile` only when the app declares a profile page (`account.profileHref`), as `pwf validate` asks for it: an app without one logged `the app sets no message "account.profile"`. Exported: `writeOnlySourceIds` (the runtime's rule), for the CLI.
- The page is assembled into its layout with its key (`pageKey`), so its blocks mount fresh on a page change.
- A page a link asked for that cannot be had (no connection: its receipt or a module did not load) is gone to by a document load: the address had moved under the old page with no word, and the same link did nothing once back online.
- A record page's canonical address keeps the query keys its `recordId` and its title read (sorted), and drops the others: every `/story/?s=a` named `/story/`. On the first page of a load a canonical link or description the owner's server wrote stays; only an in-app page change sets them (without an `origin` the server's canonical was removed).
- A root-relative link to a file the app's server answers (`/feed.xml`: no page of that name, a file extension on its last segment) is written as given, the base in front, and opens with a document load; it became `/feed.xml/` (a 404) under path routing and `#/feed.xml` under hash routing. A page whose name has a dot stays a page. Added `withFileLinks`, `fileLinkOf`.

## 5.2.0

- A page's data is asked for once on first load, with its address. The built first frame was hydrated without the address and asked at once, so `/unit/?id=x` fetched every source that reads `state.id` for an empty id and then for `x`, and a `notFoundWhenEmpty` source got a 404 first. The data now waits for the update right after hydration, which brings the address and the session; under both routers. So a page opened without the id its record needs shows the not-found page, where it stayed loading, and an `initialState` value read from a signed-in person's rows (`"{{budget.currency}}"`) is no longer worked out before they are asked for.
- A rule of one page no longer reaches another through the shared frame stylesheet (see the cli's changelog): the runner reads a scoped text back as the frame wrote it (`scopeSharedStyle`, `sharedStyleTexts`).
- A first frame that arrived after the runner had put the shared rules back (hash routing, a warm cache) was hydrated with empty `<style>` elements and drawn again (React #418). Its rules are put back first.
- The sign-in wall does not take focus on the first load inside a frame the visitor has not touched: the browser refused it ("focus-without-user-activation is not allowed"). It does once they have, and on a page of its own; a navigation moves the focus as before.
- `context.alternates` keeps the address's query and fragment: switching the language on `/unit/?id=7` lost the record, and a list its filter. It follows what the page writes into its address. The language suggestion's link does the same.
- After a change of the query that the page does not read (`?utm_source=`), the page on screen counted as left: it no longer wrote its address, its title or a missing record.
- **An external issuer that rotates refresh tokens no longer signs people out by accident.** Every full load renews the session (the access token is never stored), and two things went wrong:
  - A tab that loaded while another tab of the same sign-in renewed had no way to hear of the new token, and sent the used one; the issuer then ended the sign-in in both. A tab now finds that its token was used and asks the other tabs for the new one; a used token is not sent. For every app, also one with `prompt=login`.
  - A tab gives and takes only the newest token, and a renewal that is about another person is refused.
  - A page left while its renewal was under way lost the new token. The next page now makes one silent sign-in, a full redirect with `prompt=none`, and comes back to the same page, query and fragment. The sign-in goes on as the same one, so a sign-out in any tab still ends all. Never when the app's `authorizeUrl` names a `prompt` or a `max_age`, or a request object that may (such an app still shows the person as signed out), after a sign-out in any tab, on a loopback address, in a frame, without the `openid` scope, or in the middle of a visit. Any other answer than a code is the signed-out page, once.
- **An `authorizeUrl` stated without a `tokenUrl` is used.** The issuer's discovery document replaced both, so an app's own `?prompt=login` was lost without a word. Each stated endpoint wins by itself.
- The rows kept for a page's first frame belong to the person they were read as. A sign-out found only at the next page start, or somebody else signing in, showed the last person's rows for a moment; an answer still on its way could keep them after a sign-out; and in an app with a layout they stayed drawn. Signing in or out now draws the page anew.
- An issuer that is slow or hangs no longer keeps the page blank: the page is drawn after ten seconds at the latest, in a waiting tab too, and the session comes to it when the issuer answers. A request is given up after thirty seconds, so that the other tabs have their turn; it held every tab of the app.
- A renewal of the same person, or a word about the issuer, no longer draws the page anew: it emptied a form in a page without a layout. One that gives or takes a role does, in an app with a layout too, and the rows read before go.
- A code exchange that is answered after the person signed out, or after somebody else signed in, in the same tab, signs nobody in; and a sign-in takes the place of the one before when it begins, so a reload before the answer does not bring the last person back.
- When the page that follows a sign-out cannot be fetched, `onError` hears of it and the not-found page is shown; the page stayed empty.
- A page at an address that starts with two slashes no longer stays blank after a sign-in.
- Signing out in one tab signs out the other tabs of the same sign-in. A separate sign-in in another window stays.
- An issuer that cannot be reached is no sign-out: the refresh token is kept, the page says `bridge.issuerUnreachable`, and the next load or the returning network restores the session. The token was removed.
- A refused renewal in the middle of a visit ends the session, where requests went out without a token; and the rows read as the person who was signed in are dropped whenever a session ends from outside the page.
- `localStorage` holds two notes for this, without a token or anything about the person: `pwapp_pkce_turns:…` and `pwapp_pkce_out:…`. An app that clears `localStorage` in the middle of a visit signs nobody out: the open tab writes the sign-out note back. When no tab did, the next load is signed out.
- Tabs that stay open across the upgrade to 5.2.0 count as separate sign-ins until they are closed: a sign-out in one does not reach the others.

## 5.1.0

- `navigation.json` `account.links[].href` and `account.profileHref` may be the app's word, `{{t('address.orders')}}`, like a link's label: it is read in the visitor's language, then written for the router. It used to reach the page as written. A word that is not set, or that holds an unsafe address, is no link.
- The external issuer's sign-in sends the locale the page is drawn in as `ui_locales` (OpenID Connect Core), and follows a switch of locale. An app that declares no locale sends none, and an authorize address that names `ui_locales` itself keeps its own. `createAuthBridge` takes it as `locale: () => string | undefined`, `buildAuthorizeUrl` as `uiLocales`.
- An issuer or endpoint stated as a path (`/_host/oidc`) is read against the page. Since 4.1.0 it was refused as no https address, so the local stand-in issuer of `pwf dev` and `pwf run` signed nobody in. A path on a plain `http` page other than a loopback one is still refused.

## 5.0.1

- An account link label written as the app's word, `{{t('nav.orders')}}`, is looked up in the visitor's language like the other account words; it used to show as written.
- Interaction: an action may take array inputs (`{ type: "array", items: { type, enum? }, minItems?, maxItems }`, at most 64 values of one scalar type). The descriptor check refuses an unbounded, nested or extra-keyword array; the input check refuses a value out of its bounds, type or enum. The tool projection lists it as the same JSON Schema.
- Interaction: the built-in `navigate_page` takes an optional `query` (`key=value` pairs joined by `&`, percent-encoded ASCII, at most 256 characters; no `#`, `/`, `?`, space or control character) and opens the page with it (`solution?id=bpm`); its value is `{ page, query }`. A malformed query is `invalid_input`.
- `registerInteraction(descriptor, handler, { accept })`: `accept(input)` checks an input beyond its schema; a refusal is `invalid_input` and the handler does not run (`RegisterOptions`).

## 5.0.0

### Since 5.0.0-next.1

- Two duplicated tabs booting at the same instant keep their session: the boot restore reads the refresh token when its cross-tab turn comes, and a booting tab applies its twin's rotation to the token it stored.
- The built-in `navigate_page` interaction reports a navigation that happened as done (`{ ok: true, value: { page } }`); it ran inside the call and came back `outcome_unknown`.

### Since 5.0.0-next.0

- A duplicated tab keeps its session when another tab rotates the refresh token: every redemption takes one Web Lock named for the app, and a rotated token is posted on a BroadcastChannel to the tabs that still hold the one it replaced.

### Breaking changes

- `auth.json` `redirectPath` is removed: the runner never used it as a redirect address, and a callback is recognised on any page. The embed build fails on an import of `next` instead of standing in for `next/image`.
- `project.json` `surfaceReceiptFiles` is required; no receipt path is inferred. A page without an entry fails when it is requested.
- The renderer bundle seeds no `@pwfabric/authoring` global (`__pwfabric_sdk`).
- `@pwfabric/embed` is removed; import from `@pwfabric/runner/embed` (`embed.js`, `static.js` from `@pwfabric/runner/embed.js` and `@pwfabric/runner/static.js`).

### Added

- The runner loads the app's capability modules (`capabilities/manifest.json`, locked by `manifestLocks.capabilities`) through the renderer bundle before the first page is drawn; the static first paint registers them so helpers draw in the first frame.
- `defaultBlockDecision` follows the build's `execution` decision: `trusted`/`native` and `isolated`/`view/1` load, any other isolated profile is blocked.
- Interaction writes take an idempotency key: a completed write retried with its key returns its first result without running again; after `outcome_unknown` the retry runs and the handler receives the key (`InteractionCall`) for its backend; the same key with another input is `invalid_input`.
- The static first paint draws a `mount` block's `html()`.
- Block and engine trust: `authorizeBlock` and `authorizeEngine` on `runApp` and `mountApp`, and `authorizedBlocks(registry, authorize)`. Default (`defaultBlockDecision`): a module with an integrity, which the renderer verifies before evaluating it, is trusted; one without is blocked. A blocked block type or engine is said on the console, never dropped silently. Trusted modules are still fetched ahead (`warm`).
- `manifestLocks` on `runApp` (written by `pwf build` into the boot script): the blocks and engines manifests must hash to the build's before the app mounts.
- Interaction 1.0 (opt-in, `interaction` on `runApp`/`mountApp`): `AppInstance.interaction` (observe, invoke, subscribe), `registerInteraction` for the host, a `navigate_page` operation over allowed pages, trusted block publication (`pw:publish`), and `createMcpToolAdapter`, a transport-free tool projection. Deny by default; every write needs the host's confirmation.
- `onInstance` on `runApp`: the mounted handle for the trusted boot caller.

### Fixed

- The routers detach their `hashchange`/`popstate` and click listeners on `stop()`; `unmount` releases the page's surface and runs every cleanup in reverse order even when one throws; a failed first route unmounts the instance.
- **A page that was navigated away from is unmounted.** `mountApp` drew the next page over the old one without unmounting it, so the old page's blocks kept their effects and window listeners (one `resize` listener per page left). The previous page's root is now unmounted before the next is drawn.
- **`hashAddress` and `pathAddress` release their `window` listeners** (`hashchange`, `popstate`) when the last subscriber leaves, and have a `dispose()` that `mountApp` calls on unmount.
- The first frame no longer draws the signed-out state. Who is signed in is not known to the build, so the account control (`navigation.account`) is drawn as `{ state: 'unknown' }` in the static first frame and in the render that hydrates it; the client fills it in once the session is known. `AccountProp.state` gains `'unknown'` (the prop then carries nothing else; a block that does not know the state draws no account); `PageContext` gains `accountUnknown`, and `FIRST_FRAME_SESSION_UNKNOWN` names it.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

### Added

- Absorbs `@pwfabric/embed` (ADR-231). Its source moved to `src/embed/` with its history, and the package exports:
  - `@pwfabric/runner/embed`: everything `@pwfabric/embed` exported, under the same names (`render`, `renderFat`, `loadThin`, `autoload`, `buildFatHtml`, `mountSurface`, `loadBlocks`, the types, and the default `PWFabric`);
  - `@pwfabric/runner/embed.js`: the self-contained browser bundle `dist/embed.js` (the same entry and esbuild options, with the same bytes as before apart from the module paths of the renderer's own sources);
  - `@pwfabric/runner/static.js`: the build's static first paint, `dist/static.js`.
- `react` and `react-dom` (18 or 19) are optional peer dependencies: only `@pwfabric/runner/embed` needs them. `runner.js` and `embed.js` need none.
- `THIRD-PARTY-NOTICES.txt` (the renderer's bundled third-party notices) ships with this package.

### Changed

- The `@pwfabric/authoring` import map entry (`__pwfabric_sdk`) is seeded from a compatibility module inside the bundle (`src/embed/authoring-compat.ts`): the runtime plus `defineBlock`, as before. `@pwfabric/authoring` is frozen (last published 4.3.0) and removed in 5.0; nothing here installs it.

## 4.3.1

Never published; these changes ship in 4.4.0.

### Security

- The runner tells the data service which base each credential ref belongs to (its own API, or a base the app declared); a ref it does not know gets no token, and a request must be under that base.
- Theme tokens are checked where they reach the shell's `<style>` or the chrome's inline style, like the runtime's (see its changelog).
- In a page where a host brokers the tokens (`window.__pwfabric_getToken`), the runner never writes the OAuth refresh token to `sessionStorage` (it stays in memory), drops a stale one, and does not restore a session from storage; the host is always asked for the token.
- A library file larger than 1 MB (`MAX_READ_BYTES`, the same as a write) is not read: the bundled copy is used.

## 4.3.0

No changes in this package; released with the rest of the engine.

## 4.2.0

### Added

- The path and hash routers and the hash and path address adapters dispatch `pw-locationchange` on `window` (`detail.href` is the new `location.href`) once per address change: a followed link, an in-page jump, a route change, `popstate`. See the README.

## 4.1.1

No changes in this package; released with the rest of the engine.

## 4.1.0


### Breaking changes

- The sign-in gate has no `google` or `github` button: `gate.provider.google` and `gate.provider.github` are removed from `RUNNER_MESSAGE_IDS`, `PROVIDER_LABEL_METHODS` is `['password']`, and the buttons stand in the order the app declared them (no built-in order). Migration: declare each as a provider (see contracts); its button is worded by the app's message under the provider's `labelKey`, else by its `label`.
- `PwappProviderButton.method` is a `string` (the declared provider's `id`), not a `SocialMethod`.
- `RUNNER_MESSAGE_IDS` gains `auth.error.email_missing` (a provider gave no verified e-mail), and `AUTH_ERROR_CODES` gains `email_missing`; `pwf validate` asks for it in an app with a provider.

### Changes

- Added: `PwappProviderButton.label` and `.labelKey`; `providerLabel(say, method, button?)` words a provider button.

### Security

- The runner never attaches a token to a non-loopback `http:` address and says why: the sign-in endpoints (`resolveEndpoints` refuses an `http` issuer, authorize or token endpoint), the declared API bases (`declaredBasesOf` skips an `http` `apiBase` or connection `resource`, and logs it), and the library address of an app file (read and save). Loopback (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`) stays allowed for local development.
- Edited app files are judged by the stricter edit policy (see contracts): only appearance, navigation, the layout and page receipts and messages can come from a library.

## 4.0.0

### Breaking changes

- The door token is no longer asked for `<audience>/.default`. `PwappAuth.doorScope` names the scope; `doorScopeOf` reads it (it used to build it from `audience`). Migration: an `auth.json` that declares `audience` for the platform door adds `"doorScope": "<audience>/.default"` (or the scope its issuer uses). Without `doorScope`, `getDoorToken()` answers undefined.
- The host token seam `window.__pwfabric_getToken` is called with the resource the caller asked for, or `auth.json` `resource`, or `undefined`; it was always called with one vendor's API address. A host that answered only that address answers `undefined` (or reads `auth.json` `resource`).
- The sign-in gate has no `microsoft` button: the message id `gate.provider.microsoft` and the method in `PROVIDER_LABEL_METHODS` are removed. Migration: an app that signed in with that provider declares it as an external OIDC issuer.
- The sign-in gate has no `phiwebs` button: the message id `gate.provider.phiwebs` and the method in `PROVIDER_LABEL_METHODS` are removed, `PwappProviderButton.method` is a `SocialMethod`, and the buttons stand Google, then GitHub. Migration: an app that signed in with that account declares it as an external OIDC issuer.
- A block id with the word `altbilgi` is no longer taken for a footer; name it `footer`.

### Changes

- Added: one access token per resource (RFC 8707). A connection in `connections.json` may name its `resource`; `AuthBridge.getAccessToken(resource)` returns the session token for no resource or the app's own `auth.json` `resource`, and for any other redeems the refresh token with `resource=` on the refresh grant, keeps each token until 30 s before it expires, shares one request per resource and runs redemptions one after the other (a rotated refresh token is carried forward). A session with no refresh token, or a refresh the issuer refuses (4xx), ends the session and the visitor is asked to sign in again; an issuer that cannot be reached does not. The host token seam receives the connection's resource. A connection that names none behaves as before. The authorize, code and refresh requests carry `resource=` when `auth.json` declares one.
- Added: a `rest` source needs no `authProviderRef` under a declared base: an issuer app's `auth.json` `apiBase`, or a connection's `resource` that is an absolute address, carries the visitor's token (that resource's) for every request under it (`declaredBasesOf`, `declaredBaseOf`). Nothing else is ever answered. Declaring `apiBase` also makes a connector-less entity source the app's own records at `<apiBase>/records/…`, as it is for a host's base.
- Added: `PwappConnection.resource`; the entity facade registers a second connection's entity type as `<connection>::<type>` instead of failing, and says a connection name declared twice.
- Added: an app can be mounted into an element of a page that is not its own: `mountApp({ target, source, blocks, address, session, services, appearance, onTitle, onNavigate, onError })`. `runApp` is `mountApp` plus the document, the browser address and the dynamic block source; its options and behaviour are unchanged.
- Added: address adapters (`memoryAddress`, `hashAddress`, `pathAddress`, `prefixedAddress`) and a hosted router (`createHostedRouter`) that reads and writes the host's address through an adapter and never touches `location`, `history` or `document`; links the app authored as absolute paths are its own addresses; an unmounted app tells the host nothing. A per-instance host registry (`hostOf`, `registerHost`, `APP_ATTR`) replaces module state.
- Added: the block registry, one interface with two sources: `dynamicBlocks` (fetch, hash check, `blob:` import: a standalone page) and `staticBlocks` (modules the host already carries: nothing is fetched or evaluated from the app's folder).
- Added: `app.json` (`parseAppManifest`) and the one check that decides whether a host can open an app (`checkApp`: `opens`, `needs-consent`, `separate-sign-in`, `unsupported-here`, `needs-newer-hub`, `no-access`) over the host's `HostCapabilities` (identity, issuer, scopes, consentable scopes, server, engine version, blocks, groups). `requires.resources` lists the API addresses a token may be handed out for and is required when `scopes` are asked for: there is no default resource. `scopedSession` hands a child app a token only for the resources it declared (a request that names none is answered for the first one), no door token and no sign-in of its own. Titles and descriptions are text by locale tag.
- Added: the app library (`createAppLibrary`, `httpLibrarySource`): cards from a source of app folders (one `app.json` read per app, an app `bundle`, block warm-up and prefetch), `library.check(appId)`, `open(appId, …)`, `audience` (an app is hidden from people outside its groups and not opened by its address either), host settings per app (`host.followTheme`, `host.followLanguage`; `followColorScheme`, `HostAppearance`), embedded services (the host's bell and account menu replace the app's), and `hub.address` for child apps.
- Added: links to sibling apps (`app:<appId>/<page>`), resolved by the host (`toHref.app`, `AppLinks`) or by `navigation.json` `apps`; an unknown app leaves the link as written.
- Added: `globalThis.__pwfabric_appfiles_io` = `{ policy(), bundled(file), read(file), write(file, text) }`, the host surface an administration block uses to read and save the app's declared files in a library (a block never fetches and never sees the token). `write` takes only a declared path, judges the text against the shipped copy with `checkEditedFile`, then PUTs it with the signed-in user's own token and refreshes the remembered copy of that identity.
- Added: the PKCE sign-in sends a `nonce` and refuses an ID token that does not carry it; `AuthBridge.getAccessToken(resource?)`; the session pill shows the person's name, never the e-mail; the session data cache does not keep `blob:` addresses; own-records aggregate sources send `groupBy`.
- Changed: the library appearance is read beside the facade, so only the first frame waits for it; words, renderer and library appearance load together; a hosted app's host session is its door (account menu, create menu and bell show in the hub).
- Fixed: a host block module that was started loading before the renderer had seeded the JSX runtime is tried again when the page needs it, instead of failing for good.
- Fixed: an app id must be a plain folder name before the library opens it; on an app with several languages the sign-in wall is drawn again once the words arrive.

## 3.15.0

- Licence: from this version the Additional Use Grant covers production use only by an individual acting for themselves, for non-commercial purposes; every other production use needs a commercial licence. The grant defines its terms; see `LICENSE` and the repository's `LICENCE.md`. Versions up to 3.14.3 keep the grant they were published with. The `LICENSE` carries the full official Business Source License 1.1 text, and names the registered company as the Licensor.

## 3.14.3

- Fixed: the runner reads the shared stylesheet it needs for its markers from the browser cache (`fetch(…, { cache: 'force-cache' })`) instead of downloading it a second time; the file name carries its content hash.

## 3.14.2

- No changes; released with the other packages at 3.14.2.

## 3.14.1

- Fixed: on the not-found page and the sign-in screen, which are not routes, a fragment-only link stays as written (`#main`) in the first frame and after hydration, matching the built page.

## 3.14.0

- No changes; released with the other packages at 3.14.0.

## 3.13.0

- No changes; released with the other packages at 3.13.0.

## 3.12.0

- Added: focus moves to the new page and it is announced after client-side navigation; `<html dir>` follows the locale drawn, with `lang`.
- Fixed: an in-page anchor link moves focus to the element it names.
- Fixed: the runner's not-found page is a main landmark with full-contrast words and a 44px way back.

## 3.11.0

- Added: a page whose receipt says `noindex: true` carries `<meta name="robots" content="noindex">`, written or removed on each navigation like the description and canonical.
- Fixed: moving to another record of the same page (`/product?id=a` → `?id=b`) draws the page anew from its seeds instead of keeping the layout mount, so no state of the last record (a chosen variant, a quantity) carries over. A query change that is not the address seed (`utm_*`) still updates in place.

## 3.10.0

- Added: the pages' `sessionState` keys are kept in the tab's `sessionStorage` under `pwapp_state:<appId>` (at most 64 000 characters of JSON per app). A page is seeded from them under the address's seed; the first frame is not.

## 3.9.0

- Changed (upgrade note): `shellModePolicy` reads an unstated policy as the renderer does — `system` when the appearance carries a non-empty `darkTheme`, else `light` — so the sign-in gate and the session pill are dark exactly when the page is. It returns a stated `system` too.
- Fixed: the sign-in gate’s password form labels each field visibly (`<label for>` with the app’s `gate.email`, `gate.password`, `gate.name` word, in a start-aligned `.pwapp-gate-field` row); the placeholder is gone. A field the app left unworded is still named by its message id.
- Fixed: the app’s own sign-in screen (`signInSurfaceId`) gets no account control while nobody is signed in, so it shows one “Sign in”, its form’s. `PageContext` takes an optional `signInSurfaceId`.
- Added: `navigation.json` `account.placement` takes a list of block types (`["bottom-bar", "navbar"]`); the control is injected into every listed type. A single value reads as before. The type widens: `PwappAccountDeclaration.placement` is `AccountPlacement | readonly AccountPlacement[]`, and `applyAccountToSurface` takes the same — code that reads the field must accept a list.

## 3.8.0

- No changes; released with the other packages at 3.8.0.

## 3.7.0

- Changed: the theme presets a bare `"use": "<theme>"` resolves to are regenerated from foundation 3.0.0 — `theme-base`, `theme-zinc`, `theme-paper`, `theme-ember`, each with its base merged in (they had not been synced since the first public release).
- Changed: a project appearance merges `blocks` per block and per token, and a document that states its own ground drops the preset’s block colours.

## 3.6.1

- No changes; released with the other packages at 3.6.1.

## 3.6.0

- No changes; released with the other packages at 3.6.0.

## 3.5.1

- No changes; released with the other packages at 3.5.1.

## 3.5.0

- Added: the shared layout receipt wraps every page, and its blocks stay mounted from page to page.
- Added: multiple locales in one app: the first path or route segment picks the locale, links by page key resolve to the drawn locale, each page fetches only its own words, and a suggestion strip fixed at the bottom of the viewport offers the visitor's language after hydration (never an automatic redirect).
- Added: plan `scripts` load once, after the first page is drawn and only once their consent category is granted.
- Added: the visitor's colour scheme is stored and applied before first paint.
- Added: the title template composes document titles.
- Changed: under path routing only the app's own pages are routed; other same-origin paths go to the browser. Fragment-only links resolve against the current page.
- Changed: shared frame styles are filled back from the shared stylesheet before hydration.

## 3.4.0

- Changed: the runner adopts the static first frame at every width (the 639 px gate is gone) and removes the build's layout stylesheet once the real render is in place.
- Added: in-app navigation updates the document title, description and, under path routing, `canonical`.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- Fixed: a block or engine `moduleUrl` resolves against the app's folder — the folder `blocks/` and `engines/` sit in — not against the page. The runner makes every manifest entry absolute once, when it reads the manifest, and the block loader, the preload and the engine registry use that address. A page at another path than the app's files (an app placed in a page elsewhere on the site, files on a CDN, a sub-folder) no longer asks for every module at the wrong address. With the shell in the app's folder the addresses are what they were (envelope §5).

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- Fixed: an app with no way in (no `auth.json` method, no issuer) draws no session bar, so `pwf dev` no longer names `pill.region` as a missing message there. `mountSessionPill` takes `door`.
- Added: a page that names its own appearance wears it: the renderer is handed the receipt's `appearance` when it carries one, else the app's. `projectAppearanceRef` reads both (`appearance-ref.ts`). The runner names the page it draws on `<html data-pw-page>` (`PAGE_ATTR`) and removes it on its own not-found page.
- Added: an engine manifest entry's `export` reaches the engine loader, so a provider facet is built from its own export of its vendor's shared module.

## 3.0.1

- Changed: the runner draws no default words. `RUNNER_MESSAGES` and `NEUTRAL_MESSAGES` are removed; `RUNNER_MESSAGE_IDS`, `NO_MESSAGES`, `labelWith` and `RENDERER_MESSAGE_IDS` are exported. A message the app does not set is drawn empty, a control left without a name is named by its id, and `pwf dev` names each missing id in the console once (#61).
- Fixed: for an app with a way in, the first frame is marked `pending`: a `requiresSession` source stays loading until the session is known, so a signed-in visitor no longer sees the signed-out prompt first (#61).

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- `runApp({ locale })`, the Turkish runner copy, `RUNNER_COPY`, `copyFor`, `RunnerLocale`, `RunnerCopy` and `ProviderLabelKey` are removed; use `RUNNER_MESSAGES`, `runnerMessages`, `NEUTRAL_MESSAGES`, `RunnerMessages`, `RUNNER_MESSAGE_IDS`. Runner components take `messages` instead of `locale`. `applyGreeting` and `applyAuthToSurface` are removed. A refused sign-in shows `session.refused` (#49).
- `accountActionOf` / `AccountAction` are removed; `auth:*` actions reach the runner through the renderer's `identity.onAction`. `AccountControllerDeps.openGate` → `openSignIn(mode)`. A door without `registration: "open"` offers no sign-up (#50).
- `doorOf` and `declaresBridge` are removed; use `firstFrameDoorOf(project)` (#57).
- A page drawn into a static first paint is hydrated, not drawn again (#52, #57).

### Other changes

- Added: the app's own sign-in page (`project.json` `signInSurfaceId`), drawn inside the shell in front of a required app or when an `auth:*` action has nothing to send. The session bar is an `<aside>` landmark with 44 px buttons, drawn only when the app has no account control or sign-in page (#50).
- Added: `first-frame.ts` (`pageBlocksOf`, `pageSurfaceOf`, `firstFrameOptions`, `firstFrameAuthState`, `firstFrameLocale`, `firstFrameDoorOf`), shared with the build (#52, #57).
- Changed: `navigate` is followed through `router.follow`, as a link is; an empty `activeHref` marks no nav item (#51).
- Changed: the session probe treats an answer without a token as no session (#57). Own-records sources carry `requiresSession` (#58).
- Changed: block modules are preloaded once (`as="fetch"`); the runner skips modules already preloaded (#57).
- Fixed: a page painted at build takes the address (`?id=` and other keys) after hydration, so a record page opened at phone width loads its record instead of showing not-found (#60).

## 2.2.0

- Fixed: under the hash router, an in-page anchor (`href: "#rsvp"`, a button's `location.href = "#rsvp"`, a `navigate` to `#rsvp`) keeps the page in the address — `#/session?id=1#rsvp` — so a reload or a shared link lands on the same page at the anchor (it opened the entry page). A link click adds one history entry; `#` alone goes to the top of the page shown. Under the path router an anchor stays on the current path and query instead of resolving against `<base href>`. A jump within the page scrolls smoothly (instantly under `prefers-reduced-motion: reduce`).
- Added (minor): the page title follows a title with expressions (`onTitle`): `document.title` is the app title while the record loads or is missing, then `<App> — <Page>`. Likewise each page's `<meta name="description">` (`onDescription`); `PwappProject.description` is the app's own, used wherever a page states none.
- Added (minor): `PwappProject.locale` is passed to the renderer as `locale`.
- Added (minor): the app's own not-found page — `PwappProject.notFoundSurfaceId` — is drawn like any page, inside the app's shell, when the address names no page or a `notFoundWhenEmpty` source finds no record (same address). The runner's own not-found page is the fallback only.
- Added: a split shell's selection and the `urlState` keys are read from and written to the route's query (`#/reference?endpoint=x`), and the selection is seeded as page state.
- Fixed: a link to `pwpack/media/<file>` is not rewritten as a route; an anchor lookup falls back to `[data-block-id]`.
- Changed: the fallback session pill is a bar docked in the page flow after the app; it no longer covers content.
- Changed (behaviour, hosts that serve a pwapp must act on it): the runner loads the renderer itself, the first time it draws a page — `runApp({ renderer })`, default `'./assets/embed.js'`; a page that defines `window.PWFabric` already keeps its own. A visitor held at the sign-in gate never downloads it. `runner.js` has no static import of a shimmed specifier (link rules are bundled from `@pwfabric/runtime/render/links`; `createConnectorEngineRegistry` and `zod` are dynamic imports; the preview bridge checks its message shapes by hand). Before taking the previous page down it waits for the next page's block modules (`PWFabric.loadBlocks`).
- Changed: the runner asks for `pwpack/auth.json` only when `project.json` `identity.door` is not `false` (no more 404 for an app built without a sign-in host).
- Changed: `runner.js` is minified (119 KB → 86 KB) and ships no source map (`sourceMappingURL` stripped).

## 2.1.0

- Fixed: `rewriteHrefs` leaves a link that starts with an expression as written; `linkHrefFor(entry, toHref)` rewrites it once resolved, the same way.
- Changed (behaviour, changes the documented default): an `entity` data source with no `connector` reads the app's own records of its `entityType` (data-protocol §2.2). Until now the runner bound it to a connection named `graph-lists` (Microsoft SharePoint lists), contradicting the spec's examples and `pwf dev`. Now:
  - with the app's own API base known (`ownApiBaseOf(auth)`), the source is served from the record endpoints exactly as `pwf dev` serves it: `{ kind: "rest", method: "GET", endpoint: "<base>/records/<T>", authProviderRef: "<base>", returns: "data" }`, an aggregate at `/records/<T>/count` or `/records/<T>/aggregate?fn=&field=&filter=`;
  - without one, no facade is built for it and it draws its `fallback`.
  A connection — `graph-lists` included — serves a source only when the source (or its form binding) names it. An app that relied on the implicit `graph-lists` default must name `connector: "graph-lists"`.
- Added: `ownRecordsSource`, `ownRecordsCapabilities`, `ownRecordsReceipt` (the pure rewrite) are exported.

## 2.0.0

- Changed (breaking): `zod` is a peer dependency at `^4.6.6` (was `^3.23.0`). zod 3 has no fix for GHSA “Zod can exhaust memory while validating oversized constrained collections”. A project on zod 3 stays on 1.x.

## 1.2.0

- Fixed: a session from a provider sign-in (`startUrl` + `gatewaySessionUrl`, e.g. method `phiwebs`) is sent as `Authorization: Bearer` on the app's own record requests, as a password session always was. The app's API base is derived the same way for every sign-in method: `auth.json` `apiBase` when stated, else the first door address with its route removed (`loginUrl` − `/login`, … `startUrl` − `/_auth/start`, `gatewaySessionUrl` − `/_auth/session`). A ref that is not that base still gets no token.
- Fixed: a sign-in that comes back refused (`?auth_error=`, e.g. Cancel on the platform screen) is shown on an app that does not require sign-in too: the sign-in dialog opens with the message. It was shown only on a required app's wall.
- Added: optional `PwappAuth.apiBase`; `ownApiBaseOf(auth)` and `isOwnApiRef(ref, base)` are exported.

## 1.1.0

- A form binding's `successRedirect` and a `navigate` action's `url` are rewritten like hrefs, so a hash-routed app stays inside the app.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Added: `runApp({ version })` — every file read under `source` (the envelope JSON and the receipts) is asked for as `?v=<version>` (`&v=` after an existing query), so a page never mixes two publishes' files out of a cache. `withVersion(url, version)` is exported. Without `version`, nothing changes.
- Changed (breaking): the provider button for a PhiWebs account is `{ method: 'phiwebs' }` (was `host`): `PwappProviderButton.method`, `ProviderLabelKey` and `RunnerCopy.gate.providers.phiwebs` follow. It still stands first and still reads "Continue with your account".

## 1.0.0-rc.1

- Removed: `mountLoginButton` (deprecated; use `mountSessionPill`).
- Ships type declarations; `exports` lists `types`. `zod` is a peer dependency (`^3.23.0`).
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.

## 1.0.0-rc.0

First release under the @pwfabric scope.
