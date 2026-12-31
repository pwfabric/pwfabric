# @pwfabric/cli

## 5.6.0

- **An install with npm or `npx` takes the same dependencies every time.** The package ships an `npm-shrinkwrap.json`: `npx @pwfabric/cli@5.6.0` installs the versions this release was published with, on every system, and no longer the newest ones its ranges allow on that day. pnpm and Yarn do not read the file; there your own lockfile decides, as before.
- Fixed: `pwf validate` no longer reports `FIELD_UNKNOWN` for a prop that takes the name of a page state key or a storage key, when the block's manifest says so.
- Ships foundation 4.5.0: the `color` of a `text` takes a binding.

## 5.5.0

- Added: **`pwf archive [dir] [--out <file|folder>]` writes the built app as one `.pwapp` file.** It packs what `pwf build` wrote, needs no `tar` program and gives the same bytes on Windows, macOS and Linux. A folder with no build (`OUTPUT_MISSING`) or with a file missing or changed since the build (`OUTPUT_INCOMPLETE`) is refused by name, and so is an app larger than a reader opens. `.pwapp` files packed with `tar` still open.
- `pwf create` writes `*.pwapp` into the new app's `.gitignore`, and a `.pwapp` in an app folder's root is not reported on.

## 5.4.0

- Carries `@pwpack/foundation` 4.4.3. Needs the core packages at 5.4.0 or later.
- Added: **`frameAncestors` in `app/plan.json`, the sites that may show the app in a frame** (`["https://hub.example.com"]`). Every built app says `frame-ancestors 'none'`, so an app meant for an intranet page needed its `_headers` edited after each build. Each entry is an exact `https` origin: a wildcard, a keyword, `http`, a path or a repeated entry is an error of `pwf validate` and `pwf build` (`PLAN_FRAME_ANCESTORS_INVALID`), and the app then opens to no site. Without the list nothing changes: no site may frame the app. The app's own media can be framed by the listed sites too, so a PDF the app shows in place still opens while the app itself is in a frame.
- The first-paint script notes a visitor who scrolls before the runner has started (see the runner's changelog). Its text changed, and with it its hash in the policy.

## 5.3.3

- Needs the core packages at 5.3.3 or later, so a built app carries the runner that asks past the browser's cache once when a manifest of the previous build is still there (see the runner's changelog). `@pwpack/foundation` stays 4.4.2.

## 5.3.2

- Carries `@pwpack/foundation` 4.4.2.
- **`pwf validate` and `pwf build` warn when a `{{…}}` reads a name nothing on the page provides** (`EXPRESSION_NAME_UNKNOWN`, PWF6115). `Write {{Product}} here.` was drawn as "Write  here." without a word. The warning names the block, the prop and the way to write the braces as text: `{{'{{'}}Product}}`. It also finds a misspelled source id. An expression that allows for a missing name (`x ?? 'y'`, `!x`, a comparison) is not judged.
- **A redirect is refused only from an address the build writes.** `pwf validate` and `pwf build` refused one from the entry page's own key (`/home` to `/`), which is served at `/` only, and in an app that routes by hash one from a page's old address to its route (`/menu/` to `/#/menu`), as pwapp-format §2.6 advises. `pwf validate` does not know the router, so it refuses what is served under every one and notes a redirect that only hash routing takes. `pwf build --router path` still refuses it, also at a locale's own address (`/tr/yemekler/`), which validate let pass without a word.
- `pwf pack` and `pwf add` leave a credential-like key of a connection (`CREDENTIAL_DROPPED`) out of the archive and the cached copy, as the build already did; it was reported as not published and still packed. The file in the folder is not changed. A folder that holds such a key gets another content hash than before.
- `CREDENTIAL_DROPPED` also covers, in the build and the archive, credential-like keys beside a connection's `config` (`token`, `headers`), members of `engine.auth` other than `type`, and the forms `api-key`, `access-key`, `private-key` and `subscription-key` (with `-`, `_` or neither).
- File names and values of a pack or an app reach the terminal without control characters: findings and failures are printed as one line each (the stack of `pwf dev --debug` keeps its lines), and any other output is cleaned when it goes to a terminal. A pipe or a file still gets the exact text.
- **Security: a theme value, an inline style or a font description that could end its rule is not written into `theme.css` or the first frame's layout stylesheet.** A theme value left out is a warning of `pwf validate` and `pwf build` (`THEME_VALUE_UNSAFE`); valid CSS is written as before.
- A pinned pack's icon that cannot be read, or is over the 32 KB an icon may be, is a warning (`APP_ICON_INVALID`); it was left out without a word.

## 5.3.1

- Added: `issuer.endSession` of an external issuer's `auth.json` is written into the envelope, so signing out can end the issuer's session too (see the runner's changelog). The policy of the page is unchanged by it. The issuer stand-in of `pwf dev` answers `end_session_endpoint`.
- A command whose reader leaves early (`pwf build --help | head`) no longer ends with an `EPIPE` stack trace. The rest of its output is dropped, the command finishes its work, and its exit code is the command's own.
- Carries `@pwpack/foundation` 4.4.1.
- `pwf validate --edited` judges a font stack in linear time (see the contracts' changelog).

## 5.3.0

**Behaviour changes for 5.2.0 apps.** What an app may need to change when it moves to 5.3.0 (each is in the package entries below):

- New words: see the list of words an app may now be asked for, below; `pwf validate` names the ones its pages show (`MESSAGES_MISSING`).
- `map` refuses an expression that is not written in the page (`MAP_EXPRESSION_COMPUTED`): write it as text and pass outer values as a third argument (`map(rows, 'item.x * rate', { rate: state.rate })`), or read a field with `pluck`.
- `filter … eq null` matches empty values; keep an "All" choice as `""`.
- `formatDate`: `a`, `h` and `H` are tokens (quote literal letters), and `YYYY`, `YY`, `DD`, `D` are too.
- A `{{…}}` in `style`, in `titleTemplate` or in `staticData` is not resolved (an error, refused, a warning).
- A block node member nothing reads is warned of (`BLOCK_KEY_UNKNOWN`); `loadingWhen` / `errorWhen` get a note.
- `pwf dev` signs in as `dev@example.test` (was `dev@localhost`).
- A `create` or `update` `write` with no `values` outside a form's `onSubmitAction` (on a kit block or a behaviour) is an error (`WRITE_VALUES_MISSING`); inside a form it sends the submitted fields.
- A `when:true` behaviour runs page actions only (`WHEN_TRUE_ACTION_REFUSED`).
- A capability action's `capability` and `action` must be written as text.
- In a write's `onSuccess` / `onError`, a string that reads `state` sees the state after the write (its statusKeys set).
- A required field in a block hidden by `visibleWhen` no longer blocks its form.
- The first frame shows `today()` and `now()` empty until it hydrates; a page that reads them is resolved again every minute.
- A boolean prop that reads a source with no answer yet is `false` (`true` for one that locks) until the answer.
- A child of a block the engine does not lay out gets no default page span; write `layout.span` where one is meant.
- On a page change in a layout, the page's own blocks mount fresh; the layout's live on.
- A link whose page is an expression, or that names a file the server answers (`/feed.xml`), is written as resolved or as given.
- The public bundle budget is raised to 185,000 bytes (gzip) for the additions of this release.

- `pwf validate` refuses a binding to a root a prop's `bindableFrom` does not name (`BLOCK_PROP_BINDING_SOURCE`, an error), and `blocks/manifest.json` carries `bindableFrom` to the renderer.
- The dark rules of a theme colour a theme sets only in its light palette are no longer `initial` (see contracts).
- Ships foundation 4.4.0 (see its README): tabs, accordion, table-of-contents, modal, toast region, table and form.
- The development host keeps an entity field's `minLength`, `maxLength` and `pattern` (they were dropped when entities.json was read), so a write breaking them is refused. `pwf validate` warns on a field rule the server cannot keep (`ENTITY_FIELD_RULE`): a length or a pattern on a field that is not text or e-mail, a length that is not a whole number, a pattern that is not a regular expression, a minimum over its maximum, `min`/`max`/`integer` on a field that is not a number.
- `ON_SUCCESS_NOT_RUN` also covers an `onError` (of a write action or a form binding): a `write` or `auth:*` action there is not run either.
- The built `<html>` carries `dir="rtl"` for an app whose one locale is right-to-left.
- Every built app prints dark ink on white: theme.css has a layered `@media print` block that sets the ground and ink tokens over any dark palette and hides `[data-pw-print="hide"]` (app chrome). A dark app printed pale grey on white with its menus and buttons.
- An embed address with spaces inside its braces (`https://host/embed/{{ state.id }}`) gives its host to `frame-src`, as the spaceless form did; the frame was empty. `pwf validate` warns `FRAME_ORIGIN_UNKNOWN` (6109) when an `embed` or `iframe` block's `src` gives no host for `frame-src`.
- `pwf validate` warns `ACCESS_CREATE_CANNOT_ASSIGN` (4106) for a declared role that may create records of a model with a `match` rule but holds no `update` on it without `own` or `match`: every record it creates for someone else is refused (403), as the spec says.
- **One record by id:** the development host serves `entity` sources with `recordId`, and the build marks one `requiresSession` by the `view` reach, not `list`. `pwf validate` reports `SOURCE_RECORD_ID_INVALID` (3008, error) for `recordId` with `query`, `aggregate` or `serverQuery`, or on a `static` or `state` source; `ACCESS_VIEW_MISSING` (4107, error) when the rules name the type but grant nobody `view`; and notes `SOURCE_RECORD_ID_SUGGESTED` (3009, info) for a list that asks for one row by `id eq`.
- `pwf validate` refuses a `{{…}}` in a block's `style` (`BLOCK_STYLE_EXPRESSION`, an error); it was ignored in silence.
- `pwf validate` warns of a member a block node does not have (`BLOCK_KEY_UNKNOWN`): `events` on a button passed in silence and the button did nothing.
- `IMAGE_ALT_MISSING` no longer fires on a picture placed with `alt: ""`, the way to mark it decorative; a picture with no `alt` at all is still reported.
- `PLAN_TITLE_TEMPLATE_INVALID` also refuses a `{{…}}` in `plan.json` `titleTemplate` (`"%s · {{t('app.name')}}"`): the template is text as it stands, so the expression showed as written in every tab title, and `pwf validate` was silent. `pwf build` and `pwf validate` read the template with one function.
- `pwf validate` warns of a `{{…}}` in a `static` source's `staticData` (`STATIC_DATA_EXPRESSION`): the data is bound as written, never resolved (data-protocol §2), so a `{{t('…')}}` there showed as written.
- A base font size in `rem` (`typography.baseFontSize: "1.125rem"`) is applied once: it was set on both `html` and `body`, so the body measured it against the html size (20.25px for 18px).
- The development account's e-mail is `dev@example.test` (a reserved test domain), which an `email` field accepts: `dev@localhost` was refused, so a rule matching the caller's e-mail could not be tried in `pwf dev`.
- The build paints each first frame with no clock (`today()` and `now()` empty), so its hydration matches and the visitor's day follows (see runner).
- `pwf_describe_block` lists the words a block reads of the app (`definition.messages`) and when each is read, in its text and as `messages`: a placed block whose word the app had not set (a picture map's `ui.map.highlighted`) was found only by `pwf validate`.
- `pwf validate` reports a redirect from an address the app serves (`PLAN_REDIRECT_INVALID`, PWF1306: the entry `/`, a page's address, the engine's folders), as `pwf build` does: validate said 0 errors and the build refused.
- A build cut short no longer blocks the next one: `publish.json` is written first, and an output folder without it but with the engine's own files (`pwpack/project.json`, `shims/runtime.mjs`) is recognised as an interrupted build and replaced. A folder that is not a build is still left alone.
- `pwf font add` advises the stack with the family quoted when its name is not a row of identifiers (`'Baloo 2', sans-serif`).
- `SOURCE_LIMIT_DEFAULT` (PWF3003) is not reported for a source the page only writes to (a form's POST target): it is never fetched, so there is no list to cut off. The rule is the runtime's (`writeOnlySourceIds`).
- A second shipped family for another script is used: the stand-in (`"<Family> Fallback"`, a local font with no unicode-range) comes after the last shipped family at the start of the stack, not right after the first. `"Caveat Brush", "Aref Ruqaa"` drew Arabic in the stand-in's Arial and never asked for the Arabic file.
- **Security:** the CSP takes an origin only from a value that is an address a browser loads: its host written as a host name or IP (with a port), parsed by `new URL` to the same host. A field's `pattern` `https://.+` opened `img-src https://.+`, and `https://example\.com/.+` would have opened `https://example`. `pattern` and its like are words.
- `WRITE_VALUES_MISSING` (PWF3011, error): a `create` or `update` write with no `values` outside a form's `onSubmitAction`.
- **Words an app may now be asked for (Foundation 4.4.0, shipped with this CLI; `pwf validate` names the ones its pages show, `MESSAGES_MISSING`):** `ui.notifications` (toast with mode region), `ui.table.actions` and `ui.table.cancel` (table with rowActions), `ui.table.range` (table with totalRows), `ui.pagination.label`, `ui.pagination.previous`, `ui.pagination.next` (table with pageStateKey), `ui.form.refused` (form with fieldErrors as a list), `ui.sidebar.menu` (sidebar without title: validate now checks pages in subfolders too), and, for a Widgets rich-text editor, its `ui.editor.*` words. The Foundation README lists them with English and Turkish words.
- `WHEN_TRUE_ACTION_REFUSED` (PWF3012, error): a `when:true` behaviour names a write, a capability, a download, an `auth:*` action or a navigate off the app.
- The build writes links to files the app's server answers as given (see runner), and `pwf check --links` checks such a link against the build: a file the build holds passes, one it does not is listed apart ("not in the build, must come from the server", with a count), which is no failure and leaves the exit code as it is.

## 5.2.0

- `hideOn` and `showOn` (and `states`, `conditionalStates`, responsive styles, group states) of a page stay on that page. Two pages that wrote the same rules had them moved to `assets/frame.<hash>.css`, which every page links, keyed by block id alone: a `navbar` with id `top` hidden on two pages was hidden on a third. Such a text is now scoped to the frames that hold its marker, unless every page of the app carries it. The dark palette of a page with its own theme reached the others the same way. A block's own `<style>` keyed by its block id stays in its frames unless every page carries it.
- `assets/theme.<hash>.css` writes a theme's values once for all the pages that wear it (`:root:is([data-pw-page="a"],[data-pw-page="b"])`), not once per page: 74 pages in 4 themes went from 1,068 KB to 80 KB.
- `pwf check --hydration` leaves a page's requests to other origins unanswered, as it does the app's own records. They were refused, so a block shown by `visibleWhen` while or until its rows load left the page and was reported as "painted node(s) drawn again".
- **Every finding has a number**, printed before its code: `PWF2232 PACK_NOT_CACHED`. The code stays the finding's name. `pwf validate --json`, `pwf doctor --json`, the MCP tools' data and the dev server's status carry `number` beside `code`. The list is `@pwfabric/contracts/findings`. A script that reads the printed text by the code at a fixed place must allow for the number.
- **`pwf validate` refuses what `pwf build` refuses**: `ENTRY_NOT_A_PAGE` (in place of the warning `APP_ENTRY_NOT_IN_ORDER`), `EXECUTION_BLOCKED`, `IMAGE_INVALID`, `ORIGIN_INVALID`, `MESSAGES_INVALID` for a message that is not a string, `RECEIPT_INVALID`, `PLAN_HEADER_INVALID`, `PLAN_REDIRECT_INVALID`, `EDIT_POLICY_INVALID`, and `CAPABILITY_NAMESPACE_DUPLICATE` between the app and its packs. `pwf pack` validates, so it refuses them too. No app that builds today is refused.
- **`pwf build` prints every warning of `pwf validate`**, each once; among those it left out were `AUTH_NO_WAY_IN`, `ENDPOINT_NAMES_SOURCE`, `ERROR_BOUND_AS_TEXT`, `FORM_FIELD_DUPLICATE`, `REQUIRES_EXCLUDES_PIN`, `SOURCE_NEEDS_SIGN_IN`, `STATUS_KEY_UNKNOWN` and the look and accessibility findings. No warning stops a build. A refused build lists the warnings too.
- The MCP tool `pwf_build` validates first, as `pwf build` does: an app that only `pwf_validate` refused (a missing message, say) is no longer built by it.
- `PIN_NOT_CACHED`, `PACK_NOT_CACHED` and `PACK_PIN_MISMATCH` give the command `pwf doctor` gives: the foundation is added from the copy shipped with pwf, with no sign-in.
- `EXECUTION_BLOCKED` names its cause once, at the file it is written in: the app's id, the app's or a pack's version, or the one block whose folder name makes an id that cannot run. It blamed every block.
- `STATIC_PAINT_WIDTH` names the block by its type, or by its id's type, or says it is the page; it could name an HTML element (`block "div"`).
- `RUNTIME_CONTRACT_EXCLUDED` suggests the major (`"5"`), as new apps declare it.
- Removed three codes nothing could reach: `PACK_PIN_UNHASHED` (a pin without a hash is `IDENTITY_INVALID`), `RECEIPT_MISSING` (a page without its receipt is `APP_SURFACE_MISSING`) and `FILE_INVALID` (a file of records of the wrong shape is `SEED_INVALID` or `APP_CONTENT_INVALID`).
- **An import the page cannot resolve is refused.** A block or capability that imports a part of a package the page carries, such as `react-dom/client`, is `HOST_SUBPATH_IMPORT`, an error of `pwf build`, `pwf validate` and `pwf pack`; it was a warning of the build, and the block never loaded in the browser. An app with such a block of its own, or that places one of a pack, stops building. Import from the package itself (`react-dom`). What the page provides (`react/jsx-runtime`, `@pwfabric/runtime/data`, …), an import of a type, and a pack's block the app does not use are not refused.
- **`pwf dev` prints what `pwf validate` and `pwf build` report**, errors as errors (`SEED_INVALID`, `AUTH_METHOD_INVALID`, `MESSAGES_MISSING` …) and warnings; it said nothing of them. The page is still served whenever it can be made: only what the assembly refuses is a failed build with the error page, as before. A finding is printed once and then counted (`3 findings as before`) while it stays. `/_pwf/status` carries `served` (`app` or `errors`) beside the findings. A change of findings alone no longer reloads the open page.
- A refusal of any command carries its number and code when it is a finding's: `pwf media: PWF1409 MEDIA_SVG_UNSAFE: …`, `FONT_FILE_INVALID`, `APP_CONTENT_INVALID`, `APP_ADDRESS_CONFLICT`, `IDENTITY_INVALID`, `JSON_INVALID`; only the message was printed. An archive or a folder `pwf add` cannot read is `PACK_UNREADABLE`, with the reason (`GZIP_INVALID`, `LINK_ENTRY`) in the message. The MCP tools' failures carry `number` beside `code`.
- An app folder that cannot be read is a finding of `pwf validate` and `pwf pack`, as of `pwf build`: `APP_UNREADABLE` for a link in it, `UNSAFE_PATH` for a name no pack may hold; `--json` answers with it.
- A cached pack that cannot be read (a link inside it) is `PACK_UNREADABLE` in `validate`, `build`, `pack`, `dev` and `doctor`, with the command that puts the build back. `pwf build` stopped with a stack trace, and `pwf doctor` called the pack not cached.
- `pwf doctor` fails on a folder, or a pinned pack, that declares no `runtime` (`RUNTIME_UNSUPPORTED`), as `pwf validate` does.
- `SEED_INVALID` names the file by its place in the app, not on the computer.
- `pwf upgrade --check` (and `pwf update --check`) lists the words a newer pack build asks this app for that its messages do not set, with the blocks that read them; `--json` carries them as `missingWords`. They were first seen as `MESSAGES_MISSING` after the upgrade.
- `MESSAGES_MISSING` follows `is` and `unless` of a block manifest's `messages`: a word is asked for only where the block's props can make it appear.
- Needs core 5.2.0.
- Ships foundation 4.3.0 (see its README).
- `pwf validate` and `pwf build` report `ON_SUCCESS_NOT_RUN` (PWF6303, warning): an `onSuccess` that names a `write` or an `auth:*` action, or a `capability` action in a capability's own. It is not run there, and was skipped without a word.
- They report `SOURCE_CYCLE` (PWF3007, error): sources whose queries read each other in a circle, so that none can be asked.

## 5.1.0

- **`auth.json` `methods` is checked: an app that still names `google` or `github` stops building.** `pwf validate`, `pwf build` and `pwf pack` report `AUTH_METHOD_INVALID` (error) for a `methods` that is not a list or names anything but `password`. Such a name was accepted without a word and signed nobody in. Migration: remove it from `methods` and declare the sign-in under `providers` (`id`, `label`, `kind`, `clientId` and its addresses), or remove it alone if the app does not need it.
- `pwf validate` reports an `app/host.mjs` that does not compile (`HOST_MODULE_INVALID`, error), as `pwf build` does. The hook is compiled, never run.
- A block that repeats with no `children` (`BLOCK_REPEAT_INVALID`) is a warning in `pwf build` and `pwf dev`, as it is in `pwf validate`; it stopped the build. A `repeat` that is not an expression and a block id used twice are still errors.
- `pwf check --hydration` no longer fails a page drawn from its own receipt for a locale (`plans.tr.receipt.json`) in an app that names no `app.notFound`. Without that name, another page's nested receipt (`docs/intro`) drawn in a page's place is now found too.
- In an app with `locales`, the words `navigation.json` reads (`{{t('…')}}` in a link's label or address) are in every page's words file. A page whose own receipt did not read them showed an empty label, or no link, once it ran in the browser.
- Needs core 5.1.0.
- Ships foundation 4.2.0, with a form `onSubmitAction` that reads expressions (see its README).

## 5.0.1

- A source's `upload.origins` join the app's `connect-src`.
- A connection may declare `origins` (`img`, `media`, `frame`): where the addresses in its data point, such as an API's signed picture links. The build adds them to the policy's `img-src`, `media-src` and `frame-src`; another directive or a value that is not an origin is `CONNECTION_INVALID`, an error.
- `pwf validate` reports what the build reports about `connections.json` itself: a name declared twice (`CONNECTION_DUPLICATE`), invalid origins and dropped credential-like keys.
- An app may ship a host hook, `app/host.mjs` (pwapp-format §2.8): `pwf dev` and `pwf build` compile it like the app's other code (bundled with what it imports from `app/`), serve it as `assets/host.<hash>.js`, and write a boot module that imports it and passes `runApp` its `interaction` options and its `onInstance(instance, { createMcpToolAdapter })`, before the engine's own options. No inline script and no new policy source; a hook that does not compile fails the build (`HOST_MODULE_INVALID`). An app without the file gets the boot it had.

## 5.0.0

### Since 5.0.0-next.1

- Ships foundation 4.1.3 (progress takes the `info` tone in place of `accent`).

### Since 5.0.0-next.0

- An access rule `"rule": "none"` names a model no visitor may touch; it grants nothing and satisfies ACCESS_RULE_MISSING.
- `pwf check --hydration` decides a build with no first paint is skipped before it looks for a browser.
- UNKNOWN_TOP_LEVEL is a note for an app folder's own tooling (scripts/, config/, test/ …, never packed); a name one letter from app/, atoms/, media/ or public/ stays a warning and names the folder meant.
- `t('x.' + expr)` is a computed message id: the page fetches the catalogues.
- APPEARANCE_SHAPE_MIXED (error): appearance.json with "config" and also "use" (or another member) beside it, which was read as "config" alone.
- `pwf media add` takes a file that is not a picture (declared `kind: "file"`), as MEDIA_UNDECLARED tells you to.
- Ships foundation 4.1.2.

Depends on the core with `^5.0.0`.

### Breaking changes

- `pwf create` stands a new app on the foundation pack shipped with pwf (`foundation/foundation.pwpack`, built from the engine repository's `packs/foundation`, Apache-2.0): no sign-in, no network. The PhiWebs market download and the drop folder for a foundation received as a file are gone; `--foundation` still names a folder, a `.pwpack` or a pack id. `pwf_create_app` takes `foundation` as optional.
- Builds 5.0 folders only: `pwpack.json` needs `"formatVersion": "1.3"` (or a later 1.x) and `"runtime": "5"`, and the canonical layout. See MIGRATION-5.md.
- A pinned pack is compiled only when its cached content matches the pin `pwf add` wrote: `PACK_PIN_UNHASHED` (a pin without a hash) and `PACK_PIN_MISMATCH` (the cache changed) are errors. Never edit `.pwf/packs/`.
- `pwf page add --pattern` reads patterns from `atoms/patterns/` only.

### Added

- The build ships the capability modules the app uses (an expression calling `<namespace>.` or an action naming it, anywhere in `app/`) as `capabilities/<namespace>.<hash>.mjs` with `capabilities/manifest.json`, each with its integrity and execution decision; `CAPABILITY_NAMESPACE_INVALID`, `CAPABILITY_NAMESPACE_DUPLICATE`, `CAPABILITY_NOT_COMPILED`, `EXECUTION_BLOCKED`.
- Each block's execution decision is made with the contract's `decideExecution` against exact pins on the block's identity (app, pack, version, atom, pack digest, module digest) and written into `blocks/manifest.json` as `execution`; a block the contract refuses is `EXECUTION_BLOCKED`.
- Shared module files (`kind: 'module'` host imports): `pwf build` writes `shims/lit-html.mjs`, bundled from the `lit-html` this CLI pins (3.3.3), and its licence only when a block of the app imports it; it is never preloaded. The static first paint uses the package's server build.
- Operator trust: `PWF_TRUSTED_PACKS` (digests) or `PWF_TRUSTED_PACKS_FILE` (a file of digests, a list or a JSON array) makes the build strict. Only listed packs run natively; a pack with a `view/1` rendering (`view.json`) for every block is drawn from that data only (`PACK_VIEW_ONLY`, info); any other is `PACK_NOT_APPROVED`. Unset, every pack that matches its pin is trusted. A malformed list is `TRUST_POLICY_INVALID`. A refused pack does not hide the other findings of the build.
- `pwf build` writes `manifestLocks` into the boot script, so the runner verifies the blocks and engines manifests before it mounts.
- `SOURCE_DATE_EPOCH` sets `publish.json`'s `publishedAt` for a reproducible build.
- The static first paint runs in an isolated sandbox (`isolated-vm`, an optional dependency pinned to 6.2.0): block, shared-module and capability code gets no Node APIs, every call has a time limit (5 s per page, 20 s per load step) and the isolate a memory limit (128 MB); page data goes in as text and the HTML comes out as text. One isolate serves a whole build. `PWF_SANDBOX_MEMORY_MB` and `PWF_SANDBOX_TIMEOUT_MS` change the limits; the in-process `node:vm` path is gone. Random bytes (the mount-children nonce) come from the host through one callback.
- Where `isolated-vm` cannot be loaded (no prebuilt binary for the platform or Node version) the first frame is skipped with one warning per build (`STATIC_PAINT_SANDBOX_UNAVAILABLE`) and pages render in the browser; `PWF_REQUIRE_SANDBOX=1` makes that an error (`STATIC_PAINT_SANDBOX_REQUIRED`), for a CI that must ship a first frame.
- `pwf validate` / `pwf build` report `CONTAINER_QUERY_ON_SELF` (see `@pwfabric/pack`).
- `pwf dev --allow-host <name>` (repeatable, or comma-separated): also answers a request whose Host header is that bare name. It only adds names: every other Host but localhost and the interface's own is still refused with 403.
- `pwf validate` / `pwf build`: `ENDPOINT_NAMES_SOURCE` (warning), a rest source's `endpoint` reads another data source (an endpoint's expressions see page state only, so the address resolves to nothing); `FORM_FIELD_DUPLICATE` (warning), two fields of one name in a form (both are sent, and a hidden `required` one blocks the form). `statusKeys.progress` is a known member.

### Changed

- The app is validated as read, before tooling is filtered, so a 4.x path is reported rather than silently dropped.
- No licence text for `@pwfabric/authoring` or `@pwfabric/embed`: neither exists in 5.0.

### Fixed

- `pwf validate` of a pack folder no longer reports `THEME_BLOCK_UNKNOWN` for a block of a pack it requires but does not pin (a theme pack styling foundation's blocks); unknown names are judged when every required pack is read.
- Inline styles that hold `url(` or `@import` are no longer moved into `assets/frame.css`, where a relative address would resolve against another base.
- The first frame no longer draws the signed-out state: the account control is left unknown and the client fills it once the session is known (see `@pwfabric/runner`).
- The content security policy opens `img-src`, `media-src` and `frame-src` for an address only when a prop that can hold one carries it, alone: a `placeholder`, `label`, `title`, `alt`, `text`, `description`, `helpText` or similar prop, and a sentence that merely starts with an address, no longer open the policy for it. `publish.json` `csp.unresolved` entries for a media address whose origin is an expression carry `directives` (`img-src`, `media-src`, `frame-src`), the directives a host that learns the origin at run time extends; see the README, "A host that extends the policy".
- `pwf dev` holds its requests until the first build is done; it answered 404 to every address while it was building.
- `pwf` no longer forgets the saved session on any failed refresh: it is deleted only when the token endpoint answers `invalid_grant`. A network error, a 5xx or another error keeps it and is reported as it is.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

Depends on the core with `^4.4.0` (the floor moved: the CLI reads `@pwfabric/runner/embed.js` and `static.js`); ships with core 4.4.0.

### Release machinery

- Registries split by kind of release: a stable release is published to npmjs only (next, verify, then `latest`); a prerelease (`X.Y.Z-next.N`) is published to GitHub Packages only and never to npmjs, verified there with a read-only token, and never promoted. `release-verify.mjs` takes `--registry github|npmjs` (derived from the version). Versions already on GitHub Packages stay.

### Security

- `pwf dev --issuer declared`: the issuer keys come from the `jwks_uri` of the discovery document, which has to be on the issuer's own origin (https or loopback; a redirect is never followed). An issuer whose keys live on another origin (Google: `accounts.google.com`, keys at `www.googleapis.com`) names them in `auth.json` as `issuer.jwksUri` (https or loopback): the declaration is then used as written and the discovery document is not asked. The default stays strict.
- The prerelease verify installs with `--ignore-scripts`.

### Changed

- No longer depends on `@pwfabric/embed` or `@pwfabric/authoring`. The dev shell, the build, the licence texts and the static first paint read the renderer from `@pwfabric/runner`, and the import map still serves `@pwfabric/authoring` for blocks that import it (the renderer seeds it).
- A built app's `LICENSES/` no longer holds texts for `@pwfabric/embed` and `@pwfabric/authoring`; the renderer's licence banner names `@pwfabric/runner`.

## 4.3.1

Never published; these changes ship in 4.4.0.

Depends on the core with `^4.3.1`; ships with core 4.3.1.

### Security

- `pwf dev` and `pwf run` answer 403 to a request whose `Host` is not `localhost`, `127.0.0.1`, `[::1]` (any port) or the host given with `--host` (a page on another site could otherwise rebind its name to the local server and sign in as the dev user). On a wildcard bind (`0.0.0.0`) an IP address is also accepted, a DNS name is not.
- The dev host's `returnTo` refuses a value holding whitespace or control characters (`/<TAB>/evil.example` was read by a browser as `//evil.example`).
- `--issuer declared` takes the issuer and its `jwks_uri` over https (or loopback) only, and the keys only from the issuer's own origin; no redirect is followed.

### Release machinery

- Release machinery only: npmjs-only lookups ignore the scoped GitHub Packages registry, a core release is verified with the CLI of its own checkout, and a version whose verify failed can be verified and promoted by a dispatch (`RELEASING.md`). No change to the CLI's behaviour.

## 4.3.0

Depends on the core with `^4.3.0`; ships with core 4.3.0.

### Added

- A pack or app binds to the runtime contract it needs with `pwpack.json` `"runtime": "4"` (or `"4.2"`) instead of an engine version range. `pwf validate`, `pwf build` and `pwf doctor` judge `runtime` against this engine's runtime contract and refuse a folder or pinned pack it does not fit with `RUNTIME_CONTRACT_EXCLUDED` (an error), the way `ENGINE_RANGE_EXCLUDED` refuses a range.
- `pwf validate` warns `RUNTIME_NOT_DECLARED` when `pwpack.json` declares `engines.pwfabric` and no `runtime`: add `"runtime"` and remove `engines`. A folder with both is judged by `runtime`; `engines` is ignored, with an `ENGINES_IGNORED` note (info).

### Changed

- The CLI has its own version line and its own release tag, `cli@<version>`; the core packages keep releasing together under `v<version>`. The CLI depends on the core with caret ranges inside one major (`@pwfabric/core: ^4.3.0` and so on, the oldest core it is tested with), where it used to pin the exact core version, so a core release no longer needs a CLI release.
- Releases are published to the dist-tag `next`, verified on npmjs from a clean machine, and only then promoted to `latest` (see `RELEASING.md`).
- `pwf create` and `pwf create --pack` write `"runtime": "<major>"` and `"formatVersion": "1.3"` in place of `engines.pwfabric`.
- Migration: in each `pwpack.json`, replace `"engines": { "pwfabric": ">=4.0 <5" }` with `"runtime": "4"` (add the minor, `"4.2"`, if the pack uses a feature added in that minor). A pack without `runtime` is judged by its range as before.

## 4.2.0

No changes in this package; released with the rest of the engine.

## 4.1.1

### Fixed

- `pwf add` and `pwf update` explain the market's `PACK_SCOPED_TO_APP` refusal (the pack is licensed only for another project's app): buy the pack, or the plan that includes it, to use it in this project.
- `pwf validate` accepts a URN as an `auth.json` `issuer.resource` (see `@pwfabric/pack`).

## 4.1.0


### Breaking changes

- `pwf dev`'s local host no longer knows `google` and `github` as sign-in methods (follows `IDENTITY_METHODS`); `auth.json` `methods` lists `password` only, and the third-party sign-ins are `providers`. The local fixtures `l-social` and `l-shop` declare providers. `pwf validate` no longer suggests a provider by name.
- Migration, `google` (an OpenID Connect issuer): replace `"methods": ["password", "google"]` with `"methods": ["password"]` and declare the provider. The issuer address and the client id come from the provider's own registration; `https://id.example` stands for it:
  ```json
  "providers": [
    { "id": "google", "label": "Google", "kind": "oidc", "issuer": "https://id.example",
      "clientId": "<client id>", "scopes": ["openid", "email", "profile"], "clientType": "confidential" }
  ]
  ```
  `clientType: "confidential"` when the registration has a secret (it is stored on the host, never in the file); `"public"` (the default) when it has none, and the code is redeemed with PKCE. The button's `method` is the provider `id`, so `gate.provider.google` becomes the app's own message (`labelKey`) or the `label`. The `connections` member is gone: `connections.google.clientId` is `clientId`, and `owner: "shared"` means the host holds the registration under that provider `id`.
- Migration, `github` (plain OAuth 2.0, no discovery, no PKCE, a secret, a second request for the e-mail): replace `"github"` in `methods` with:
  ```json
  "providers": [
    { "id": "github", "label": "GitHub", "kind": "oauth2", "clientType": "confidential",
      "clientId": "<client id>",
      "authorizeUrl": "https://id.example/authorize", "tokenUrl": "https://id.example/token", "userinfoUrl": "https://id.example/user",
      "scopes": ["read:user", "user:email"], "scopeSeparator": ",", "pkce": false,
      "profile": { "subject": "id", "email": "email", "name": "login" },
      "emailLookup": { "url": "https://id.example/user/emails", "list": "", "address": "email", "primary": "primary", "verified": "verified" } }
  ]
  ```
  with the provider's own addresses in place of `https://id.example`. `profile` maps fields of the userinfo response by dotted or indexed path (`data.id`, `emails[0].value`); `emailLookup` is asked only when the profile has no e-mail, and takes the primary verified entry of the list.

### Changes

- Added: the local host's provider stand-in plays every declared provider of either kind (`oidc`, `oauth2`) as a button of the app door: `{startUrl}/{id}` opens a transaction (the `state`), the callback redeems it once and leaves the HttpOnly session cookie, and a callback carrying `error=access_denied` (a declined consent) or another provider error returns to the app with `?auth_error=` and no session. The envelope `auth.json` carries `providers: [{ method, label, labelKey }]` and lists the provider ids in `methods`. The stand-in makes no network call to a provider; the token, userinfo and e-mail steps are `completeProviderSignIn` in contracts, tested against a fake provider.
- Added: `pwf validate` reports `PROVIDER_INVALID` (error) for a `providers` entry that is not a valid declaration (a missing address, a public client without PKCE, a secret written into the file, a duplicate id), and counts a provider as a way in (`AUTH_NO_WAY_IN`).
- Added: `AuthDeclaration.providers` (optional) and `AuthProviderDeclaration`.

### Security

- The local host's `aggregate` answers hold `minGroup` for every answer, not only grouped ones. Under `minGroup` above 1 an `aggregate`-only caller never gets a number covering fewer than `minGroup` records: a group that small is left out of a grouped answer (whose total is recounted from the groups kept), a filter is refused, and the plain, ungrouped total is now WITHHELD (no value, count 0) when the rows are fewer than `minGroup` or when any field the caller may group by has a group that small, because the total minus the groups shown would give that group away. Migration: an app that read the plain total next to a grouped answer gets a blank total while a small group exists; show the grouped answer's own total.
- `pwf validate` reports `INSECURE_TOKEN_URL` (error), and the edit policy check refuses security-bearing files (see contracts and pack).

### Platform client

- Changed: `pwf login` signs in to the new PhiWebs platform: OIDC discovery from `PWF_AUTH_URL` (default `https://auth.phiwebs.com`, `--auth-url`), authorization code with PKCE S256 as the client `pwf-cli`, a loopback redirect on a random port, `resource=urn:phiwebs:market`, a checked `state`, and `offline_access` where the server offers it. The access token is refreshed when it expires; `pwf logout` revokes the refresh and access tokens; `pwf whoami` shows the e-mail and organisation from the token. The market API is `PWF_API_URL` (default `https://api.phiwebs.com`, `--api-url`).
- Changed: `pwf add @pwpack/<name>` and `@pwpack/<handle>/<name>` (also `pwf create --foundation`, `pwf_add_pack`, `pwf_create_app`) list the pack's versions, take the version given or the newest the organisation's licence covers, download through a signed address with `X-Project-Id`, check the sha256 and pin as before. `NOT_ENTITLED`, `VERSION_OUTSIDE_WINDOW`, `DOWNLOADS_SUSPENDED` and a missing sign-in are reported with their fix. A project id (a UUID) is made once per app folder and kept in `pwpack.json` as `projectId`; `pwf create` writes one.
- Added: `pwf outdated` (pinned, newest and newest licensed version of each pinned market pack), `pwf update [<pack id>] [--check]` (moves pins to the newest licensed version with the checks of `pwf upgrade`), and `pwf licence verify <file> [--key <pem>]` (verifies a `phiwebs-licence/1` file offline; the public key is fetched once from `/.well-known/licence-public-key` and cached, or given with `--key`).
- Removed: publishing to PhiWebs. `pwf publish` and `pwf publish --status` are gone: pwf no longer publishes an app or a pack to PhiWebs, and the studio is not used. Also removed: `pwf publish` and `pwf publish --status`, the `phiwebs_sign_in` tool, the studio tools `pwf mcp` forwarded and `pwf_publish_pack`, and the `--local-only`, `--server`, `--studio` and `--studio-url` flags with `PWF_PHIWEBS_URL`, `PWF_PHIWEBS_STUDIO_URL` and `PWF_PHIWEBS_STUDIO_WEB`: the old `/api/pwpacks/sources` client, the dynamic client registration and the studio token are gone. A session of an earlier pwf is not read: run `pwf login` again.
- Changed: `pwf update` picks the newest licensed version this engine can run, walking down the licensed versions; it says why when none can. A downloaded archive must hold the pack id and version that were asked for (`PACK_IDENTITY_MISMATCH`), and only the pack named moves. The session is bound to its market API (`API_MISMATCH` otherwise; sign in with `pwf login --api-url`). `pwf pack` leaves `projectId` out of the archive. Versions from the market must be strict semver, and text from the market or a licence file is shown without control characters.
- Added: `pwf login` (and every refresh) refuses an access token whose `aud` is not the market's (`market`), such as the read-only `platform` token of the account panel, with `TOKEN_AUDIENCE`, and saves nothing; an opaque token is left to the market. `pwf add @pwpack/<id>@<version>` takes a version with build metadata (`1.2.0+b.7`), as the market's strict semver does.

## 4.0.0

### Breaking changes

- `pwf dev`'s local host no longer knows a `microsoft` sign-in method (follows `IDENTITY_METHODS`), and the stand-in issuer redeems a door token only for the `auth.json` `issuer.doorScope` the app declares (it used to accept `<audience>/.default`). Migration: add `doorScope` next to `audience`.
- `pwf dev`'s local host no longer knows a `phiwebs` sign-in method (follows `IDENTITY_METHODS`), and `pwf validate` refuses an `auth.json` that names it. Migration: declare that sign-in as an external OIDC issuer (`topology: "external"` with `issuer`), or use `password` or a provider.

### Changes

- Added: `pwf build` (and `pwf dev --no-host`) writes the envelope `pwpack/auth.json` of an app whose `auth.json` is `topology: "external"` from the declaration: provider `oauth2-pkce`, `issuer`, `clientId`, `scopes` (with `offline_access` added unless `issuer.refresh` is `false`), stated `authorizeUrl` and `tokenUrl`, `audience`, `doorScope`, `resource` and `apiBase`, so the sign-in button works on a static host; the app's identity is no longer written as having no door. A host's `auth.json` (`pwf dev`, `pwf run`) or a publisher's replaces it. `pwf dev --issuer declared` serves the same envelope, and the declared `apiBase` and endpoints stand; the stand-in issuer answers for the issuer and the host for the base.
- Added: `pwf validate` warns `AUTH_NO_WAY_IN` when an app requires sign-in, or an access rule in `app/definitions/auth.json` grants records to a signed-in visitor (`member`, a role, an `own` rule, a `match` on the caller), but the `app` topology names no `methods`: no visitor can sign in, so those records reach nobody. The message names the rules and the fix (`"methods": ["password"]` with `registration`, a provider, or `"topology": "external"` with an issuer).
- Added: `pwf validate` warns `REGISTRATION_UNSTATED` when a password door does not state `registration`. The default is unchanged (`closed` when sign-in is required, else `open`); the message names the one the app gets, and with `open` that every `member` rule is open to whoever registers.
- Changed: `MESSAGES_MISSING` also asks for `gate.noProvider` in an app whose door is providers alone (no `password`): the runner's sign-in screen draws that line on a host that runs none of its providers.
- Added: `auth.json` `issuer` takes `resource`, `apiBase`, `refresh`, `authorizeUrl` and `tokenUrl`; `connections.json` entries take `resource` (a text; `CONNECTION_INVALID` warns of another type) and `pwf build` refuses a connection name declared twice (`CONNECTION_DUPLICATE`).
- Added: `pwf check --hydration` reports an app that requires sign-in, which paints no first frame, as `skipped` (a line that says `SKIPPED, not checked` and, in `--json`, `hydration.status: "skipped"` with `reason`), not as a pass; a checked build is `passed` or `failed`. Exit code is unchanged (a skip does not fail the run).
- Added: `pwf build --out-app <folder>` writes a JS-free app folder: `app.json` (id, title and description by locale tag, `engine`, `entry`, `requires`: the identity `oidc`/`password`/`none`, its `issuer`, `scopes` and the `resources` they are for, the block types it uses, `order`, `visible`, `host`, `audience`) and `pwpack/` (definitions, receipts, media, `engines.json`). An app that carries a bundled engine is refused (`OUT_APP_BUNDLED_ENGINE`); an app that asks for scopes must declare `requires.resources` in `app/launcher.json` (`OUT_APP_NEEDS_RESOURCES`). An app that needs no sign-in has identity `none` and always opens in a hub.
- Added: `pwf dev --issuer declared` (and `pwf run --issuer declared`): an app of topology `external` signs in at the issuer `auth.json` names instead of the local stand-in, so its connections get a real token; the local host accepts that issuer's door token when its RS256 signature (the issuer's published keys), issuer, audience (as written or without its URI scheme), expiry and scopes check out. `auth.json` `issuer.subjectClaim` (default `sub`) and `issuer.emailClaim` (default `email`, believed only with `email_verified`) name the claims that hold the caller's id and e-mail.
- Added: the access verb `aggregate`: every count, sum, average and `groupBy` over every record, and never a record (likes per item, votes per option, without the list of who voted). An aggregate source on a model a stranger may aggregate is not marked `requiresSession`.
- Security: an `aggregate`-only grant (no `list` of every record) counts only by the fields its rule lists in `aggregate.fields`: a `groupBy`, a summed `field` or a `filter` field outside them, and any `search`, are refused `403 FORBIDDEN`; with `minGroup` above 1 a filter is limited to one `eq` on a listed field. An identity field is never allowed, listed or not. Without `aggregate.fields` the grant answers the plain total only. `aggregate.minGroup` (default 1) leaves out groups smaller than it. A caller who may list every record keeps every query.
- Added: the record list takes `search`; the stand-in issuer echoes the authorize `nonce` into its ID token; `media.hosts` of a declared engine join `connect-src` of the page's CSP.
- Added: `pwf validate` reports `BLOCK_IMPORT_NOT_COMPANION` (error), a block's relative value import of another block's file, which the build refuses as `NOT_A_COMPANION`; `REQUIRES_EXCLUDES_PIN` (warning), a `requires` range the pinned build of that pack does not satisfy; and `pwf validate --edited` checks an edited app file against the app's edit policy.
- Added: `pwf check` warns when a page lists records a signed-out visitor cannot read and says nothing about it; `SOURCE_NEEDS_SIGN_IN` is reported only where the page shows the source's rows.
- Changed: `pwf build` caches source scans by content hash (`screen-scans.json` in the compile cache, keyed by the compiler version) and hashes shared companion files once; `pwf check --hydration` runs up to four pages at once, with the same fixed wait per page (3 s, 5 s for a record page) and the lines in visit order. The findings are the same as before.
- Fixed: the hydration check does not count a derived seed's loading frame as a node drawn again.
- Fixed: `pwf add` and `pwf create` require a 0.x pack as `>=0.<minor>.0 <1.0.0`, not `^0.0.0` (which excludes every 0.x build after 0.0.0).

## 3.15.0

- Changed: `pwf build` (and `pwf dev`, `pwf_build`) writes the licence notice into the app. `assets/runner.<hash>.js` and `assets/embed.<hash>.js` begin with a comment that names the package, its version, the Business Source License 1.1 and the Licensor (a `/*!` comment, which minifiers keep), and the new folder `LICENSES/` holds the `LICENSE` of each engine package in the app, the notices of the third-party code in the renderer, the `LICENSE` and `NOTICE` of each pinned pack that carries one, and a `README.txt` that says which file is under which licence. A notice only: no licence key, no check, nothing sent anywhere. The hashed names of the two files change with it. A `public/LICENSES/…` file that would replace one of these is refused (`APP_PUBLIC_RESERVED`).
- Changed: the MCP server instructions state the licence as it is from this version: building and testing is open to everyone and is never a reason to stop work; when the user says the app will run in production for a business, an organisation, a client, an employer or a commercial purpose, the client tells them once that a commercial licence is needed. `pwf build --help` says the same.
- Added: `pwf create <name> --foundation @pwpack/foundation[@<version>]` (and `pwf_create_app` with that id) downloads the foundation from the signed-in PhiWebs workspace, checks it against its sha256 and pins it as a local one is; `pwf add` takes `@pwpack/<name>` ids such as `@pwpack/widgets`.
- Added: `pwf create <name>` without `--foundation` finds the foundation pack itself: signed in (`pwf login`), it downloads `@pwpack/foundation` from the PhiWebs workspace; otherwise, or when that download fails, it looks in the packs folder of pwf's config folder (`%APPDATA%\pwfabric\packs` on Windows, `$XDG_CONFIG_HOME/pwfabric/packs` or `~/.config/pwfabric/packs` elsewhere), where a subscriber or licensee puts the `.pwpack` they received: every `.pwpack` there is read, and of those whose pack id ends in `/foundation` the highest version is taken and validated like a named one. When nothing is found, the download's failure is reported (signed in), else `FOUNDATION_MISSING` names the folder and says who the pack is available to.
- Added: a pack PhiWebs lists as skipped with the reason `not_entitled`, or whose download answers 403 `NOT_ENTITLED` (a base pack, `@pwpack/foundation` or `@pwpack/widgets`, for a workspace with neither an active subscription nor a commercial licence), fails with `PACK_NOT_ENTITLED`: the pack is available only to PhiWebs subscribers and commercial licensees.
- Changed: the first-party packs (`@pwpack/foundation`, `@pwpack/widgets`) are proprietary packs of the Licensor and are no longer published in a public repository. The MCP instructions and tool texts, `pwf create` (its help and its "no foundation pack given" message) and the README no longer point to a download address or call these packs open or source-available; they say that these packs are available only to PhiWebs subscribers and commercial licensees, from the Licensor's service, with a signed-in account (`pwf login`), and that a foundation pack of your own works too. `--foundation` and `PWF_FOUNDATION` work as before, and `LICENSES/` in a built app still carries the `LICENSE` and `NOTICE` of each pinned pack, whatever that licence is. The `PACK_NOT_AVAILABLE` hint of `pwf publish` no longer names the first-party packs as always available.

## 3.14.3

- Fixed: under path routing the shell writes its preload hints (the runner and shim modulepreloads, the font preload, the boot data preloads, and the image preloads of the first frame) resolved against the base (`/assets/…`, or `/myapp/assets/…` with `--base /myapp/`) instead of `./…`. A host that copies the hints into a `Link` header (Cloudflare Pages Early Hints) resolved `./` against the page address, so every page below the root asked for nine missing files. Hash routing keeps `./`.

## 3.14.2

- Fixed: the static server behind `pwf run`, `pwf dev` and `pwf check --hydration` matches `_redirects` rules against the path as requested, its trailing slash included. A site with the common rule `/about /about/ 301` no longer redirects `/about/` to itself forever (the browser's "too many redirects"); a rule whose `from` ends with `/` now matches, and a splat carries a trailing slash through to its target. File lookup is unchanged.

## 3.14.1

- Fixed: on the not-found page (and the sign-in screen) a fragment-only link such as the skip link stays `#main`; it was written as `/not-found/#main`, an address the app does not serve, so `pwf check --links` failed on every 404 page.
- Fixed: `pwf font add` no longer records a local source path as the font's `origin` (local: none; npm: the package's npmjs.com page) and copies the font's licence when the package has one beside the files or one folder up.
- Fixed: `pwf check --links` reads only real start-tag attributes; addresses inside code samples, comments and script/style text are no longer reported as broken links.
- Fixed: `llms-full.txt` writes a `pre` as a fenced code block with its language (from `data-lang` or a `language-*`/`lang-*` class) instead of collapsing it onto one line, and no longer reads button or control text such as a copy button's "Copy".
- Fixed: the static server behind `pwf run`, `pwf dev` and `pwf check --hydration` answers an unknown address with the nearest `404.html` (so `/en/…` gets the English not-found page), as a host does.

## 3.14.0

- Changed: the page the browser shows after `pwf login` signs in to PhiWebs carries the PhiWebs brand (logo, colours, a dark variant); its wording, status codes and escaping are unchanged, and it loads nothing from outside.

## 3.13.0

- Changed: `pwf publish` of a pack folder and `pwf_publish_pack` upload the .pwpack through a PhiWebs upload URL (ask for a URL of the archive's size, PUT the bytes to it, then publish the uploaded key) instead of one multipart POST, and no longer send a manifest (PhiWebs reads pwpack.json from the archive). A pack over 50 MB is refused before anything is sent, and the new refusals read with a fix: `PACK_TOO_LARGE` names the 50 MB limit, `ESBUILD_FAILED` shows its reason and file, an expired or refused upload (`UPLOAD_FAILED`, `KEY_NOT_OWNED`, `UPLOAD_NOT_FOUND`) says to publish again. Needs a PhiWebs API that serves `/api/uploads/request-url` and `/api/marketplace/artifacts/build-publish`.

## 3.12.0

- Added: an access rule may `match` a record field to the caller (`match: { field, equals: "$caller.email" | "$caller.id" }`); `pwf dev`'s host grants `read` on the records whose field equals the signed-in caller, and states its default page (100 records, at most 500).
- Added: `pwf build` carries the app's own icons (`app/icons/*.svg`, sanitised); `pwf validate` knows them and warns `APP_ICON_INVALID` / `APP_ICON_UNUSED`, and checks icon names bound to rows the app ships (`ICON_UNKNOWN` names the field otherwise).
- Added: `pwf validate` reports look and accessibility warnings, a field pattern the browser drops under the `v` flag (`PATTERN_INVALID`), a block word missing under the runner-injected account prop, and counts a link to `#<main id>` before the bars as the page's skip link (`SKIP_LINK_MISSING` judges only bars before the main landmark).
- Added: `pwf media add` records several files at once, and `MEDIA_UNDECLARED` names the command.
- Added: `pwf font add --theme` picks the app's theme; `pwf font remove` takes a family out (only plain files under `media/fonts/`, refusing a `media` or `media/fonts` folder that links outside the app).
- Fixed: `pwf page add` fills a shell's or weave's main slot with the page's blocks.
- Fixed: app icon findings do not repeat the file path the report already prints.

## 3.11.0

- Added: a receipt's `noindex: true` keeps the page out of `sitemap.xml`, `llms.txt` and `llms-full.txt` and writes the robots meta, in every locale; a locale receipt that does not state it inherits the base page's value, and no sitemap entry names a noindex page as its hreflang alternate.
- Added: a plan script's `origins` may name `frame` (into `frame-src`), and an origin may start its host with `*.`.
- Added: `pwf check --weight` lists lazy pictures under `deferred`, apart from the up-front weight, each with `why`.
- Added: `@pwfabric/cli/authoring` exports `applyPattern`, `declaredSlots`, `AppliedPattern` and `CommandFailure`, for a generator that writes receipts the way `pwf page add --pattern` does.
- Added: `pwf validate` warns `BLOCK_PROP_WITH_CHILDREN`.
- Changed (upgrade note): `pwf page add --pattern` leaves out the member whose whole value is an optional slot it was not given, instead of writing "" (inside a longer string the slot is still ""). A `visibleWhen` slot left out now means the block always shows.
- Fixed: `pwf validate` reports `PLAN_SCRIPT_INVALID` for the plan scripts `pwf build` refuses.
- Fixed: `_headers` writes one block per path; an app rule joins the engine's block of the same path instead of a second `/*` block a static host ignores.
- Fixed: `pwf check --hydration` opens every page at its own address in every language (and the not-found page once per language).
- Fixed: the `pwf dev` record store searches through `foldForSearch`, as the engine does.

## 3.10.0

- Changed: `_headers` writes one rule per kind, not one per page: every document `no-cache` under `/*`, the hashed assets, blocks and engines `immutable` (`! Cache-Control` first), pack media its own policy. A 38-page site went from about 92 rules to about 9.
- Added: `pwf validate` names the fonts a worn pack theme has no files for (as the build did).
- Added: `pwf page add --pattern` moves a pattern's `sessionState` into the page's persistence with its other wiring, and fills optional slots it was not given with the empty string.
- Fixed: `pwf page add` keeps a page the plan already lists instead of listing it twice, and writes a page `pwpack.json` names but has no file for.
- Fixed: `pwf shoot --path` opens a hash-routed build at its hash route, and gives two addresses of one page two pictures.

## 3.9.0

- Changed (upgrade note): an app that states no `mode.policy` and carries no dark palette (no `darkTheme` in its appearance or in the theme it wears) is built light only: `theme.css` has no dark rule and the documents carry no colour-scheme script. It was drawn with a derived dark variant on a dark device. An app that relied on it states `"mode": { "policy": "system" }`.
- Added: `pwf validate` and the build warn `THEME_DARK_DERIVED` when the app states `system` or `dark` and carries no dark palette, so every dark colour is derived; and `THEME_LITERAL_COLOR` (from the pack library) once per page that writes a colour as a fixed value in a block’s style or props.
- Fixed: the first frame of the app’s own sign-in screen has no account control, as the runner draws it.

## 3.8.0

- Changed (upgrade note): an appearance that names a theme nothing carries is an error, `THEME_NOT_FOUND`, in `pwf build` and now in `pwf validate` too — the app’s `appearance.json` and each served page’s `appearance`. It was a warning, and the build drew another theme in its place. `default` and the runner’s presets (`theme-base`, `theme-zinc`, `theme-paper`, `theme-ember`) are always known; any other name must be a theme of the app or of a pack it pins. The message names the themes there are. A project that names a theme a pack upgrade removed (foundation 2’s `slate`, `midnight`, `linen`) names one of them, or writes its own theme atom that `extends` one. A pinned pack that cannot be read leaves theme names unjudged: its pin is the finding.
- Added: `pwf validate` reports an entity source whose `connector` names no connection of `app/definitions/connections.json` (`CONNECTION_NOT_FOUND`, an error), instead of a false `ENTITY_UNDECLARED` for its fields. A `connections.json` that cannot be read leaves connectors unjudged.

## 3.7.0

- Added: every build writes each connection’s `config.pageSources` in `pwpack/connections.json` — the paths and verbs the app calls it with, derived from the entity sources that name it (the engine template path with GET and HEAD; POST, DELETE where the app creates or deletes; a declared pre-flight with GET), so a host that holds the connection’s secret can refuse every other path. A connection no page calls gets `[]` (`CONNECTION_UNUSED`). A path the build cannot derive — a run-time template part, a query that rebinds it, an empty value, an engine that is code — is an error naming the connection (`CONNECTION_PATHS_UNDERIVED`) unless the author declares `pageSources`; a declared list must cover every derivable path (`CONNECTION_PATH_UNDECLARED`) and hold no empty path (`CONNECTION_PAGE_SOURCES_INVALID`). The same in `pwf validate`.
- Added: `pwf validate` and the build report the theme `blocks` and theme-reach warnings; `pwf_describe_block` lists a block’s look tokens, `pwf_describe_project` their names.
- Added: a theme atom’s `extends` is resolved (its base laid underneath, light over light, dark over dark); a missing base or a cycle is a warning.
- Changed: a page that wears its own theme has its palette on its surfaces too, and resets the app’s block colours, so a page’s own dark theme no longer shows the app’s dark heading.
- Changed: `llms.txt` / `llms-full.txt` leave out a block placed `chrome: true`.

## 3.6.1

- Fixed: `pwf add @pwpack/<name>` (an open pack's two-part id, as the PhiWebs source list gives it) installs the pack instead of failing with "no such file or folder". Any argument starting with `@pwpack/` (optional `@<version>`) is a pack id, matched exactly against the workspace's source list; anything else is a path.

## 3.6.0

- Changed: `llms-full.txt` leaves chrome out: the layout's blocks that hold no part of the page (its header, footer, a sidebar beside the slot) and every block whose manifest declares the `chrome` trait, wherever it is placed, are not written, so each page's words appear once. Each heading carries the anchor the page renders for it (`## Plans {#plans}`).
- Added: a block manifest declares the `ui.*` words it reads of its own in `definition.messages` (`{ id, prop?, when? }`: `prop` names the prop that replaces the word, `when` the prop that turns on the part that reads it). `pwf validate` reports each such word of a placed block (pages and the layout) that the app does not set as `MESSAGES_MISSING`, naming the block.
- Added: `pwf add connection <name> --origin <url> --auth bearer|api-key|basic|none` declares a connection to an outside API in `app/definitions/connections.json` (where it is and the kind of credential, never a credential), and with `--page`, `--source` and `--path` adds a page source that names it as its `connector`. The MCP server offers the same as `pwf_add_connection`.
- Fixed: `pwf dev` under hash routing sends a deep page path (`/reservation/`) to its hash address (`../#/reservation`), so the page's files resolve from the app root instead of 404 under the path.

## 3.5.1

- Fixed: `pwf run` never redirects off the site through a `_redirects` splat: leading slashes and backslashes are dropped from `:splat`, a control character redirects nowhere, and a filled-in target stays where its rule points. The build refuses `/:splat` targets.
- Fixed: `FONT_FILES_MISSING` checks the font families of the theme the app uses, theme atoms included.
- Fixed: a `pwf dev` preview can be shown in a frame (an editor, a hosted studio): `pwf dev` serves the build's Content-Security-Policy without `frame-ancestors`. `pwf run` and the built `_headers` keep it.

## 3.5.0

- Changed (upgrade note): `brand.favicon` is a media file (`media/<file>`), a file of `public/` or an `https://` address; anything else is `FAVICON_INVALID` in `pwf validate` and `pwf build`. The served form `pwpack/media/<file>` is refused with the file to write instead.
- Changed: `pwf validate` refuses a pinned pack that is not cached (`PIN_NOT_CACHED`, an error), as `pwf build` does, with the same fix.
- Added: app layouts, apps in several languages (per-locale documents, `hreflang`, one sitemap, llms sections, per-page words), `titleTemplate`, the colour-scheme script, `og:site_name`, `og:locale`, `twitter:card` and the icon link's `type`.
- Changed (upgrade note): fonts must be the app's own files: the webfont service is gone. Declare each family's WOFF2 files in the theme's `fonts`, most simply with the new `pwf font add <family> --from <path|https-url|npm:<package>>`; a family without files is drawn in its fallback (`FONT_FILES_MISSING`). The build serves them as `assets/fonts/<name>.<hash>.woff2`, with an `@font-face` per file, the body font preloaded and a metric-matched `"<Family> Fallback"`; `font-src` is `'self'` only.
- Note for apps on Foundation 2.0: the navbar has no `sticky` prop; use its block style (`position: sticky`, `top`, `zIndex`), and `alignSelf: "start"` in a stretched row.
- Added: `pwf media add <file|https-url>` puts an image in `media/` (PNG, JPEG, GIF, WebP, AVIF, SVG, told by its bytes; at most 20 MiB), records it in `media/provenance.json` and, in an app, declares it in `app/media/<key>.json` (`--alt`, `--source`, `--licence`, `--decorative`). An SVG must be a plain picture (`MEDIA_SVG_UNSAFE`, the screen of `@pwfabric/pack`). A downloaded address is recorded and printed as origin and path only; one with a user name or password is refused. Idempotent for the same bytes.
- Added: `pwf locale add <lang>` adds a language (the first add converts a single-language app: `defaultLocale` from `locale`, flat `messages` to `app/messages/<default>.json`; the new catalogue holds the default's ids, empty) and refuses one that breaks the address rules; `pwf locale status [--json]` lists per locale the missing and empty ids, translated addresses and per-locale receipts.
- Added: `pwf page add <key>` writes the page's receipt (empty, or from a pattern with `--pattern` and `--slot NAME=value`, applied as pattern-format §4 says), appends it to `app.surfaceOrder` (and to the plan's `surfaces` when the plan lists them), with `--title`, `--path <lang>=<segments>` and `--layout false`; a taken key, a served folder's name and an address conflict are refused.
- Added: `pwf upgrade [--check] [--from <build>]... [--to <id>@<version>]` reports, for each pinned pack with a newer build under `--from`, its engine-range fit, a new major, the blocks, props and patterns it drops with the receipts that use them, and its CHANGELOG between the versions; without `--check` it re-pins as `pwf add` does. pwf keeps no registry of versions.
- Added: `pwf check [out] [--links] [--weight] [--hydration]` on a built pwapp: broken internal links (files, page documents, hash routes, per-locale addresses, `_redirects`), each page's weight raw and gzipped against `--budget` (default 500 KB), and the hydration check in Chromium when Playwright is installed (an optional peer). Default: links and weight.
- Added: `pwf compare <old> <new>` lists the addresses of an older build the new one neither has nor redirects; exit 1 when any.
- Added: `pwf records import <type> <file.csv|json> [--replace]` and `pwf records export <type> [--format csv|json] [--out]` for `app/content/<type>.json`, typed and checked by `app/definitions/entities.json` (all or nothing); CSV is RFC 4180, and export guards formula-like cells.
- Added: `pwf doctor [--online] [--json]`: pwf, engine and Node versions, the folder's engine range and pinned packs with fixes for `PIN_NOT_CACHED` and `ENGINE_RANGE_EXCLUDED`, routing, languages, font files and the saved PhiWebs session (no network unless `--online`).
- Added: `pwf shoot [out] [--path]… [--widths] [--theme light,dark] [--locale] [--out]` writes full-page screenshots of a built app (needs Playwright).
- Added: `pwf publish --status [--project <id>]` shows whether the project's publish waits for approval (with the address to approve it), is online (with its address), or there is none.

## 3.4.0

- Added: `pwf build --router path|auto` writes one HTML document per page: `index.html` for the entry page, `<key>/index.html` for every other page, and `404.html` from the app's not-found page. Page links are written as `<base><key>/`. Page keys that name a served folder (`assets`, `blocks`, `engines`, `shims`, `pwpack`) are refused (`PAGE_KEY_RESERVED`).
- Added: each page's first frame is visible markup in the document at every width, not a `<template>` used only up to 639 px. What differs at wider breakpoints is a scoped `<style id="pw-static-layout">`. A block whose markup changes with width keeps its phone form until scripts run; the build reports it as `STATIC_PAINT_WIDTH` (info).
- Added: a per-page head: title, description and Open Graph tags; `canonical` and `og:url` from the new optional plan `origin`, `og:image` from the optional `image` (`ORIGIN_INVALID`, `IMAGE_INVALID`).
- Added: with an `origin`, `sitemap.xml` (every static page except record pages; none for an app that requires sign-in), a `Sitemap:` line in `robots.txt`, and `llms.txt` / `llms-full.txt` (llmstxt.org; chrome repeated on every page written once under "Site navigation").
- Changed: `pwf run` serves the per-page documents as a static host does, answers an unknown page with `404.html` and status 404, and serves the llms files as `text/plain`.

## 3.3.1

- Fixed: `pwf add @pwpack/<handle>/<name>` (and `pwf_add_pack` with a pack id) downloads a pack whose address PhiWebs gives on the API's own origin. That download now carries the session's `Authorization: Bearer` token, as `GET /api/pwpacks/sources` does; after a `401` the token is refreshed once and the download tried again. An address on any other origin (a presigned one) still gets no token. A plain-http address is refused unless the API itself is http (local development). A download the API refuses (`401`/`403`) fails with `SESSION_REFUSED` (run `pwf login`), one it does not find (`404`) with `PACK_NOT_INSTALLED`, any other with `PACK_DOWNLOAD_FAILED`; neither the address nor the token is printed. The listing's `expiresAt` is no longer expected.

## 3.3.0

- Added: `pwf run --cors <origin>` and `pwf dev --cors <origin>` (repeatable) answer cross-origin requests from the origins named, each one exact `scheme://host[:port]` (`*`, `null` and paths are refused). A request whose `Origin` is one of them gets `Access-Control-Allow-Origin: <that origin>`, and its preflight is answered with `204`: `GET, HEAD` for the app's files (granting only the cache and range headers it asks for), `GET, POST, PATCH, DELETE` under `/_host` (granting only `Content-Type`, `Authorization`, `X-App-Session`, `X-Pwapp-Request`). Every answer then says `Vary: Origin`; none ever says `Access-Control-Allow-Credentials`, so the local host's sign-in cookie never crosses origins, and its cookie addresses still require `x-pwapp-request: 1`. Under `--cors`, `pwf run` drops the `Access-Control-*` headers a build's `_headers` declares. Any other origin, and a run without `--cors`, is answered as before (`OPTIONS` is `405`).
- Added: a flag given more than once keeps every value in `ParsedArgs.lists` (`flags` keeps the last, as before).
- Added: the `pwf_describe_block {projectDir, type}` MCP tool (read-only). It finds the block a receipt's `type` resolves to — the folder's own blocks first, then its pinned packs, as `pwf dev` and `pwf build` resolve it — and answers, as text and `structuredContent`, the pack it comes from (`<id>@<version>`), its id and type, every prop descriptor as written (its `jsonSchema` with type, enum and bounds, `required`, `default`, `description`), `defaultProps`, `canHaveChildren`, its traits, and its whole `knowledge`. An unknown type is a tool error with `UNKNOWN_BLOCK_TYPE`, naming close matches. `pwf_describe_project` keeps its short list and points to it.
- Added: `pwf add @pwpack/<handle>/<name>[@<version>]` (and `pwf_add_pack` with that id as `pack`) adds a pack from the signed-in PhiWebs workspace. An argument that is a pack id and not an existing path is looked up in the API's `GET /api/pwpacks/sources` (scope `marketplace:read`, already asked for by `pwf login`); the pack is downloaded, its bytes checked against the sha256 PhiWebs gives, and installed exactly as a local `.pwpack` (same cache, pin and requirement). A pack PhiWebs skips is refused with the reason and what to do (`PACK_NOT_LICENSED`, `PACK_PATTERNS_ONLY`, `PACK_SOURCE_NOT_STORED`, `PACK_LISTING_MISSING`, `PACK_SOURCE_CHANGED`), one the workspace does not have with `PACK_NOT_INSTALLED`, a wrong hash with `PACK_HASH_MISMATCH`, and no session with `NOT_SIGNED_IN` (run `pwf login`). The download address is never printed. `pwf add` takes `--server`.
- Fixed: `pwf login` ends the session it replaces. Before a new login for a server with saved tokens, it revokes the saved refresh token (as `pwf logout` does) and deletes the tokens, so each re-login no longer leaves another "PWFabric CLI" connected app until it expires. A revocation that fails does not block the login; it is reported in one line.

## 3.2.0

- Added: `pwf mcp`, a local MCP server over stdio for any MCP client (Claude Code, Cursor, VS Code, Gemini CLI, …). Tools: `pwf_create_app`, `pwf_create_pack`, `pwf_add_pack`, `pwf_add_block`, `pwf_describe_project` (read-only), `pwf_validate`, `pwf_build`, `pwf_pack` — the commands' own functions. Every tool takes `projectDir` (absolute) and writes only inside it; answers end with the next step and carry `structuredContent`; failures are tool errors with a code and the fix. Tools only (no sampling, elicitation, subscriptions or progress), no account, no network, no dev server. The server is also the entry `@pwfabric/cli/mcp`, the only one that loads `@modelcontextprotocol/sdk` (1.32.2), imported on demand.
- Added: `pwf login [--server <url>] [--no-browser]`, `pwf logout` and `pwf whoami` sign in to PhiWebs (`https://api.phiwebs.com`, or `--server` / `PWF_PHIWEBS_URL`): OAuth 2.1 authorization code with PKCE, a loopback redirect on `127.0.0.1`, endpoints from `/.well-known/oauth-authorization-server`, dynamic client registration remembered per server. Tokens are saved in the user's config folder (`%APPDATA%\pwfabric`, `$XDG_CONFIG_HOME/pwfabric` or `~/.config/pwfabric`), readable by the user only, and refreshed when they expire. No other command needs an account.
- Changed (internal): the commands' work is factored into functions that return results instead of printing, which the MCP tools call (`createApp`, `addPack`, `buildProject`, `packProject`); a reported failure carries a stable code (`CommandFailure`). Output and exit codes are unchanged.
- Fixed: `pwf validate` refuses a block type that neither the app nor a pinned pack defines (`UNKNOWN_BLOCK_TYPE`, an error), with the code and words `pwf build` uses: both now call the same check in `@pwfabric/pack`. It is not judged while a pinned pack is not cached.
- Added: a block id used twice on one page, nested blocks included, is an error in `pwf validate` and `pwf build` (`BLOCK_ID_DUPLICATE`, naming both paths).
- Fixed: `pwf run` never answers an address under `/_host` with `index.html`. Without a record host (a copied build, a `.pwapp`) it is a `404` with a JSON error, `NO_RECORD_HOST`, saying to serve the app folder or use `pwf dev`; a host address the host does not serve is a JSON `404` too.
- Added: `pwf build --router <hash|path|auto>` (default `hash`) and `--base <path>`: `boot.js` passes the router to `runApp()`, and for `path`/`auto` the shell carries `<base href>` (and, for `auto`, `<meta name="pw-router" content="path">`). The first-paint and page-hints scripts read the page off the path under path routing, so a deep link paints its own page.
- Fixed: a nested page path answered by `pwf run` or `pwf dev` no longer gets a second `<base>` when the shell already has one.
- Fixed: under `pwf dev`, a file of the app the local host cannot read (a JSON syntax error in `auth.json`, `entities.json`, a receipt, a seed) is reported as `JSON_INVALID <file>` (or `FILE_INVALID`), not `INTERNAL` with a stack trace. An engine error prints its message only; `pwf dev --debug` adds the stack. The "Build failed" page also prints its errors in the browser console.
- Changed: the build line names the atoms it did not compile and why: `56/57 atoms compiled (… ; 1 skipped: RestConnector (connector declared as data, no code to compile))`.

## 3.1.0

- Fixed: the page-hints script preloads an image only when a block marks it `priority: true` or it is an `image` block with `loading: "eager"`; a lazy image (the image block's default) is never preloaded.
- Added: a page's own theme. A receipt's `appearance` (`{ "use": "theme-<x>" }`, or a configuration) is resolved at build like the app's — the theme's light and dark tokens, the app's other members kept — and served in the receipt as `{ config }`; a page that wears exactly the app's appearance carries none. Its palette is in the theme stylesheet under `:root[data-pw-page="<key>"]`, the page-hints script names the page on `<html>` before the first paint, its webfonts are in the one webfont stylesheet with their stand-ins, and its first frame is painted in it. An unknown name is `THEME_NOT_FOUND` on the receipt.
- Changed: the facets of one provider ship in ONE module per vendor (`engines/<vendor>.<hash>.mjs`): each connection's entry in `engines/manifest.json` names it with the facet's `export`, so the vendor's shared code is no longer repeated per connection.
- Changed: served receipts (`pwpack/surfaces/*.receipt.json`) carry no `knowledge`; the source keeps it.
- Added: `pwf create --pack <name> [--id <pack id>] [--requires <folder|.pwpack>]` writes an empty pack folder: `pwpack.json` (`@pwpack/<name>`, `0.1.0`, `engines.pwfabric` the running engine's major), `README.md`, `atoms/README.md` and `.gitignore`. `--requires` caches, pins and requires the pack it stands on, as `pwf add` does.
- Added: `pwf add block <category>/<type> [--dir <project>]` writes `atoms/blocks/<category>/<type>/manifest.json` (no props yet, a `knowledge` skeleton) and a `component.tsx` that renders from its props and holds no words of its own, in a pack or an app folder. Names are kebab-case, 2–50 characters; a type the folder already has is refused. `pwf add <pack>` is unchanged; a pack folder named `block` is given as `./block`.
- Added: `@pwfabric/cli/authoring`, a light entry (no dev server, compiler or runner) with `createPack` and `addBlock` (the functions behind the two commands), `readProject` (a folder as `pwf validate` and `pwf pack` read it), `blockManifest`, `blockComponent`, `scaffoldNameProblem`, `PACK_ID` and `UsageError`, so a tool can scaffold and pack without running the binary. The package entry re-exports them.
- Fixed: `pwf validate` no longer reports `MESSAGES_MISSING` for a pack (a folder whose `pwpack.json` has no `app` member): a pack is not opened as an app.

## 3.0.1

- Changed: `pwf validate` reports `MESSAGES_MISSING` as an error, in every language and also for apps with no `plan.json`; `session.*` is asked for whenever the app has a password method, its own sign-in screen included. The `pwf create` starter writes `ui.retry` (#61).
- Added: `@pwfabric/cli/host` exports `authDeclarationOf` and `entityDeclarationsOf`; `RecordStore` takes `{ entities, seed, relationReadable, readOnly }`, so a host without the app folder on disk can use it (#61).
- Fixed: the app's own media (`/pwpack/media/*`) is served with `frame-ancestors 'self'`, so a page can embed its own PDF; pages keep `'none'` (#61).
- Fixed: under `pwf run`, a signed-out write answers 401 before the read-only refusal, as `pwf dev` does; a signed-in caller still gets `READ_ONLY` (#61).
- Fixed: the page-hints script preloads a deep link's frame only where the first-paint script uses it (#61).

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- **Shell format** (a host that serves or rewrites a build must follow): `pwf build` paints each page's first frame. The entry frame is in `<template id="pw-entry-frame">` and `#root` is empty; other pages are `pwpack/surfaces/<key>.html`; the shell carries `pw-first-paint` and `pw-page-hints` JSON and two more inline scripts, so `script-src` has three hashes; no static per-page preload links; boot.js carries no deep-link hints. Not painted: an app that requires sign-in, and `app.signIn` (#52, #57).
- The gateway session endpoint of `pwf dev` / `pwf run` answers a visitor with no session `200 { data: { signedIn: false } }`, not 401 (#57).
- `project.json` gains `messages`, `signInSurfaceId` and `identity.registration`; it has no `title` when the plan has none, and the shell has no `lang` when the plan has no locale (#49, #50, #57).
- The dev host's auth error codes: `method_unavailable` (was `provider_unavailable`), `invalid_state` (was `invalid_transaction`). Its principal answers carry `roles`. Registration follows `auth.json` `registration` (`403 REGISTRATION_CLOSED` / `INVITATION_REQUIRED`) (#49, #50).
- The record host is strict (types, `email`, bounds, `mustBe`, readable relations, `unique` → `409 CONFLICT`); a 409 message names each key field (#51, #56).
- `pwf validate` and `pwf build` refuse `ENGINE_RANGE_EXCLUDED`: an app or pinned pack whose `engines.pwfabric` excludes the running engine. `me` and `__*` are reserved source ids (`SOURCE_ID_RESERVED`). `frame-src 'self'` opens only for `.pdf` / `.txt`. `LocalHost` implementations add `reseed()` (#50, #51, #56).

### Other changes

- Added: `app/plan.json` `messages` copied into `project.json` (`MESSAGES_INVALID`); `pwf validate` `MESSAGES_MISSING`; `pwf create` writes `locale` and its `notFound.*` messages (#49, #56).
- Added: `pwf build` writes `fields` and `requiresSession` on own-records sources; the `ownerName` role (#50, #51, #58). `cli/host` exports `withRecordFields` and `withSessionSources`.
- Added: `pwf migrate blocks [dir] [--check] [--json]` — writes a block's props into its manifest from its zod schema and its code's fallbacks, and reports every disagreement (#53, #54).
- Added: `pwf build` checks every receipt's props (`BLOCK_PROP_*`), and `pwf validate` warns `STATUS_KEY_UNKNOWN` (#53, #56).
- Added: `pwf run` serves a sign-in app's local identity provider, br/gzip, and the build's `_headers` cache rules (#50, #51).
- Added: `pwf dev` reseeds the records when `app/content/`, `app/data/` or `entities.json` change, keeping the sessions (#56).
- Added: `pnpm check:hydration <app>…` (repository script): opens every painted page in a browser and fails on any hydration error or redrawn node (#57).
- Changed: `MESSAGES_MISSING` lists `auth.error.*` only when a provider or issuer can send the visitor back; the "unsupported provider, falling back to anonymous" line is gone (#56).

## 2.2.0

- Added: `pwf validate` (and `pwf pack`) warn `BLOCK_PROP_NOT_BINDABLE` about a `{{…}}` in a prop the block's manifest declares `bindable: false`, nested values included: since 2.1.0 the runtime leaves such a prop as written, so the mistake used to show only at render, as raw braces.
- Changed (behaviour, the record host): the `pwf dev` record host runs `prepareRecordWrite` (`@pwfabric/contracts`) on every create and update. A field the entity does not declare is refused; a field declared `server` is set by the host and a client value for it is refused; declared types are checked (new `enum` with `values`); a `required` field must have a value. One `400 VALIDATION_FAILED` lists every problem. **The owner-name heuristic is removed:** `ownerId`, `createdBy` and similar names no longer fill themselves — declare the owner field `server: "owner"`, and do not send fields the entity does not declare. `EntityField` carries `values` and `server`.
- Added (minor): `project.json` `locale`, written by `pwf dev`/`pwf build` from `app/plan.json` `locale`.
- Added (minor): an app's own not-found page — `pwpack.json` `app.notFound`: `pwf dev` and `pwf build` serve its receipt and write `project.json` `notFoundSurfaceId`.
- Added (minor): `pwf run <app>` (or `<app>/.pwf/out`) serves the app's records read-only — the same store and query path as `pwf dev`, the built receipts pointed at it; a create, update or delete is refused `403 READ_ONLY` with a sentence. `createLocalHost` takes `readOnly`.
- Changed: the dev record host lists rows in file order (seed order, then creation order; an update keeps the row's position); it no longer sorts them.
- Fixed: `pwf dev` and `pwf run` share one content-type table (csv, pdf, md, xml, ics, zip, audio, video, fonts); a path to a CSV is no longer answered with the app shell.
- Added: the app's policy carries `frame-src 'self'` when a page frames a document of its own media (`pwpack/media/*.pdf`, `.html`, `.htm`, `.txt`).
- Changed (behaviour, pwapp shell format — a host that serves or rewrites a build must act on it):
  - `seed.js` is gone: `embed.js` seeds every global.
  - The shell has no render-blocking script. The renderer is `<script async>` (none at all for an app behind a sign-in gate) and the runner loads it when it draws a page; the shell modulepreloads the runner and every shim and preloads the boot envelope files.
  - The runtime files are content-hashed: `assets/{embed,runner,boot,theme}.<hash8>.*`. Read their names from the shell; do not assume `assets/embed.js`.
  - `_headers` carries cache rules on disjoint paths: `/`, `/index.html`, `/shims/*`, the two manifests and `/pwpack/*` `no-cache`; `/assets/*`, `/blocks/*.mjs` and `/engines/*.mjs` `public, max-age=31536000, immutable`; `/pwpack/media/*` one hour. No source map ships to visitors.
  - `<meta name="description">` from `app/plan.json` `description` (new, optional) or the entry page's receipt `description`; `robots.txt` in the build.
  - A build whose identity has no `auth.json` writes `identity.door: false` in `project.json`.
  - Fonts: only the styles the theme draws (body weight plus 500/600/700, heading weight, mono regular, no italics); the stylesheet is preloaded and linked by the boot module; `theme.css` declares a metric-matched `"<Family> Fallback"` face and the theme stacks name it after each webfont.
- Added: `pwf run`'s `_headers` matcher takes a splat anywhere in a pattern (`/blocks/*.mjs`) and `! Name` (detach a header).

## 2.1.0

- Fixed: `pwf run` and `pwf dev` answer a page path that contains a dot (`/layout.two-pane`) with the app shell; only a path ending in a file type the server serves is an asset, and a missing asset of a known type is still a 404.
- Added (minor): `pwf build` and `pwf dev` add the origins a placed block declares (`definition.origins`) to the app's Content Security Policy, directive by directive; a block an app carries but no page places adds nothing, and a malformed declaration on a placed block fails the build.
- Changed: `blocks/manifest.json` carries each placed block's props with their `bindable` flag (`definition.props: [{ name, bindable? }]`), so the runtime can leave a `bindable: false` prop as written.
- Fixed: `pwf dev` reloads the page only when what it serves changed. A file the app does not read (a screenshot saved in the folder, an editor backup) no longer reloads the page and resets its state; `publishedAt` is fixed for the session.
- Added: `pwf validate` knows the row fields of a connector-served source from the entities its connector or provider declares (through `app/definitions/connections.json`), and reports `FIELD_UNKNOWN` for those too.
- Added (minor): `pwpack.json` is written with `name`, `description` and `category` after `formatVersion`, and `tokens` after `requires` (key order `id, version, formatVersion, name, description, category, engines, requires, tokens, license, app, packs`).
- Changed: `pwf create` writes `formatVersion` `1.1`.
- Added: `pwf validate` (and `pwf pack`) warn about block props in the receipts (`app/surfaces/*.receipt.json`) that do not fit the block's manifest: `BLOCK_PROP_UNKNOWN`, `BLOCK_PROP_ENUM` (names the allowed values), `BLOCK_PROP_TYPE`. Block types resolve as in `pwf dev`: the app's own blocks first, then its pinned packs from `.pwf/packs/`. A button with `size: "sm"` used to render as `medium` without a word.
- `pwf validate` and `pwf pack` report `FIELD_UNKNOWN` (a warning; the exit code does not change) for a receipt that reads a row field its data source's rows do not have, naming the surface, block, field, source and the known fields (data-protocol §2.4).

## 2.0.0

- No changes of its own; released with the other packages at 2.0.0. `pwf create` names `engines.pwfabric` `>=2.0 <3`.

## 1.2.0

- Added: `@pwfabric/cli/host`, a public entry for hosts other than `pwf dev`: `accessOf`, `parseRule`, `RecordStore`, `rewriteEntitySources`, `authAddresses`, `createLocalHost`, `readAuth`, `readEntities`, `readSeed`, `HostError`, `DEFAULT_DEV_USER`, `SESSION_COOKIE`, with their types (`Access`, `AccessVerb`, `AccessReach`, `Target`, `Caller`, `ListAnswer`, `AggregateAnswer`, `Scope`, `AuthDeclaration`, `EntityDeclaration`, `EntityField`, `Principal`, `LocalHost`, `LocalHostOptions`, `CreateLocalHost`). `pwf dev` imports the same entry.
- The envelope `auth.json` the local host writes states `apiBase` (every door, the external issuer included).
- Changed (stricter): once an app declares any access rule, a model no rule names is closed (`401`/`403`); an app with no rule stays open.
- Changed (stricter): a `count`-only grant answers the plain, unfiltered `/count` only; a filtered count and `/aggregate` need `list` and run over the rows `list` reaches.
- `pwf validate` and `pwf pack` report `ACCESS_RULE_MISSING` (an error) for every declared model no `access` rule names, including every model of an app with no `access` block; the message shows how to add a rule, with an explicit `public` rule for public data.

## 1.1.0

- The local host enforces the access rules of `auth.json` (`access.rules`): subjects `public`, `member` or a declared role; verbs `create`, `list`, `view`, `update`, `delete`, `count` (`read`, `write`); `own`. 401 without a session, 403 with one, 404 outside an `own` grant.
- `dev@localhost` signs in with every declared role; any other e-mail as a plain member. No password is checked.
- Collections are seeded from `app/content/` then `app/data/`.
- An `auth.json` holding only `access` is no identity: `project.json` carries none and no envelope `auth.json` is served.
- Envelope `auth.json` addresses are relative to the page.
- `pwf validate` also reports `SEED_INVALID`, `ENTITY_INVALID` and `ENTITY_UNDECLARED`.
- Removed: the draft entity `scope` and inferring owner collections from rule prose.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Changed (breaking): the local host offers the PhiWebs-account method as `phiwebs` (was `host`).
- `shimSource` and `isExportableName` moved to `@pwfabric/core`; `seed.js` no longer seeds `__pwfabric_sdk` (the renderer does).

## 1.0.0-rc.1

- `pwf --version` (and `-v`, `version`) prints the version.
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.
