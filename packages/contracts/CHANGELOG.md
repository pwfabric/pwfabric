# @pwfabric/contracts

## 5.6.0

- Added to a declared connector: `media.downloadUrl.thumbnail.content`, a path on the connection's host that answers the rendition itself, for an API that stopped signing its addresses.
- `RUNTIME_CONTRACT` is `"5.6"`. A pack that declares `"runtime"` `"5"` or `"5.0"` to `"5.5"` runs as before.

## 5.5.0

- Added: `@pwfabric/contracts/icon-svg` (`sanitizeIconSvg`, `sanitizeEnvelopeIcons`), the icon sanitiser of `@pwfabric/pack`, which exports it as before.
- Added to a declared connector: `write.upload.maxBytesByType` (another `maxBytes` per entity type) and `media.fileAddress` (each entry of a `jsonFields` list carries the file's own `address`, and a `thumbnail` token when it is no picture).
- Added the page action `cancelWrite`.
- `RUNTIME_CONTRACT` is `"5.5"`. A pack that declares `"runtime"` `"5"` or `"5.0"` to `"5.4"` runs as before.

## 5.4.0

- Added the finding `PLAN_FRAME_ANCESTORS_INVALID` (PWF1307).

## 5.3.3

No changes in this package; released with the rest of the engine.

## 5.3.2

- Added to `@pwfabric/contracts/secure-url`: `cssValueText`, `cssDeclaration`, `cssSelectors`, `cssBlockText`, `cssStringText`, `isCssPropertyName` and `cssTokenEnd`, which write text into a stylesheet so that it cannot end its declaration, its rule or the `<style>` element.
- Added: the finding `THEME_VALUE_UNSAFE` (PWF5015).
- Added: `isUnderBasePath(pathname, basePath)` (also in `./secure-url`), the check of whether an address that gets a token stays under a base. It refuses a path in which a server may read a dot segment (`/base/..%2fother`, `..;/`, `..%20/`, encoded once or more), and lets an encoded slash in an id through.
- Added the finding `EXPRESSION_NAME_UNKNOWN` (6115): an expression reads a name nothing on the page provides.
- A prop shape's keyword with the wrong JSON type (`properties` that is a list, `anyOf` that is an object) is not read by `checkPropValue` and `coercePropValue`, which threw or read into it, and `propShapeProblems` reports it. A member is looked up among an object's own (`constructor` found an inherited one).

## 5.3.1

- **Security: a font stack is judged in linear time.** The check of a `font` rule in an edit policy (`checkEditValue`, `checkEditedFile`) and of a `fontFamily` block token (`blockTokenValueProblem`) could take exponential time on a value that does not match, so a file edited in a library could stop the page that reads it. The same values are accepted and refused as before.
- `checkEditedFile` and `diffJson` compare a long list of items with ids in linear time.
- Added: `ProjectIdentityIssuer.endSession`, `true` or an https address: signing out also ends the session at the issuer. An edit policy can never open it.

## 5.3.0

- A block colour a theme sets only in its light palette (`surfaceLow`, `heading`, any camelCase name beyond the named ones) has a dark value: its lightness is moved onto the dark ground, keeping its place between the ground and the text, with its hue. Under a `darkTheme` that states its own `background` it was written `initial`, so every block fell back to its own default in dark mode; without one, the light value was kept (a pale patch on the dark page). A value that is not a hex colour is kept as written; a colour the dark palette sets wins.
- Added: a prop descriptor may state `bindableFrom`, the roots a binding in the prop may read (`["state"]`; `[]` for helpers and literals only), with `expressionRoots` and `rootsOutside` to read them, and the finding `BLOCK_PROP_BINDING_SOURCE` (6108). For a prop whose value the block acts on, so data read from a source cannot make the app run an action.
- **The record write keeps a text field's length and form, and a date the calendar has.** `minLength`, `maxLength` (characters, not bytes) and `pattern` (the whole value) on a `text` or `email` field are checked by `prepareRecordWrite` (`code: must be at most 5 characters`); `maxLength` was ignored, and 21 characters were stored where 5 were allowed. A `date` must name a real day and time: `2026-02-30` was accepted (it rolled on to 2 March). Added: `isCalendarDate`, `recordPatternOf`, and the finding `ENTITY_FIELD_RULE` (3108).
- Added: a block word (`definition.messages`) may say `includes` beside `when`: it is read only while that prop, a list, holds one of the values (a toolbar asks for its link words only when `tools` holds `link`). `is` never matched a list.
- The `write` action's schema has `onError`, the page actions run once the write has failed.
- Added the findings `ACCESS_CREATE_CANNOT_ASSIGN` (4106) and `FRAME_ORIGIN_UNKNOWN` (6109).
- The same for a block's look tokens: a hex colour a theme sets in `theme.blocks.<block>.<token>` and its dark palette does not restate is moved onto the dark ground; it was carried into dark as written.
- Added: a data source may state `recordId` (a string or number, usually `{{state.id}}`): it reads one record by id and binds that record (data-protocol §2.2.1). Added the findings `SOURCE_RECORD_ID_INVALID` (3008), `SOURCE_RECORD_ID_SUGGESTED` (3009) and `ACCESS_VIEW_MISSING` (4107).
- Added the finding `BLOCK_STYLE_EXPRESSION` (6110).
- Added the finding `BLOCK_KEY_UNKNOWN` (6111).
- Added the finding `BLOCK_STYLE_USE_LAYOUT` (6112).
- Added the finding `MAP_EXPRESSION_COMPUTED` (6113).
- Added: the finding `STATIC_DATA_EXPRESSION` (3010), a warning: a `{{…}}` in a `static` source's `staticData`, which is bound as written.
- `blockNodeMembers()` (`@pwfabric/contracts/schemas`): the block node members the engine reads, from `blockSnapshotSchema`. Finding `BLOCK_KEY_NOT_READ` (PWF6114).
- A theme's font stack is written with every family name that is not a row of CSS identifiers quoted (`cssFontFamilyList`): `Baloo 2, sans-serif` was no font-family (`2` is not an identifier), the browser dropped it and the text fell back to another font. `Source Sans 3` and `Exo 2` too.
- `assembleIntoLayout` takes `pageKey` and marks each of the page's own top-level nodes with it (`PAGE_OF`, `pageOf`), so a renderer knows the page's blocks from the layout's.
- Finding `WRITE_VALUES_MISSING` (3011); `BLOCK_STYLE_USE_LAYOUT` (6112) is retired.
- The action schema has `print`, `copy` and `share`; a behaviour may state `when` (with `event: "when:true"`).
- Added: `normalizeEventName`, `isWhenTrueEvent`, `whenTrueActionAllowed` and `WHEN_TRUE_ACTIONS`, the one rule of a `when:true` behaviour; finding `WHEN_TRUE_ACTION_REFUSED` (3012).

## 5.2.0

- `RUNTIME_CONTRACT` is `"5.2"`. A pack that declares `"runtime"` `"5"`, `"5.0"` or `"5.1"` runs as before.
- `@pwfabric/contracts/findings`: the one list of the numbers `pwf` prints with its findings (`FINDING_LIST`, `FINDINGS`, `FINDING_RANGES`, `findingNumber`, `findingLabel`, `withFindingNumber`). A number is given once and never reused; a retired finding keeps its line. `UNNUMBERED_FINDINGS` names the two codes that have none and why.
- `executionIdentityFaults(identity)`: which parts of an execution identity the contract does not take, so a tool can name the cause of a decision `blocked` for `identity`.
- Finding numbers 3007 `SOURCE_CYCLE` and 6303 `ON_SUCCESS_NOT_RUN`.

- A block manifest's `definition.messages` entry may carry `is`, the values of the prop `when` names under which the word is read (`{ "id": "ui.form.email", "when": "type", "is": ["email"] }`), and `unless`, a prop that turns the word off. An entry without them reads as before.

## 5.1.0

- `RUNTIME_CONTRACT` is `"5.1"`. A pack that declares `"runtime": "5"` or `"5.0"` runs as before; one that needs `urlEncode` may declare `"5.1"`.

## 5.0.1

- A `rest` data source takes `upload: { path, origins? }`: a written file goes straight to storage (data-protocol §4.5).
- Interaction: an input field may be an array (`InteractionArrayField`: `type: "array"`, `items` of one scalar type with an optional `enum`, `maxItems` 1–64 required, optional `minItems`). `InteractionField` is the union of it and `InteractionScalarField` (the 5.0 field).
- `BlockMountContext.perform?(action)`: a mount block runs one surface action and gets a promise of how it ended (`BlockActionOutcome`): a write `{ ok: true, record }` or `{ ok: false, reason, fields?, detail? }`, any other action `{ ok: true }`, a refused one `{ ok: false, reason: "refused" }`.

## 5.0.0

### Breaking changes

- Surface blocks take `repeatEmpty` and `repeatLoading` beside `repeat`.

- `pwpack.json` `category` is one of seven kinds of pack (`PWPACK_CATEGORIES`: foundation, widgets, themes, patterns, connectors, capabilities, solutions); any other value is invalid.
- `RUNTIME_CONTRACT` is `"5.0"`. A pack binds with `pwpack.json` `"runtime": "5"`; a pack of runtime 4 is refused (`RUNTIME_UNSUPPORTED`).
- `classifyAtom` and `classifyPackPath` read the canonical layout only: atoms under `atoms/`, shared code under `atoms/lib/`. The rootless layout (`blocks/…`, root `lib/`) classifies as nothing.
- A behavior's `event` is `<namespace>:<name>` only (`block:click`); the dotted 4.x form is refused by the schema.

### Added

- The capability module (`capability-module.ts`): a capability atom names a `namespace` and exports `helpers` (pure functions called as `{{<namespace>.<helper>(…)}}`) and `actions` (run by `{ "type": "capability", "capability", "action", "input", "resultKey", "loadingKey", "errorKey", "onSuccess" }`, a new surface action). `CapabilityModuleDescriptor` is what a build ships.
- A capability atom's id is `capability.<name>` (it was `platform/<name>`).
- `ExecutionProfile` gains `native` (the host's own realm, only with `mode: 'trusted'`); execution identities take real pack and atom names (`@pwpack/<publisher>/<name>`, `form.file-dropzone`) and prerelease versions. `DynamicBlockDescriptor.execution` carries the build's decision.
- `InteractionRequest.key`: the idempotency key of a write.
- The framework-neutral block module (`block-module.ts`): `BlockMount` (`mount(el, props, ctx)` returning `{ update?, unmount? }`), `BlockFirstFrame` (`html(props, ctx)`), `BlockMountContext` (`blockId`, `blockType`, `locale`, `interactive`, `word`, `emit`, `signal`, `placeChildren`). A block need not be a React component.
- `definition.events` in a block manifest (`BlockEvent`: `name`, `description`, `payload?`): the events a block emits.
- `AppInteraction` and its types (`app-interaction.ts`): the Interaction 1.0 contract an app instance offers an agent (observe, invoke at a revision, subscribe).
- `decideExecution` and the execution types (`isolation.ts`): a host-owned, fail-closed decision (`trusted`, `isolated`, `blocked`) for executable pack content against exact host pins.
- The `navigate` action takes an optional `target`: `"_top"` loads the address as a document (a page's own document, with its own head and policy) instead of swapping the page in place; `"_self"` or absent keeps the existing behaviour.
- The `write` action takes `method` and `path`, and its `statusKeys` take `progress` (see `@pwfabric/runtime`).

### Fixed

- A page that binds `platform/entities` no longer drops the layout's `formBindings`: they are concatenated, the layout's first, and the page's binding of a form id both declare wins. The layout's write-only sources were fetched (POSTed) at every load.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

- `RUNTIME_CONTRACT` is `"4.4"`, the `MAJOR.MINOR` of `@pwfabric/runtime` 4.4.0 (the runtime's behaviour did not change; the contract follows the package version). A pack that declares `"runtime": "4.3"` or lower still runs.

## 4.3.1

Never published; these changes ship in 4.4.0.

### Security

- The edit policy checks every string inside an edited array or object value, at any depth: no binding expression (`{{`), plain text (no markup or control characters), no locked key, `__proto__`, `constructor` or `prototype` key, and a cap on depth and size. Before, only top-level strings were checked.
- New `isSafeCssValue` and `isSafeCssVarName` (`@pwfabric/contracts/secure-url`) for the places a token reaches a stylesheet.

### Changed

- Behaviour change: an `oidc` provider's e-mail is treated as NOT verified when the provider sends no `email_verified` claim (before, only an explicit `false` blanked it). A provider whose e-mail is trusted without the claim says so with `trustEmail: true` in its declaration (default `false`). `trustEmail` is locked against library edits.

## 4.3.0

### Added

- `pwpack.json` `runtime`: the runtime contract a pack binds to, `"4"` or `"4.2"` (`PwpackIdentity.runtime`, `PwpackIdentitySchema`; format 1.3). `RUNTIME_CONTRACT` (now `4.3`) is the `MAJOR.MINOR` of `@pwfabric/runtime`; `isRuntimeCompatible(packRuntime, engineRuntime?)` is true when the majors are equal and the engine's minor is at least the pack's; `parseRuntimeContract` and `PWPACK_RUNTIME_PATTERN` read and check a value. A test fails when `RUNTIME_CONTRACT` and the runtime package's version disagree.

### Changed

- `PwpackIdentity.engines` is documented as the older way to state compatibility: ignored when `runtime` is present. Still read, not removed.

## 4.2.0

### Changed

- Documentation only: `write.upload` names the `{entityType}` placeholder for `path` and `paths`, and notes that a configuration value in an upload path must not be empty.

## 4.1.1

No changes in this package; released with the rest of the engine.

## 4.1.0


### Breaking changes

- `IDENTITY_METHODS` is `['password']`: the `google` and `github` methods are removed (`IdentityMethod` is `'password'`), and `SOCIAL_METHODS`, `SocialMethod`, `IdentityConnection`, `IdentityConnections`, `IdentityConnectionSchema` and `SocialMethodSchema` are removed. `ProjectIdentity.connections` is removed (the strict schema refuses it); `ProjectIdentity.providers` replaces it. Sign-in at a third-party provider is declared by configuration (below); the engine names no provider. The atom classifier follows `IDENTITY_METHODS` (only `auth/password.knowledge.json` is a method atom).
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

- Added: generic sign-in providers. `ProjectIdentity.providers` (`topology: "app"`) lists `IdentityProvider`s (`IdentityProviderSchema`, `@pwfabric/contracts/schemas`):
  - `id` (the button's `method`; lower-case, not `password`), `label`, optional `labelKey` (the app's message id, wins over `label`);
  - `kind: "oidc"` (`issuer`, endpoints discovered at `{issuer}/.well-known/openid-configuration` unless `authorizeUrl`, `tokenUrl`, `userinfoUrl` are stated) or `kind: "oauth2"` (`authorizeUrl`, `tokenUrl`, `userinfoUrl` required, no issuer);
  - `clientId`, `clientType` (`public` default, or `confidential`), `scopes`, `scopeSeparator` (`" "` default, or `","`), `pkce` (default `true`; refused `false` for a public client), `authorizeParams` (extra authorize parameters; the flow's own are refused), `clientAuth` (`body` default, or `basic`, for a confidential client), `refresh` (default `true`: keep an issued refresh token);
  - `profile` (`subject`, `email`, `name`: paths into the profile response, defaults `sub`, `email`, `name`) and, for `oauth2`, `emailLookup` (`url`, `list`, `address`, `primary`, `verified`).
  There is no secret field: a confidential client's secret is stored on the host and `.strict()` refuses one in the declaration. Provider ids are unique; providers on `topology: "external"` are refused.
- Added: the authorization-code flow as pure steps for any host that brokers a provider (`@pwfabric/contracts/identity-provider-flow`, a subpath so the visitor bundle does not carry it): `buildAuthorizeUrl` (always `state`, PKCE S256, the declared scope separator and extra parameters), `callbackFailure` (a refused consent is `access_denied`), `newCodeVerifier` / `codeChallengeOf`, `providerEndpoints`, `parseTokenResponse` / `parseBody` (JSON or form-encoded; an `error` in a 200 fails), `readProviderPath`, `pickEmail`, and `completeProviderSignIn` (token request with `Accept: application/json`, secret in the body or HTTP Basic, userinfo with the access token, the optional e-mail lookup, `ProviderSignInError` codes `access_denied`, `invalid_request`, `invalid_state`, `expired`, `email_missing`, `provider_error`, `server_error`). The code is redeemed by the host only, public or confidential; the browser never spends a code.
- Guard: `generic-engine.test.ts` bans a quoted `google` or `github` (the old methods); nothing is allowed.

### Security

- Edit policy: only `appearance.json`, `navigation.json`, `layout.receipt.json`, `surfaces/**/*.receipt.json` and `messages/*.json` can ever come from a library (`isEditableAppFile`, an allowlist). `checkEditedFile` refuses an edited `auth.json`, `connections.json`, engine or connector declaration, `definitions/` file, `project.json`, `pwpack.json` or the edit policy itself, whatever the policy says, and `editPolicyProblems` refuses a policy that names one. `EDIT_LOCKED_SEGMENTS` gains `tokenUrl`, `authorizeUrl`, `jwksUri`, `issuer`, `loginUrl`, `registerUrl`, `logoutUrl`, `sessionUrl`, `startUrl`, `gatewaySessionUrl`, `gatewayLogoutUrl`, `apiBase`, `resource`, `scopes`, `doorScope`, `host`, `engine`, `clientId`, `redirectUri` and the generic provider fields (`providers`, `userinfoUrl`, `emailLookup`, `authorizeParams`, `clientType`, `clientAuth`, `scopeSeparator`, `pkce`). Migration: a policy that listed one of those files or paths is now refused; move the setting out of the library.
- No token over plain http. `isTokenSafeUrl`, `insecureTokenUrlReason` and `isLoopbackHost` (new) say which addresses may receive a bearer token, a code or a client credential: `https`, or `http` on `localhost`, `127.0.0.1`, `[::1]` or `*.localhost`. `ProjectIdentityIssuerSchema` (`issuer`, `authorizeUrl`, `tokenUrl`, `jwksUri`, `apiBase`) and `IdentityProviderSchema` (`issuer`, `authorizeUrl`, `tokenUrl`, `userinfoUrl`, `emailLookup.url`) refuse any other address; `completeProviderSignIn` refuses it too. Migration: an `auth.json` whose issuer, endpoints or `apiBase` is `http://` on a non-loopback host must move to `https://`.
- Values bound into an address. `isSafeBoundSegment` (new): one path segment with no `/`, `\`, `..`, `.`, `?`, `#`, `%`, whitespace or control character, and nothing decoded first (so `a\/b` and `%2f` are refused). `wholeAddressProblem` and `ADDRESS_KEY` (new): `engineDeclarationSchema` now refuses a template that begins with a placeholder (`{x}`, `{x}/more`) in `search.path`, `enrich.path`, `enrich.batch.path`, `media.derived[].path` and an address key (`url`, `path`, `uri`, `href`, `endpoint`, `address`) inside `search.body`: a declaration may not take a whole URL or path from a bound value. Migration: start such a template with a fixed path or `https://` address.

## 4.0.0

### Breaking changes

- `IDENTITY_METHODS` and `SOCIAL_METHODS` no longer contain `'microsoft'`; the types `IdentityMethod` and `SocialMethod` are narrower, and a project that lists `microsoft` in `methods` or `connections` no longer parses. `IdentityConnection.tenant` is removed (the schema is strict, so a `tenant` key is refused). Migration: sign people in at that provider as an external OIDC issuer (`topology: "external"` with `issuer`, `clientId`, `scopes`); the issuer's address carries the tenant.
- `IDENTITY_METHODS` no longer contains `'phiwebs'` (it is `['password', 'google', 'github']`): the method named one vendor's account, which the engine does not carry. `IdentityMethod` is narrower, and a project that lists `phiwebs` in `methods` no longer parses. Migration: sign people in at that issuer as an external OIDC issuer (`topology: "external"` with `issuer`, `clientId`, `scopes`), the same as `microsoft`; or use `password` (the app's own accounts) or a provider.
- The engine declaration's `transforms[]` takes `parts` (see runtime: `hosted-file-url` became `json-url`).

### Changes

- Added: an engine declaration's `read` names its records with exactly one of `items` (a list, as before) and `item` (one object: `read.item: "user"`, or `"$"` for the whole response); a single object that carries no id is the record `id: "item"`. The schema refuses a read with both or neither.
- Added: the surface action `download` (`connection`, `path`, optional `filename`, `loadingKey`, `errorKey`): a file fetched through a connection with the visitor's bearer token and saved (runtime: `DownloadAction`; also accepted in a write's `onSuccess`).
- Added: `ProjectIdentityIssuer` (and its schema) states `doorScope`, `resource` (RFC 8707), `apiBase` and `refresh` (`false`: no `offline_access` added).
- Added: the engine declaration (`engineDeclarationSchema`) can state, as data, everything one API needs, so the engine names no API:
  - `write.update` (`method` PATCH or PUT, a `path` below the collection naming `{id}`, its own `bodyWrap`);
  - `query`: how a filter (dialect `odata` or `params`; `operators`, `booleans`, `numeric`, `maxIn`), a sort, a limit, an offset and a search are put to the API; `field`/`fieldMap` naming, `select`, fixed `headers`, `nonIndexed` (columns the host has no index on; their reads carry the headers), `recordKey` (a filter on the record's address reads that one record), and a next-page link followed up to `maxPages`;
  - `search`: a POST search (`path`, a JSON `body` template, `items`, `map`, `more`, `pageSize`, `maxPages`, `args` allow-list);
  - `enrich`: fields only a read per row returns, optionally batched;
  - `media`: pictures fetched with the connection's token (`fields`, `via`, `derived` pictures addressed by the row's key, `hosts`, `extensions`, `rebase`, `maxBytes`, `jsonFields`, `lazy`) and `media.downloadUrl`: a signed address looked up at `via` and read at `path` (segments), with an optional smaller `thumbnail` rendition (`size`, `via`, `path`) that falls back to the whole file;
  - `write.upload`: files stored per entity type (`paths`), an address `query`, the `response` keys that say what was stored, and `pictureValue`, the JSON a picture column receives (`$images`/`$imageFields`/`$imageAlts`);
  - `read.rename`: a row key read along path segments, for a key that holds dots or an `@`.
- Added: `@pwfabric/contracts/edit-policy`: an app's edit policy (`EditPolicy`, `editPolicyProblems`, `checkEditedFile`, `diffJson`): which files of an app a site editor may change, which props of which blocks (`siteEditable`), within what values; removing and reordering only in block trees, locked segments, no bindings.
- Added: `isIdentityField` (`@pwfabric/contracts/record-write`): whether an entity field names a person. An `aggregate` grant never counts by one.
- Added: a data source's `aggregate.groupBy` (one `{ key, value, count }` per value, bound as `groups`), `ENGINE_QUERY_OPERATORS`, and `EntityQuery.expand` entries in a source's query.
- Added: the theme colour `selected` (`--pw-color-selected`, `--pw-color-selected-edge`, `--pw-color-on-selected`, emitted only when set; a block falls back to the primary), and a block token type `fontFamily` (a font stack or `var(--…)`).
- Fixed: a row with `wrap: true` lets its cells wrap.

## 3.15.0

- No changes; released with the other packages at 3.15.0.

## 3.14.3

- No changes; released with the other packages at 3.14.3.

## 3.14.2

- No changes; released with the other packages at 3.14.2.

## 3.14.1

- No changes; released with the other packages at 3.14.1.

## 3.14.0

- No changes; released with the other packages at 3.14.0.

## 3.13.0

- No changes; released with the other packages at 3.13.0.

## 3.12.0

- Added: high contrast moves mid-tone fills until their ink reads at 7:1.
- Fixed: error text is measured as drawn, with the error ink.

## 3.11.0

- Added: `foldForSearch(text)` — lowered the Turkish way, accents taken off, `ı` written `i` — the one fold `contains` and `startsWith` compare through.
- Added: an origin in a block's `definition.origins` or a plan script's `origins` may start its host with the CSP wildcard `*.` (`https://*.example.com`) for connect, frame, img, media and style. A `script` origin stays exact; `*` alone, a wildcard elsewhere and one on a top-level domain stay invalid.
- Added: a prop descriptor's `withChildren: false` — the prop is read only while the block has no children.
- Fixed: an app layout's frame root (its one top-level block, holding the page slot) is drawn at the viewport width unless it states a `widthScope`. A frame copied without the foundation's `widthScope` was boxed at the theme's `containerMaxWidth`, navbar included.

## 3.10.0

- Added: persistence `sessionState: string[]` — the state keys kept in the visitor's session across the app's pages (data-protocol §1, envelope §4).
- Added: the actions `addToState` (append to the list at `state.<key>`) and `removeFromState` (drop the element at `index`), in `surfaceActionSchema`.
- Added: a `write` action takes `onSuccess`, page actions run after a successful write only (no `write` or `auth:*` among them).
- Removed: the persistence config members `defaultCacheTtl`, `maxRetries`, `timeout`, `persistenceEnabled` and `storageKey`. No host read them; the schema still carries unknown members, so a receipt that writes them stays valid and nothing changes for it.

## 3.9.0

- Changed (upgrade note): an appearance that states no `mode.policy` follows the device (`system`) only when it carries a dark palette — a non-empty `darkTheme` — and is light only otherwise. It was always `system`, and a dark variant derived from the light tokens drew an app that never asked for dark dark on a dark device. A stated `system` or `dark` still derives. `resolveAppearanceMode(config, hostDarkTheme?)` applies the rule (the optional second argument counts dark tokens a host lays under the config). An app that relied on the implicit dark variant states `"mode": { "policy": "system" }`.
- Added: `hasDarkPalette(darkTheme)`: whether a token set sets any token.

## 3.8.0

- No changes; released with the other packages at 3.8.0.

## 3.7.0

- Added: block look tokens. A block manifest declares its own look knobs in `definition.tokens` (`{ name, type, default, description }`; `color`, `length`, `number`, `fontWeight`, `lineHeight`); a theme sets them in `blocks.<block>.<token>` (dark in `darkTheme.blocks`), emitted as `--pw-<block>-<kebab-token>` and merged per block, per token (`blockTokenDescriptors`, `blockTokenValueProblem`, `blockTokenVars`, `mergeThemeBlocks`). A length carries a unit (a bare `0` is refused: it breaks inside `calc()`); a value that could leave its declaration (a backslash, an unbalanced bracket or quote) is never emitted; block and token names are checked and merged into null-prototype objects.
- Added: typography per heading level, `headingWeightH1…H6` and `headingLineHeightH1…H6` (`--pw-font-weight-h<n>`, `--pw-line-height-h<n>`); an unset level follows the heading weight / line height.
- Added: a `ui-appearance` atom may name the theme it builds on in `extends`, and write only what differs.
- Changed: a theme layer that states its own `colors.background` is a new palette — the lower layers’ block colours (`heading`, `link`, `codeSurface`, …) do not reach it (`mergeColorLayers`); the cascade resets each dropped one with `initial`, so a dark page no longer draws an app’s dark heading.
- Changed: the built-in fallback theme (`DEFAULT_APPEARANCE_THEME`) is foundation’s `theme-base`: neutral grey and one blue `#2563eb`, system sans, 6px corners, light shadows (was indigo `#4f46e5` and Inter). An app that names no theme draws as one that wears the base.
- Added: `chrome` on a placed block (page chrome, left out of the llms files).

## 3.6.1

- No changes; released with the other packages at 3.6.1.

## 3.6.0

- Added: `definition.messages` on a block manifest (`AtomBlockDefinitionMetadataSchema`, `BlockMessage`): the `ui.*` words the block reads of its own, each `{ id, prop?, when? }`.

## 3.5.1

- No changes; released with the other packages at 3.5.1.

## 3.5.0

- Removed (upgrade note): `@pwfabric/contracts/webfonts` — the webfont allow-list (`WEBFONT_ALLOW_LIST`, `findAllowedWebfont`, `isAllowedWebfont`, `allowedWebfontsIn`, `parseFontStack` and their types). Fonts are the app's own files, listed in a theme's `fonts`; the engine knows no font service.
- Added: a theme's `fonts` (`{ family, files: [{ src, weight, style?, unicodeRange? }], fallback? }`) in the theme schema and types (`SurfaceThemeFont`, `FONT_FALLBACKS`).
- Changed: a block's `definition.origins` has no `font` directive; declaring one is a schema error.
- Added: `@pwfabric/contracts/app-layout` and `@pwfabric/contracts/app-locales` (layouts and apps in several languages).

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- No changes; released with the other packages at 3.3.0.

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- Fixed: `AtomFileManifestSchema` accepts a `ui-appearance` atom's own `darkTheme` (a surface theme, as `appearance.md` describes). The schema is strict and refused every theme atom that shipped its dark variant.

## 3.0.1

- No changes; released with the other packages at 3.0.1.

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- The package root is zod-free. zod schemas and zod-based parsers moved to `@pwfabric/contracts/schemas` (`AtomFileManifestSchema`, `surfaceDocumentSchema`, `safeParsePwpackIdentity`, `resolvePackClosure`, `SURFACE_EVENT_PAYLOAD_SCHEMAS` …); the root re-exports their types as types (#53).
- The root no longer exports the **values** of the atom, `requires.packs`, record-write and webfont modules. They are on `@pwfabric/contracts/pack` (`classifyAtom`, `ATOM_KINDS`, `satisfiesSemverRange` …), `/record-write` (`prepareRecordWrite`, `isRecordServerField` …) and `/webfonts` (`WEBFONT_ALLOW_LIST`, `findAllowedWebfont`, `parseFontStack`). Every type stays on the root (#55).
- `statusKeys.message` is replaced by `statusKeys.reason` and `statusKeys.fields` in `surfaceActionSchema` and form bindings (#49).
- `prepareRecordWrite` is strict: a numeral is refused for a `number` and `"on"`/`1` for a `boolean`. New field rules `email` type, `min`/`max`/`integer` and `mustBe`; a `relation` must name a record the caller can read; an entity's `unique` keys refuse a duplicate with `409 CONFLICT` (#51).

### Other changes

- Added: `fabric/block-prop` — the manifest's prop shape (`PropShape`, a JSON-Schema subset) and `applyBlockProps`, `checkPropValue`, `coercePropValue`, `propDefault`, `propShapeProblems`. A block's `manifest.json` `definition.props` is its only prop definition; a value that does not fit is kept as written (#53, #54).
- Added: `auth:signIn`, `auth:register` and `auth:signOut` actions in `surfaceActionSchema`; `pwpack.json` `app.signIn`; `auth.json` `registration` (`open | invite | closed`, `registrationOf`); the `ownerName` server role (#50).
- Added: a data source's `fields` (name → declared type) (#51) and `requiresSession` (#58).

## 2.2.0

- Changed (behaviour, documented meaning): a data source's `fallback` is sample data for a source **nothing is connected** to serve (no registered connector, no entity facade, no records base). A real failure binds no rows, whatever `fallback` says (data-protocol §2.5; see `@pwfabric/runtime`).
- Added (minor): `prepareRecordWrite(input)` — the record write contract every server that hosts an app's records runs on a create and an update: envelope members (`id`, `entityType`, `createdAt`, `updatedAt`) are dropped; a field the entity does not declare is refused; a field declared `server` (`"owner"`, `"createdAt"`, `"updatedAt"` or `{ "default": v }`) is set by the server, and a client value for it is refused, not dropped (a `default` field may be changed by an update); declared types are checked and stored as their type (`text`, `number`, `boolean`, `date`, `relation`, and new `enum` with `values`; a number or boolean sent as a string is accepted, a blank non-text value means no value); a `required` field must have a value and an update may not clear it. Every refusal is one `400 VALIDATION_FAILED` whose message lists `<field>: <reason>` joined with `; `. Also exported: `RECORD_SERVER_ROLES`, `RECORD_ENVELOPE_MEMBERS`, `isRecordServerField`, `readRecordFieldValue` and the types `RecordServerRole`, `RecordServerField`, `RecordFieldDeclaration`, `RecordWriteInput`, `RecordWriteResult`. A platform record backend implements the same contract.
- Added (minor): the `write` action in `surfaceActionSchema` — `{ type: "write", sourceId, op: "create" | "update" | "delete", id?, values?, statusKeys?: { loading, success, error, message, detail } }`.
- Added (minor): `pwpack.json` `app.notFound` (`PwpackIdentityApp.notFound`) — the key of the app's own not-found surface; it is not a route and stays out of `surfaceOrder`.
- Added (minor): `notFoundWhenEmpty` on a data source (`dataSourceSchema`) — the source is the record the page shows; settled with no record, the page is not found.
- Added (minor): `urlState` in the persistence capability config (`persistenceCapabilityConfigSchema`) — state keys that live in the page's address query.
- Added (minor): a theme may carry block colours the cascade has no name for (`codeSurface`, `codeHeader`, `codeText`, `codeMuted`, `codeBorder`, or any other camelCase name). `surfaceThemeToCSS` emits them as `--pw-color-<kebab>` (`--pw-color-code-surface`), they cascade like any colour, and their dark values come from `darkTheme.colors`. A name that is not camelCase, a value that could leave its declaration, or a token the cascade emits or derives itself is not taken. New export: `extraColorVars(colors)`; `SurfaceThemeColors` accepts the extra names.
- Added (minor): every allow-listed webfont carries metric-matched fallback metrics (`AllowedWebfont.fallback`, type `WebfontFallback`: `local` Arial / Times New Roman / Courier New, `sizeAdjust`, `ascent`, `descent`, `lineGap`), so a host can declare a `"<Family> Fallback"` face and the text does not move when the webfont arrives.

## 2.1.0

- Added (minor): `definition.origins` on a block manifest — the exact origins a block's own code reaches, by CSP directive (`connect`, `frame`, `img`, `media`, `font`, `style`); `BlockOriginsSchema`, `safeParseBlockOrigins`, `BLOCK_ORIGIN_INVALID`.
- Added (minor): `DynamicBlockProp { name, bindable? }` and `DynamicBlockDefinition.props`, the prop declarations a host hands the runtime in `blocks/manifest.json`.
- Fixed: a `setState` action without `value` (`{ "type": "setState", "key": "k" }`) parses again, as in 1.x, and so do `form:change` / `input:change` event payloads without `value`. zod 3 treated an object member typed `z.unknown()` / `z.any()` as optional; zod 4 makes it required, which 2.0.0 did not account for. Those members are now `.optional()`; the inferred types are back to `value?: unknown`.
- Added (minor): `pwpack.json` format 1.1 — four optional members on `PwpackIdentity` / `PwpackIdentitySchema`: `name` (non-empty string), `description` (string), `category` (lowercase slug, `PWPACK_CATEGORY_PATTERN`) and `tokens` (CSS custom property names the pack's blocks read from the host theme, `PWPACK_TOKEN_PATTERN`). A malformed value is refused with a message naming the member. Files without them parse as before.
- Fixed: `deriveDarkTheme` lifted a dark `primary`/`accent` until it cleared 3:1 on the derived dark **background** only. The derived card is one step lighter, so the lifted colour could fall under 3:1 on it (a light primary `#18181b` became `#60606c`: 3.09:1 on the page, 2.75:1 on the card). The lift now walks until the colour clears 3:1 on every derived ground — the background and, when the theme has one, the card. Same 0.05 lightness steps, same hue, same 3:1 floor; light themes are unchanged.
- Changes derived dark colours: themes whose primary or accent was lifted only just past 3:1 on the dark page now derive a one-or-two-step lighter primary/accent (and the matching `textOnPrimary`). Themes whose colours already cleared both grounds derive exactly as before.
- Added (minor): a connector or provider manifest may declare the entities it serves and the fields of their rows — `entities: [{ entityType, displayName?, fields: [{ name, type, label?, required?, targetTypeId? }] }]` on `AtomFileManifest` / `AtomFileManifestSchema`. `type` is one of the five app entity field types (`CONNECTOR_ENTITY_FIELD_TYPES`: text, number, boolean, date, relation); `targetTypeId` only on a relation. New exports: `ConnectorEntityFieldSchema`, `ConnectorEntityDeclarationSchema`, their types, and `connectorEntityFields(manifest)` — `entityType` → known row fields (`id` plus the declared names) for a host or validator. Manifests without `entities` parse as before.

## 2.0.0

- Changed (breaking): `zod` is a peer dependency at `^4.6.6` (was `^3.23.0`). zod 3 has no fix for GHSA “Zod can exhaust memory while validating oversized constrained collections”. A project on zod 3 stays on 1.x.
- Every exported schema is a zod 4 schema. Behaviour is unchanged: string-keyed records keep string keys, and a project identity's `connections` still names only the social methods it uses (`z.partialRecord`). Validation messages are zod 4's.
- Upgrading from 1.x: install `zod@4` and move the project's own schemas to it. What the engine's own move needed, for comparison:
  `z.record(X)` takes its key schema (`z.record(z.string(), X)`); a record keyed by an enum is exhaustive in zod 4 (`z.partialRecord` keeps the 1.x meaning);
  `refine(check, (value) => ({ message }))` is `refine(check, { error: (issue) => … })`; `ZodError.errors` is `.issues`; an issue `path` may hold symbols.

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- No changes; released with the other packages at 1.1.0.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Changed (breaking): the login method for an account on the PhiWebs platform is `phiwebs`, not `host` — `IDENTITY_METHODS` is `['password', 'phiwebs', 'google', 'github', 'microsoft']`, and its auth-provider atom is `auth.phiwebs` (`auth/phiwebs.knowledge.json`). A declaration naming `host` no longer parses. PWFabric is PhiWebs Fabric: the method names the platform on purpose.
- Docs: an `entity` data source binds its records as a list under its id, `{{<id>}}` (the comment said `{{data.<id>.items}}`).

## 1.0.0-rc.1

- Removed: `WorldId`, `WorldBlueprintId`, `TeamId`, `OrganizationId`, `ListingId`, `PublisherId`, `PlanCode` and their constructors; `PublisherStatus`, `PublisherRegistration`, `ExtendedPublisherDescriptor`, `SerializedEntitlementsV2` (deprecated; platform concepts belong to the host). Removed the retired single-manifest types `ManifestAuthor`, `ArtifactProvides`, `ArtifactEntryPoints`, `PackageManifest`; `ArtifactDescriptor.manifest` and `PackageValidationResult.manifest` are now `PwpackManifest`.
- Removed: the theme colour `colors.surface` and the `--pw-color-surface` variable. `colors.card` is the container colour's one name and emits `--pw-color-card` only; a theme that still carries `colors.surface` fails validation.
- `zod` is a peer dependency (`^3.23.0`), so an app and the engine share one zod; the unused `typescript` peer is gone (TypeScript 6/7 projects no longer get nested copies of this package).
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.

## 1.0.0-rc.0

First release under the @pwfabric scope.
