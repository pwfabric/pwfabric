# @pwfabric/runtime

## 5.6.0

- **Pictures of a declared connector no longer depend on signed addresses.** Some file APIs stop putting a key into the download addresses they answer; such an address then needs the visitor's token. With `media.downloadUrl`:
  - an address the lookup answers under the connection's own host and base path is fetched with the token (it was fetched without, and refused);
  - a picture whose address is refused is read with the token: a smaller rendition at `thumbnail.content`, when the connector declares it, else the file at `media.via`, as before;
  - once that happened, the connection's next pictures are asked for with the token first, without the lookup and the refused request.
  - The token still goes nowhere else. An API that signs its addresses is read as before.

## 5.5.0

- **A file that is no picture keeps its own address.** With `downloadUrl.thumbnail`, the `url` of a video or a document in a `jsonFields` list was bound to its thumbnail, and the file's address was lost. A connector that declares `media.fileAddress` now also binds `address` (the file) and `thumbnail` (its picture, asked for alone: a file without one yet is never fetched whole for it). `url` is as before, and a connector that does not declare it binds what it did.
- `statusKeys.progress` of a `write` action follows the files a declared connector stores, over all of them. It stayed at 0 until the write ended.
- Added: the action `cancelWrite`, which stops a write whose files are still being sent. The record is not written, and the write ends with the reason `cancelled`, as neither a success nor a failure.
- A declared connector's `write.upload.maxBytesByType` lets one entity type take larger files than the rest.

## 5.4.0

- **A `maxWidth` in `ch` or `em` counts the block's own characters.** It was measured in the font around the block unless the block's `style` set a `fontSize`, so a heading in the theme's size got a third of the width asked for. The block's root now measures it, in the font it is drawn in, per breakpoint too; the wrapper is as wide as the root and stands in its parent as before. A heading narrowed with a corrected number (`60ch` for 20 characters) is now as wide as it says. A block with children, an intrinsic one or one with a `width` is as before.

## 5.3.3

No changes in this package; released with the rest of the engine.

## 5.3.2

- Added to `@pwfabric/runtime/headless`: `createExpressionContext` and `evaluate`, so a tool reads an expression without React's renderer.
- **A number in a responsive `style` value is pixels, as in a flat one.** `fontSize: { "xs": 20, "md": 24 }` and `padding: { "xs": 8, "md": 24 }` were written without a unit, which a browser drops: the size was the block's own and the padding 0. A property that takes a plain number (`lineHeight`, `opacity`, `zIndex`, `order` …) keeps it. An app that wrote such numbers is now drawn with them, so its look can change.
- **Security: nothing written into a surface's stylesheets can leave its own rule.** A responsive `style` value, a `states`, `conditionalStates` or `groupStates` declaration, a keyframe or a block id that held a `}` or a line break could add rules for the whole document. What could end its rule is now left out, with a console word; valid CSS is written as before. Every selector of a comma list in `conditionalStates` (`:hover, :checked`) is attached to the block; the ones after the first matched anywhere in the document.
- **A number in `states`, `conditionalStates` and `groupStates` is pixels, as in `style`.** `hover: { "borderRadius": 8 }` was written without a unit, which a browser drops. A property that takes a plain number (`opacity`, `lineHeight`, `zIndex` …) and a custom property keep it as it is.
- A `sessionState` value that the page's address brought is noted in the session under `__address`, so a host can leave it out on a page where no link may choose that key.
- **Security: a picture a declared connector fetches with the visitor's token has to be under the connection's base path.** Only the origin was checked, so the address in a record could send the token to another path of a shared host. A picture elsewhere is left as its stored address; `media.via` reaches one through the connection.
- **Security: an address that a server may read with a `..` in it (`/base/..%2fother`, `..;/`, `..%20/`, also encoded twice) no longer counts as under a base.** The data service sends no token to it, and a declared connector sends no request: not for a picture's address, a next-page link, a download path, or a path the answer of its `resolve` pre-flight went into. An encoded slash in an id or a file name (`a%2fb`) is as before; a record type or a file named `%2e%2e` is now refused.

## 5.3.1

- **A text box written with only `stateKey` keeps its focus while the visitor types.** 5.3.0 seeded its `defaultValue` from state, and an `input` or `textarea` draws its field anew for a new `defaultValue`: every letter replaced the field, and the rest of the word was lost. The seed now goes to `value` for a block that takes it; a block that takes only `defaultValue` is seeded as before. Until an app has this fix, `value: "{{state.<key>}}"` beside `stateKey` avoids it.
- **Security: two apps in one page that each have a connector engine of the same atom id keep their own.** `ConnectorModuleLoader` kept engines by id alone, so the second app's connection was served by the first app's code, which was handed the second app's access token, and its own module was never fetched or checked against its integrity. Engines are now told apart by id, content hash and export. `isLoaded`, `getFailure` and `invalidate` also take a descriptor; with an id alone they answer for every engine of that id.
- **Two apps in one page that each have a capability of the same namespace keep their own.** The page held one module per namespace, so the app loaded last answered for both, in expressions and in `capability` actions. `loadCapabilities` now answers with the app's own `CapabilityScope`, and the renderer reads the one it is given as `capabilityScope`. A surface drawn without one reads the page's registry, as before (`registerCapability`, `capabilityHelper`).
- Two apps in one page that each have a block of the same type keep their own module. `BlockModuleLoader` kept modules by type alone, so the second app was drawn with the first one's code, and its own module was never run or checked against its integrity. Modules are now told apart by type and content hash. `isLoaded`, `getSync`, `getDefinitionSync` and `invalidate` also take a descriptor, and `register` takes one as a third argument; with a type alone they work as before.
- **Security: when the person `identity` names changes on an open page, or nobody is signed in any more, the page starts anew for whoever is here.** The rows read as the person before stayed on screen: until the next poll for a source with `refreshInterval`, for good for one without, unless its request read `me` or needed a session. An answer still on its way for them was drawn too. Now their rows, those answers, the page's state and what was typed go in the same commit, and every source is asked again. The same person (a renewed session, a new name), a sign-in on a page nobody was signed in to, and a host that learns who is here (`pending`) keep the page as it is. Two people without an id are told apart by `sub` or `email`.

## 5.3.0

- A surface drawn without an id writes its dark palette for surfaces without an id only (`[data-pw-surface=""]`). The bare `[data-pw-surface]` matched every surface in the document, with `!important`, so an app embedded in a host page and the host repainted each other in dark mode.
- `OAuth2PkceAuthProvider` reads the claims of an id token as UTF-8; a name outside ASCII arrived as mojibake.
- Added: the expression helper `now(minutes = 0)`, the visitor's local date and time to the minute as `YYYY-MM-DDTHH:mm` (the form a `datetime-local` field stores), shifted by whole minutes. `today()` gave the date only, so a page could not hide the times of today that have passed.
- A prop that declares `bindableFrom` resolves only from those roots: a binding that reads another (a source's rows where only page state may go) leaves the prop out, with a console word (`boundFromOf`, `resolveBlockExpressions` option `boundFrom`).
- **A POST or a PATCH is never sent twice by the HTTP connector.** The retry loop ignored the method, so a create that got 408, 429, 5xx, a timeout or a broken answer was sent up to four times without an idempotency key, and one form press stored two to four records (orders, payments, bookings). GET, HEAD, PUT and DELETE are retried as before. A connection whose server honours `Idempotency-Key` may opt in with `retry.retryNonIdempotent`; every attempt of one write then carries the same key.
- **An action list waits for its writes.** In a block's `action`, an event's `payload.action` or a behavior's `actions`, each `write` is awaited before the next action starts, and the list stops at the first write that fails. Before, the second write started before the first had answered and ran even when the first was refused. A list without a write runs as before.
- A `write` action and a form binding take `onError`: page actions run in order once the write has failed, after its status keys are set, and never after a success. A `write` or `auth:*` action in it is not run. Before, there was no way to act on a failed write, and an `onError` list on a form binding stopped the bridge with a TypeError.
- A source with `refreshInterval` keeps its last rows when a poll fails for a while (the network, a timeout, 408, 429, a 5xx) and reports the failure in `__errors.<id>` and `__errorCodes.<id>`; the next good answer replaces them. A 401, 403, 404 or 410, or another person signed in, clears them: rows are never kept for someone who may no longer see them. Before, one failed poll emptied the list until the next good answer. A manual refresh or a new request that fails still binds no rows.
- A write to a `rest` source with `returns` whose 2xx answer has no such member (`{ "ok": true }` to `returns: "data"`) succeeds with nothing to bind. Before, it was reported as failed although the server had saved it. A read without the member is still an error.
- `filter(list, field, 'eq', null)` keeps the rows whose field is `null`, absent or `""`, and `'neq', null` keeps the others. Before, it returned every row. `undefined` and `""` are still no constraint, as is `null` with any other operator. A page that keeps a select's "All" as `null` should keep it as `""`.
- **A source reads one record by id.** A `rest` or `entity` source with `recordId` asks `GET <endpoint>/<id>`, the id percent-encoded once (`../x` never leaves the collection), and binds the record object, not a list of one (`{{booking.name}}`). An id that resolves to nothing, `.` or `..` leaves the source idle: no request, not "not found", no error. A 404 is its not-found state (`__notFound`, and the page is not found under `notFoundWhenEmpty`); a 401 is "unauthenticated". A `write` that names no id updates or deletes the record the source holds.
- A `write` that names no `id`, to a `recordId` source, changes the record the source holds only when it has settled and is the one the source asks for now; while it loads, or after the address moved on, the write is refused. A declared `id` that resolves to nothing is refused, never sent to the held record.
- The `retry` a failed write hands `pw-write-failed` writes the record of the first attempt; it resolved the target again, so after the visitor moved to another record a retry wrote that one. A refusal with no record to name offers no retry.
- A `write` with a declared `path` that resolves to nothing is refused; it went to the source's default target.
- One check of a write's own `path`, shared by the write action and the request (`writePathProblem`): read as the request reads it, a path with no segment (`/`, `?x`, `//`), an empty segment (`a//b`, `items/`), `.`/`..` or another address is refused. `"/"` and `"?x"` passed the action's check and wrote to the source itself.
- The HTTP entity connector sends a record id as one encoded path segment and refuses an empty id, `.` and `..`; an id from data (`../admin`, `a/b`) changed the address a read, an update or a delete went to.
- `writePathProblem` refuses a control character or a backslash anywhere in a write's path before it reads its segments, and `underAddress` resolves the final address as a browser does and refuses one that leaves the base's origin or path. A declared path is forwarded on the same condition the check uses: a path that resolves to the number 0 is sent, not dropped to the default target.
- One condition for a record id (`recordIdText`), shared by a `recordId` source, a write's `id` and the request: trimmed text or a number, never blank, `.`, `..`, an unresolved expression or a control character. A write's path segment is an allowlist (RFC 3986 path characters, letters of any language, whole percent-encodings).
- A source only written to is no longer fetched because its id appears as a word in a page expression. The check searched the words of each `{{ … }}`, so a member of something else (`order.returns` for a source `returns`), an object key (`{ lose: 1 }`) or quoted text (`state.ask == 'lose'` for a source `lose`) counted as a read, and the page asked GET for a source it only writes. Now only a root reference in the parsed expression reads a source (`expressionRootReads`), or the page map keyed by it (`__errors.<id>`); a source's query that reads another source (`readsName`) uses the same condition.
- An expression reads a value's own data only, never its prototype. A `rest` source that answers one object binds as a list of one, and a field of it named like a list method (`entries`, `keys`, `values`, `map`, `filter` …) read that method of the list: `length(x.entries)` was 0. `x.constructor`, `x.toString`, `x['constructor']` and a root `{{constructor}}` reached functions of `Object`. Now a dot, a bracket, a root name and the field a helper reads of each row (`pluck`, `map`, `find`, `sumBy`, `groupCount`, `groupSum`, `search`, `filter`, `sortBy`), as well as a `rest` source's `returns` and a declared connection's paths, read own data properties only (`ownProperty`); `__proto__`, `constructor` and `prototype` never resolve, even as own data. The length of a list or a text reads as before.
- A bracket reads a text key as a dot does. `{{order[item.at]}}` with a text key gave nothing when `order` was a `rest` source that answered one object (bound as a list of one), while `order.large` read it. Now a key in brackets is a text or a whole number, read through a list of one like a dot; any other value (`true`, an object, `1.5`) reads nothing, and the key is an own data property as for a dot.
- `formatDate` writes the time of day: `HH` (00-23), `H` (0-23), `hh` (01-12), `h` (1-12), `mm` (minutes), `ss` (seconds) and `a` (the day period as the app's locale writes it, `PM`, `ÖS`). It printed `HH:mm` as written. The time is the visitor's local time, as the day is; a date without a time is midnight. A single `m` or `s` and every other letter are still written as they stand.
- A control with only `stateKey` shows what page state already holds: a block whose manifest takes `defaultValue` and no `value` (a select, a textarea) gets the key's value as its `defaultValue` when the author wrote neither. A select whose `?status=open` was in the address showed nothing chosen.
- `groupCount` and `groupSum` return an object without a prototype: a group named `__proto__`, `constructor` or `toString` is counted like any other (`__proto__` was lost).
- **Security: what the visitor brought into page state is text, never an expression.** A value seeded from the address or the session into `initialState` (`?q={{…}}`) was read as a derived seed and evaluated against the page's data; the keys a runner names in `visitorState` are now read as written. The `defaultValue` a `stateKey` seeds is put on the resolved props, never resolved itself.
- **Security: `map(list, expression)` evaluates only an expression written in the page.** Any string was evaluated, one computed at run time too (`map(rows, state.f)`, a `concat(…)` of state, a record's own text), so visitor state or data became code. A second argument that is not a string literal is not used (a console word names the way out). Outer values reach a written expression as named, read-only variables, a third argument: `map(rows, 'item.x * rate', { rate: state.rate })`; their values are never parsed. A computed field name goes through `pluck`. Added `computedMapArguments`.
- A page with no capability resolves its expressions: it was drawn by the passthrough renderer, which resolves none, and showed `Today {{today()}}`. Any `{{…}}` in its blocks now takes it to the data-bound renderer.
- **Security:** a capability action's `capability` and `action` are kept as written, never resolved, so a row or page state cannot choose which capability action runs.
- An event that only seeds state (`payload.seed`, a control writing the value it shows on mount) runs its own `setState`, not the behaviours answering it: a "back to page one" behaviour on a segmented control wiped the page the address kept on every load. And a behaviour sees the state AFTER the event's own state writes: one on `table:sort` read the order from before the press.
- A record page whose id comes from the address (`recordId: "{{state.id}}"`, `notFoundWhenEmpty`) shows its record when a block runs a `capability` action on `page:open`. The address seed, applied during render, was dropped from the commit while marked applied (the action's state writes were queued in between), so the record stayed idle and the page went not-found for a valid address. The seed is applied again after the commit, and an idle record (its id empty) is reported not found only if it is still idle a moment later; a fetch that finds nothing is reported at once.
- **Security:** a link with an expression inside it keeps the form its author wrote. `href: "/{{state.x}}"` with `x` empty gave `//` (and with `evil.com`, `//evil.com`: another site), in the built page and the live one. A run of leading slashes the data made is collapsed to one and the result must stay an in-app path; a link written without a scheme cannot get one from data. For every block, where links are resolved.
- A write's `onError` and `onSuccess` (form bindings and the `write` action) read the write's `statusKeys` as just set: `{{state.reason}}` in `onError` read the value from before the write (`B-` for a 409 the page then showed as `reason=conflict`). A string of them that reads `state` is resolved once the write ended, with the repeat row it was written in; a capability action's `onSuccess` reads its `resultKey` as set.
- After a link press, a block whose id is the same as a block of another type at the same place on the page before (a layout keeps the page slot mounted) is drawn as its own type: its error boundary and dynamic wrapper are keyed by type inside the block's wrapper, whose React key stays the block id (a block finds its children by it: a navbar's named children). It was drawn as the type before (a container's markup under a heading, or an empty container), until a reload.
- A boolean prop that reads a source with no answer yet is `false`, as a `visibleWhen` reading it draws nothing; one that locks (`disabled…`, `readOnly…`, `locked…`, `submitting…`) is `true`. It was absent, so the block's default applied: a form's `showSubmit: "{{length(rows) > 0}}"` drew its button during the first load. The boolean props are read from the block manifests.
- Added: `clock` on the renderer: the instant `today()` and `now()` read instead of the visitor's clock; `0` is no clock (both empty). `clockHelpers(at)`.
- `formatDate` takes `YYYY`, `YY`, `DD` and `D` as `yyyy`, `yy`, `dd` and `d`: `D MMM YYYY` printed `D Dec YYYY`. (A word with those letters is written in quotes, as before.)
- A `stateKey` seeds `defaultValue` for every block that takes both (an `input` too), when it is written with neither `value` nor `defaultValue`.
- A source only written to (a form's POST target) is not fetched because another declaration has a member of its name: a rest source named `returns` was read through every other rest source's own `returns` member and through a state key `order.returns`, and the page sent `GET /api/returns` on load. Member names of the data sources and of `initialState` are no reads.
- `style.order` and `style.display: "none"` act on the block's place in its parent: `order` is set on the wrapper (the flex or grid item), and a `none` (flat, or at the breakpoints a map names it) hides the wrapper, so the container reorders the block and drops its gap. A font-relative `maxWidth` (`20ch`) is measured in the block's own `fontSize` (carried to the wrapper). A number in `style` (`order: 2`, `zIndex: 3`) is kept; it was dropped.
- A link whose page holds an expression (`/{{state.d ? concat('?day=', state.d) : ''}}`) is resolved before it is written, and written for the router: the `?` inside the expression was taken for the start of its query, and the built page held `/{{state.d /? …}}`.
- A child of a block the engine does not lay out (a pack's or an app's own container) gets no default `grid-column` span: inside that block's own CSS grid every child spanned the surface's columns and the grid broke. A `layout.span` the receipt writes is kept; a top-level block keeps the surface span.
- A source asked again that answers the same data (a `refreshInterval` poll) keeps the bound object, and when nothing at all changed the page is not drawn again. A mount block compares its props by value before `update()` or mounting again: a board was redrawn about twice a second, and a block without `update()` was mounted again on every tick (losing what was typed, focus and scroll).
- On a page change in a layout the page's own blocks mount fresh (they are keyed by the page they are of); only the layout's blocks live on. A mount block with the same id and place on two pages was given `update()` while the page state started fresh: a clock that writes `now` on `mount()` left the next page waiting. A query change keeps the page and its blocks.
- A `write` in a form's `onSubmitAction` with no `values` sends the fields the form submits (written `values` win): a create posted `{}` and an update sent `PATCH {}`, a 200 that changed nothing.
- Added: `newId()`, a new random, URL-safe id (22 characters) on every call.
- Added: the actions `print` (window.print), `copy` (`text` to the clipboard) and `share` (`url` through navigator.share, else copied), each with `resultKey` (`"copied"`, `"shared"`) and `errorKey`.
- A page that reads `now()` or `today()` resolves them again at every minute (midnight included); a page that reads neither has no tick. Not while drawn with the first frame's clock.
- Added: a behaviour with `event: "when:true"` and `when` runs its actions once each time the expression turns from false to true (true when the page opens is no change).
- **Security:** a `when:true` behaviour is closed: it runs only actions that change the page (state, sources, blocks, an in-app navigate, print, copy, share), never a `write`, a `capability`, a `download` or an `auth:*` action, and its baseline is read only once the page has settled (no held data, no first-frame clock, no pending identity, the first load done) and again, firing nothing, when the page's seeds change or another page is drawn.

## 5.2.0

- `DataBoundSurfaceRenderer` takes `holdData`: no source is asked until a later render of the same mount without it. The runner sets it on the hydrating render, which knows no address.
- `urlEncode` in a `rest` source's `endpoint` encodes once: an endpoint that mixes text and expressions encodes each value itself, so `/items/{{urlEncode(state.id)}}` asks for `a%2Fb`, where it asked for `a%252Fb`. An endpoint that is one expression is not encoded by the runtime, and the helper encodes there as it does in a link.
- A source whose `query` reads another source's rows gets them when it is served over HTTP, the app's own records included: `id in {{pluck(taken, 'room')}}` was sent as an empty list, and `owner eq {{first(quote).customer}}` as no condition, which answered with every record. It waits, loading, until the source it reads has settled, asks once, and asks again when the value changes. The same for an `aggregate`'s `filter` and a `static` source's query. A value that comes to nothing asks for nothing (idle). Sources that read each other in a circle are idle, and the console names the circle.
- Two pages of an app with a layout may declare a source with the same id. Going from one to the other, a source with the same request stayed `__loading` for ever once its rows were in the data cache (the layout's own sources too), and one with another request showed the last page's rows until its own came.
- A record that is not there is reported for each page drawn in a kept layout, not for the first only.
- `map(list, '…')` reads its expression with the page's helpers: dates and numbers in the app's locale, and `t('…')`, which failed the whole expression.
- A declared connection that puts the whole filter to its API does not apply it again to the rows: a condition on a parameter no row carries (`from`) dropped them all. A filter sent in part is still applied whole. An API that ignores a parameter the connection maps now shows in the page.
- A block that is all hidden (`hidden` on its root, such as an `input` of type `hidden`) takes no room: its wrapper no longer pays a container's gap. Three hidden fields pushed the first visible one down by 48 px. Its value is still sent with the form, and the wrapper is back when the attribute goes.

## 5.1.0

- Expression helper `urlEncode(v)`: one value of an address, percent-encoded. `"/search?q={{urlEncode(state.q)}}"` keeps `salt & pepper` whole; without it the address is written as before and the value ends at the `&`. A missing value is empty.

## 5.0.1

- A `rest` source with `upload` sends a written file straight to storage: it asks `<endpoint>/<path>` for a signed address, `PUT`s the bytes there with progress, and writes the record as JSON with the answer's `value` in the file's place. Any store that signs a `PUT` works. Without `upload` the write stays `multipart/form-data`.
- Expressions take object literals, `{ n: items.length, 'a key': b }`: a message gets its values as `{{t('cart.count', { n: items.length })}}`. A `}` right before the closing `}}` needs a space between.
- A mount block's `ctx.perform(action)` runs one surface action through the page's dispatcher, without an event and as written, and resolves when it finished: a `write` to the record it wrote (with its id) once its status keys, `onSuccess` and the refetch ran, or to its failure reason, fields and detail; an inert page or a value that is no action to `refused`. It never rejects. An interaction handler can await it to report a write's outcome.
- `executeSurfaceAction` returns what a `write`, `download` or `capability` effect returned (the write's promise of its outcome); the `write` action's runner resolves to `{ ok, record | reason, fields, detail }`.

## 5.0.0

### Breaking changes

- `repeat` draws `repeatLoading` (a skeleton, `count` times, while `when` is true) and `repeatEmpty` (when the list is empty) in place of its rows. Every list's loading and empty states without a block of their own.
- Expression helpers `sortBy(list, field, direction)` and `search(list, text, ...fields)`: the data layer sorts and searches, compared as a source's query does. A table's sort and search controls write the request to state and the page binds the sorted, searched list.

- The engine names no framework and no host product. Removed: `NextImageAdapter` (`@pwfabric/runtime/adapters`; a host with its own image pipeline implements `ImageAdapter`), `useInstalledAtoms` and its types (a host's per-tenant install list), `resolveCapability` / `listCapabilities` (per-tenant capability lookup), the subpaths `@pwfabric/runtime/entity/postgres` (a server's database connector), `@pwfabric/runtime/seo`, `@pwfabric/runtime/analytics`, `@pwfabric/runtime/perf` and `@pwfabric/runtime/platform-capabilities` (the capability declarations are foundation's atoms). None was used by a page, the engine or a current host.
- `next` is no longer a development dependency.
- The registry singletons are gone: `blockRegistry`, `getBlockRegistry`, `compositionRuleEngine`, `getCompositionRuleEngine`, `defaultBlockMetaProvider`. Use `createBlockRegistry()` per app and `registryMetaProvider(registry)`; `canInsertBlock`, `canMoveBlock` and `validateBlockTree` take the engine.
- The root no longer exports the 4.x task executor and its context (`context.js`, `executor.js`).
- Block events are `<namespace>:<name>` end to end: `SurfaceEvent.type` is the namespaced name, `canonicalType` is gone, and the dotted or bare 4.x names are not translated. Such an event reaches no behavior; the renderer says so once per name on the console.
- A block module must export `Component`; the fallbacks `default`, `component` and `render` of a prebuilt module are gone (the compiler emits `Component` from a default export in source).
- The form-children rule no longer lists the legacy names `switch` and `file-upload`.

### Added

- Capability modules: `registerCapability`, `loadCapabilities` (fetch, verify the integrity, register), `capabilityHelper`, `capabilityAction`. An expression calls `<namespace>.<helper>(…)` (a page's own names win over a namespace); the `capability` action runs an action with its input resolved, writes `resultKey`, runs `onSuccess` with `result`, reports a failure in `errorKey`, and runs nothing on an inert page.
- A `mount` container's children are in the static first frame: its `html()` marks their place with `<pw-children></pw-children>`, the server writes them there (`inlineMountChildren`), and the live children replace them when the block calls `placeChildren`.
- A block module may export `mount` (and `html`, `sizing`) instead of a React component: `componentFromMount` and `isMountModule` host it in the renderer. The block gets its own element, `update` on new props (or a fresh mount without one), `unmount` after its `signal` aborts, the app's words, `emit` for 5.0 events, and `placeChildren` to say where its child blocks go.
- A block may declare `sizing` as a function of its props (`BlockSizingDeclaration`), read per instance: a progress ring keeps its content width while the bar fills the line. A throw or an unknown word counts as no declaration.
- `@pwfabric/runtime/headless`: the state store, event buses, data sources, expressions, interaction rules, form write targeting and `executeSurfaceAction`, without React.
- `executeSurfaceAction(effects, action, values?)`: the action dispatch of the renderer with its effects injected.
- A `navigate` action with `target: "_top"` is not offered to the host's in-place swap (`onNavigateAction`): the address is loaded as a document. `ActionEffects.navigate` receives the action's `target` as its second argument. Without a target nothing changes.
- **A `write` action names its verb and an address.** `method` (`POST`, `PUT`, `PATCH`, `DELETE`) replaces the verb the operation implies, and `path` goes under the source's endpoint (`<endpoint>[/<id>]/<path>`), so `POST <endpoint>/<id>/answer` is `{ op: "update", id, method: "POST", path: "answer" }`. The request never leaves the source's address: a `..` segment or a host in `path` is refused. Over HTTP only; an `entity` source writes through its store.
- **A rest `write` (and a bound form) that carries a `File` sends `multipart/form-data`.** Files go under their field's name (a list or a `FileList` repeats it), other values as text. `statusKeys.progress` (a write action's, or a form binding's) follows the upload from 0 to 100 (over `XMLHttpRequest`, as `fetch` reports no upload progress) and returns to 0 when the write fails. A source that names an `entityType` or sets `serverQuery` is a record store and still refuses a file, naming the field.
- **A `write` action makes its source a write-only candidate.** A source only a `write` action names (no form binding) is no longer fetched at load or after a write. A name that is only a member of something else (`{{app.open}}`) is not a read of a source called `open`; `{{__errors.open}}` and its like still are.
- A block event's `payload.action` may be a list of actions, run in order like a block's `action` prop. An object that is no action is said in the console instead of being dropped without a word.

### Fixed

- **One `popstate` listener for every URL-syncing selection store**, held only while a store has a subscriber. Each page drawn made a store that added a `popstate` listener and never removed it.
- The first frame and the loading state no longer show a branch that depends on a source that has not answered. A block whose `visibleWhen`/`if` or `repeat` reads a source still loading is drawn as its wrapper only, marked `data-pwf-pending`, so "No such project" or an empty-state text is no longer baked into `index.html` or flashed while the data loads. A text prop that reads such a source resolves to nothing instead of what an empty source would give (`{{length(items)}} items` is no longer "0 items"); the block keeps its other props. A source that answered with zero rows has answered: the empty state shows. A block that reads a `__` name (`__loading`, `__anyLoading`, `__idle`, `__errors`, …) guards itself and resolves as before.
- A block's `minHeight` is carried to its wrapper as well (the block keeps its own). The wrapper is the flex or grid item, so `minHeight: 0` on a scroller now lets the item shrink to its track instead of growing with its content and cutting off the end of the page.
- A block whose style scrolls (`overflow`, `overflowX` or `overflowY` of `auto` or `scroll`) gets `position: relative` on its root, so it is the containing block of its positioned children (`position` itself still goes to the wrapper).
- **A rest source whose address has no host sends the page's own cookies** (`credentials: "same-origin"`, was `"omit"`), so an HttpOnly session cookie of the page's own server reaches it. Every other origin still gets none; a protocol-relative address (`//host/x`) names a host and is no longer taken for the platform's origin.
- A rest refusal `{ "error": "text" }` keeps its text (it was reduced to the status line); `{ "error": { "code", "message" } }` is read as before.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

### Changed (behaviour)

- **Values a query supplies in place of connection config are encoded by the engine, one segment each.** A query that names a connection-config key (`{ storePath: '/sites/Sayfa 1' }`) used to have its value put into the request as it was; it is now checked and `encodeURIComponent`-encoded per segment (`Sayfa 1` becomes `Sayfa%201`, `A1:C5` becomes `A1%3AC5`), and `.`, `..`, `/` inside a segment, `\`, `?`, `#`, control characters and a `%` sequence that decodes to one of these are refused (nothing is sent). **Pass raw values, do not pre-encode:** a value a pack encoded itself (`Sayfa%201`) is now encoded again (`Sayfa%25201`). The value is encoded once, when it is read from the query, so every template the key is bound into receives the encoded text. Values the author sets in the connection config are trusted and unchanged. The path segments for the entity type, the record id and file names were already encoded in 4.3.0.
- **Query-string parameters are unchanged:** arguments a read sends in the query string (filter, order, limit, `params`) go through `URLSearchParams`, which has always encoded them (`:` goes out as `%3A`); they are not encoded a second time.

### Security

- A pagination `next` link is followed only when it is on the declared host AND under its base path (as every other request of the connector already was); a link that leaves either is not fetched and the result reports `hasMore`.

No changes in this package; released with the rest of the engine.

## 4.3.1

Never published; these changes ship in 4.4.0.

### Security

- A declared connector validates a value a data source's query supplies in place of connection config (for example a `sitePath` that reads a list on another site) before it is put into any request path. The value is split on `/` and each segment is checked: an empty middle segment, `.`, `..`, a backslash, `?`, `#`, a control character, or a `%` sequence that decodes to one of these is refused, with no request sent (`SOURCE_FAILED: unsafe path override (<key>)`). An override of a default that starts with `/` must start with `/` too. Each segment is then encoded like any other path segment. Values set by the author in the connection config are trusted and unchanged.
- Every request a declared connector makes with the visitor's token (read, item, expand, update, delete, upload, resolve pre-flight, batch) goes through one check: the final address parses, stays on the declared origin and under the declared base path, and carries no userinfo. A `path` or `resolve.path` template may not start with a placeholder.
- A data source whose `authProviderRef` is an address (an http(s) address, or a path such as `/api` or `//host/base`) sends the token only to an address under it, both read against the page; one that cannot be resolved gets no token. A host can name the base each ref belongs to (`DataServiceConfig.refBase`); the runner does, and a ref it does not know gets no token.
- Theme tokens are checked where they reach a `<style>`: a value holding `;`, `{`, `}`, `<`, `>`, `@`, a backslash, `/*`, `url(` or `expression(`, or a stray quote, is dropped (colours, lengths, shadows and font names are unchanged).
- A literal `navigate` target that is protocol-relative (`//host`, `/\host`) is refused, as for a data-driven link, and a link template with leading whitespace before `{{` is read as an expression.

## 4.3.0

### Security

- A declared connector refuses an unsafe bound path segment and sends nothing. An entity type, a record id or a file name of `.`, `..` or empty, or holding `/`, `\` or a control character, was only passed through `encodeURIComponent` (which leaves `.` alone) or not encoded at all, so `..` climbed out of the upload, read, update or expand path with the visitor's token. The upload answers `UPLOAD_FAILED: unsafe name`; the other paths fail with an error. A value such as `%2e%2e` is encoded as one literal segment.

### Added

- This package's `MAJOR.MINOR` is the runtime contract a pack binds to (`pwpack.json` `"runtime"`, `RUNTIME_CONTRACT` in `@pwfabric/contracts`, now `4.3`). A pack declaring `"4"` or `"4.2"` stays compatible. See the README.

## 4.2.0

### Added

- A declared upload path (`write.upload.path` and `paths`) accepts `{entityType}`, the entity type URL-encoded as one segment like `{name}`, so files can go to a folder per entity type without a connector naming entity types. Backward compatible: a path without it is unchanged. An empty configuration value cannot stand for a path segment, so a path such as `/{uploadFolder}/{entityType}` needs a non-empty `uploadFolder`.
- The runtime tells the page when it changes the address: one `pw-locationchange` event on `window` (`detail.href` is the new `location.href`) for a link it follows, a route change or `popstate`, from the runner's routers and address adapters and from `documentAddress()`. Blocks can follow the address without patching `history`. Nothing is sent on a server; the global `history` methods are not replaced.

## 4.1.1

No changes in this package; released with the rest of the engine.

## 4.1.0


### Security

- A data source (`DataService`), a declared connector and an `HttpEntityConnector` refuse to send a bearer token to a non-loopback `http:` address: the request is not made and the result is an error naming the address. Loopback stays allowed for local development.
- A value bound into a URL inside a JSON body (a `search` body, for example a `$batch` sub-request `url`) is checked by position. In a path it must be one safe segment (`isSafeBoundSegment`) and is then `encodeURIComponent`-encoded; after `?` or `#` it is encoded as a query value; a refused value sends nothing and the search fails with a message naming the key. This closes a path injection: `a\/b` lost its backslash and became `a/b` after JSON parsing, so a crafted page value could reach another path with the visitor's token. A body address that is only a bound value (`{x}`) is refused at runtime. Enrichment (`enrich`, single and `$batch`) leaves a row whose bound value is not one safe segment blank and sends nothing for it.

## 4.0.0

### Breaking changes

- Removed the entry point `@pwfabric/runtime/graph` with `createGraphResolver`, `RuntimeGraphResolver`, `GraphResolver`, `GraphResolverConfig` and the `Graph*` types (a resolver for one vendor's API). Migration: read that API through a connector atom that declares its engine (`host`, `path`, `read`, `query`, `media`: see @pwfabric/contracts); no code of yours is needed.
- Removed `MsalAuthProvider`, `MsalConfig` and the provider type `'msal'` from `@pwfabric/runtime/auth`. It was a stub that answered a mock session. `createAuthProvider({ type: 'msal' })` now throws "Unknown auth provider type". Migration: `OAuth2PkceAuthProvider` (`type: 'oauth2'`) against the issuer's endpoints, or the runner's auth bridge.
- Removed the value transform `hosted-file-url` (it read the members `serverUrl` and `serverRelativeUrl`). Migration: `{ "field": "Icon", "use": "json-url", "parts": ["serverUrl", "serverRelativeUrl"] }`, where `parts` names the origin member and the path member of the JSON value. `VALUE_TRANSFORMS` functions take a second argument, the transform's declaration.

### Changes

- Added: a declared engine reads ONE object (`read.item`): an endpoint such as `/me` that answers an object is one record, flattened as a row is; nothing at the path is no record, a list there is an error that names the fix.
- Added: a declared engine fetches a file for the page (`download(path)`, `FileDownloader`, `isFileDownloader`): `GET` on the declared host with the connection's own bearer token, as a blob named by `Content-Disposition` (RFC 6266/5987, made safe), else by the path; a path that leaves the host or its path, or an absolute address, is refused before any request. The renderer's `download` action (`DownloadAction`: `connection`, `path`, `filename`, `loadingKey`, `errorKey`) calls it and saves the blob (`saveBlob`); a failure goes to `errorKey` and the console.
- Added: two connections can serve one entity type. A source names its connection; the first connection to bind a type holds the plain id and each later one `<connection>::<type>` (`namespacedEntityId`, `entityKeyFor`, `ENTITY_KEY_SEPARATOR`), which the renderer's facade path and the form writer ask for. Before, the second failed with "Entity type '…' is already registered".
- Added: `ConnectorConnectionBinding.resource` (the resource indicator a connection's tokens are for, handed to the token resolver) and `DataServiceConfig.refForUrl`: a `rest` source that names no `authProviderRef` takes the ref of the declared base its address is under (the host decides which bases).
- Added: declared engines update (`write.update`), put the mapped part of a query to the API (`query`, the whole query: filter, `in`, sort, limit, select, search, next pages) and follow its next-page link on the declared host only; what is not mapped is applied in the browser as before (with a development warning), and pagination is sent only after a complete filter, search and sort. A record is read by its address (`recordKey`); lookups read only the records asked (`fieldMap`, `expand` up to 25 ids).
- Added: `EntityQuery.expand`: a lookup id (one, a list, or objects carrying the id under the entry's `idKey`, default `id`) resolved to fields of the target record, each target read once per query (`expandRows`). A person column resolves the same way against the collection that keeps the people.
- Added: declared engines fetch pictures with the connection's token and bind a `blob:` (or `data:`) URL; the token goes only to the declared host. `media.downloadUrl` reads a signed, CORS-enabled address first, with an optional smaller rendition (`thumbnail`), and falls back to the file; `media.derived` pictures, `rebase`, `extensions`, `jsonFields` and `lazy` fields (`loadLazyMedia`, `registerLazyMedia`) are declared; a derived address stays under the connection's origin and the template's fixed prefix, and a row value that is `.`, `..` or holds a slash asks for nothing.
- Added: declared engines store files per entity type and picture columns (`write.upload`: `paths`, `query`, `response`, `pictureValue`); a change that names the list keeps only the entries the record really holds. A write to an `entity` source that names a connection goes to that connection's engine.
- Added: declared engines search (`engine.search`): the text, or a JSON object of arguments limited to an allow-list, is bound into a POST body; an empty text sends nothing.
- Added: `EntityQuery.search`, free text: every word in some text field, through `foldForSearch` (`searchWordsOf`, `matchesSearch`). Own-records sources and the platform connector send it as `search`.
- Added: `aggregate.groupBy` (`aggregateEntities`, `HttpEntityConnector.aggregate`, own-records aggregate sources answer `groups`), and `HttpEntityConnector.exchange` (one request at an absolute URL through the connector's transport; a 204 answers an update as success).
- Added: `HttpEntityConnector` honours `Retry-After` on 429 and 503 (at most 30 s, three tries, else 1-2-4 s) and pauses concurrent reads to the same host together.
- Added: a source may read another source's rows (`{{slice(pluck(other, 'id'), 0, 25)}}`; it waits until the parent has settled), and the expression helper `unique`.
- Added: a failed write dispatches `pw-write-failed` on the page, with a retry, so no host fails silently.
- Changed: one stable data-service configuration per mount, so a page change no longer asks every source again; the page warms up on intent; the receipt and the words load in parallel; the renderer marks the document while it navigates.
- Fixed: a `wrap: true` row lets its cells wrap.

## 3.15.0

- Licence: from this version the Additional Use Grant covers production use only by an individual acting for themselves, for non-commercial purposes; every other production use needs a commercial licence. The grant defines its terms; see `LICENSE` and the repository's `LICENCE.md`. Versions up to 3.14.3 keep the grant they were published with. The `LICENSE` carries the full official Business Source License 1.1 text, and names the registered company as the Licensor.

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

- Added: date helpers `daysBetween`, `addDays`, `weekday`, `startOfWeek`, `isoWeek`, `formatDate`, and list helpers `map`, `filter`, `groupSum`, `entries`.
- Added: own-records sources send `filter`, `sort` and `pagination` to the server and bind `{{__total.<id>}}` / `{{__hasMore.<id>}}`.
- Added: the app's own icons reach every block as `context.icons`.
- Added: `widthScope` takes a bare word as the scope at every width.
- Fixed: an own-records aggregate's filter is resolved against state at fetch time.

## 3.11.0

- Added: `sumBy(list, field?, whereField?, whereValue?)` sums only the elements whose `whereField` matches `whereValue` (compared as `find` does); an empty, null or undefined `whereValue` gives 0. A basket counts one variant's units with it.
- Fixed: a `write` action's `onSuccess` reads `result`, the written record with its id: a string that reads `result` is resolved once the write has succeeded. Every other string is still read at the click, and a value the click read (from a record, from state, from what a visitor typed) is never read as an expression again, even when it has `{{result…}}` in it.
- Fixed: a form binding's `onSuccess` actions are resolved after the write, against the page scope plus `result`, like `successRedirect`; a `setState` value no longer puts the braces into state.
- Fixed: `contains` and `startsWith` compare through `foldForSearch`, so `ı`/`I`/`i`/`İ` and accented letters match each other ("isik" finds "Işık").

## 3.10.0

- Added: `sessionState`. The renderer takes a `session` prop (`SurfaceSessionState`: `read`, `write`) and writes each declared key to it when it changes — at once, on the action, so an action list that empties a basket and then leaves the page keeps the empty basket.
- Added: `addToState` and `removeFromState`; a `write` action's `onSuccess`; a form binding's `onSuccess`, run after a successful write and before `successRedirect`.
- Added: the expression helper `pluck(list, field)`. With `join` and `sumBy` a basket writes as one record.
- Changed (upgrade note): `FormEntityBridgeConfig.onSuccess` is the binding's list of page actions. The callback of that name, which no host set, is gone.
- Removed: the platform capabilities declare no settings. `platform/persistence` had five (`defaultCacheTtl`, `maxRetries`, `timeout`, `persistenceEnabled`, `storageKey`), `platform/navigation` two (`basePath`, `trailingSlash`), `platform/interaction` four (`executionMode`, `maxConcurrent`, `errorPolicy`, `debugMode`), `platform/entities` two (`enableLifecycleHooks`, `enableEventBridge`). Only their `execute` read them, and no host calls it; the work they named is the renderer's, the runner's and the server's. Each `execute` now only acknowledges (persistence still makes a data service). A receipt that writes one stays valid and nothing changes for it.
- Fixed: an empty block wrapper takes no room; a block whose style asks to grow (`flex`, `flexGrow`) or to stretch (`alignSelf: stretch`) fills its wrapper (`data-pw-fill`).

## 3.9.0

- Changed (upgrade note): a surface whose appearance states no `mode.policy` and carries no dark palette (its own `darkTheme` or the project’s `projectDarkTheme`) gets no dark rule: it is light only. A stated `system` or `dark` still derives the dark variant. An app that relied on the implicit dark variant states `"mode": { "policy": "system" }`.

## 3.8.0

- Added: a declared engine’s `read.items` may be `$`, the answer itself, for an API that answers with a bare list; a leading `$.` is the same as none (`$.data` reads `data`).
- Fixed: an answer with no list where `read.items` points is an error of the source, not an empty page: a scalar or an object there names what it found (and suggests `$` when the answer itself is a list). Nothing there — absent or `null` — is still no rows.
- Fixed: the reference HTTP connector refuses an answer of the wrong shape (a list where one record is expected, a scalar anywhere) once, naming it, instead of retrying it as a failure; a list answer is accepted only by a list read that maps its rows. A mapper that throws is reported as the source’s error.

## 3.7.0

- Added: a wrapper pinned by its style (`position: sticky | fixed`) carries `data-pw-position` from the first frame, for CSS and scripts.
- Fixed: a theme’s own dark no longer inherits the block colours its light sets (a dark heading on the dark ground): each one the dark does not restate is reset in dark. Custom `styleVariables` are left as written.

## 3.6.1

- No changes; released with the other packages at 3.6.1.

## 3.6.0

- No changes; released with the other packages at 3.6.0.

## 3.5.1

- No changes; released with the other packages at 3.5.1.

## 3.5.0

- Changed (upgrade note): `position`, `top`, `right`, `bottom`, `left`, `inset`, `zIndex` and `alignSelf` in a block's `style` apply to the block's wrapper, not to its root. A sticky block in a row whose items stretch needs `alignSelf: "start"` to stick; see the site's "Upgrading to 3.5".
- Added: `{{t('<id>', vars?)}}`, plurals in messages, `context.locales` and `context.alternates`, `context.colorScheme` and `context.setColorScheme`, and the `pageKey` render option (a layout's blocks stay mounted from page to page).

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- Fixed: a block given to the renderer as `components` gets its manifest's props exactly as a loaded block does. The renderer reads them from the type's descriptor (`DynamicArtifactProvider`'s `dynamicBlocks`): defaults filled, values coerced, `bindable: false` kept as written, and the dev warnings. A given component is drawn as given, and the module its descriptor names is not loaded. `BlockRenderer` reads the descriptors too. An app that wrapped its blocks in `applyBlockProps` drops the wrapper and passes the descriptors.
- Fixed: `blockPropsForRender` is exported from the package root, as the render module's types say.

## 3.2.0

- No changes; released with the other packages at 3.2.0.

## 3.1.0

- Added: `ConnectorEngineDescriptor.export`: the loader takes the engine factory from that named export, and fetches, verifies and evaluates a module once for every engine that names it.

## 3.0.1

- Changed: no engine words. `ui.loading` has no fallback, `createSkipLink` takes a required `label`, the retry control is named by the app's `ui.retry`, and `BlockErrorBoundary` draws no "Unknown error" title. `useAppMessage` and `messageOf` take an optional fallback (#61).
- Added: `SurfaceAuthState.pending`. While it is set, a `requiresSession` source is neither requested nor settled; it settles once the host knows who is signed in (#61).
- Fixed: a record page keeps its loading frame for the record and every source it fetches until the record arrives or the host replaces the page, so an unknown id goes to not-found without a layout shift (#61).

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- `{{__errors.<id>}}` is a code (`unauthenticated | forbidden | not_found | conflict | server | network | unconnected | error`), not a sentence. Forms and the `write` action write `statusKeys.reason` and `statusKeys.fields` instead of `statusKeys.message`; `statusKeys.detail` is for the developer (#49, #56).
- The forms validator and processor exports are removed (`createFormValidator`, `createFormProcessor`, `DEFAULT_VALIDATION_MESSAGES`, `validateWithZod` …) (#49).
- A failed source's `{{<id>}}` is always empty, also after a refresh or a poll; `EntityStore.query` rejects instead of answering an empty list. An `id eq` (or `notFoundWhenEmpty` `eq`) value that resolves to nothing makes the source idle (#51). An idle source is idle from the first render (#58).
- A block's props come from its manifest: the renderer applies the declared defaults and coercions (`applyBlockProps`); zod schemas moved to `@pwfabric/runtime/schemas` (#53).
- `style.maxWidth` no longer centres; write `margin: '0 auto'` (#51).
- The root no longer exports the Postgres connector (`/entity/postgres`), SEO (`/seo`), analytics (`/analytics`), Graph (`/graph`), perf (`/perf`) or the platform capability declarations (`/platform-capabilities`, also gone from `/capability`) (#55).
- `href: ""` is no longer a link to the entry page; write `/` (#56).
- `date(v)` writes `18 Nov 2026`; `time(v)` writes `14:30` with no seconds; a value that is not a date writes `''` (#56).
- Query values that read `{{me.*}}` are resolved; signed out, such a source is idle. Behaviors on a `repeat` row resolve `item` and `index`. A click dispatches the manifest's default `action` when the receipt sets none. `BlockContext.appHref` is required (#56).
- A source with `requiresSession` is not asked while nobody is signed in: no rows, `__errors.<id>` `unauthenticated`, `__errorCodes.<id>` `401` (#58).
- Every block sits in its own `Suspense` boundary inside its error boundary (#52).

### Other changes

- Added: `useAppMessage(id, fallback, vars)`, `AppMessagesContext`, `useAppMessages`, `formatMessage`, `messageOf`; the data gate reads `ui.loading` (#49).
- Added: `__auth` (`signedIn`, `user`, `methods`, `registration`, `error`) and `me` in the page scope; the `auth:signIn` / `auth:register` / `auth:signOut` actions, handed to the host's `identity.onAction` (#50).
- Added: `context.locale` (#52) and `context.appHref(path)` (#56) on every block; the helper `find(list, field, value)`; `date`/`time`/`datetime` take a style (`'short' | 'medium' | 'long' | 'full'`) (#56).
- Added: `BlockModuleLoader.register` and server rendering with hydration (#52).
- Changed: forms send the record's declared fields only, each as its type; a chosen file is refused before sending with the field named (#51, #56). A 409 is `reason: 'conflict'` with `fields` naming the unique key (#56).
- Changed: `initialState` expressions are evaluated once, when the first data pass settles; demo fallback rows are filtered only on fields they have (#51).
- Fixed: when the focused block is hidden by `visibleWhen`, focus moves to the region that appeared (#51).
- Fixed: the dev-only notice of `BlockErrorBoundary` names the declared props that did not fit when a block throws (#54).
- Fixed: the block loader's `fetch` matches the shell's preload, so each block module is requested once (#57).
- Fixed: a changed `initialState` reaches a mounted page, and not-found is reported only once the host address is known, so a hydrated record page loads the record from the address (#60).

## 2.2.0

- Changed (behaviour, apps and packs must act on it): **failure is a state, not sample data.** A source that fails for a real reason — a refused read (401/403), a not-found, a server error, a network failure, a connected engine that fails — binds **no rows**, whatever its `fallback` says. `fallback` is bound only when nothing is connected to serve the source (a connector the host did not register, no entity facade or records base), with the source's `query` applied, so an `?id=` detail never shows another record. This reverses 2.1.0's "a `rest` source that cannot be served binds its `fallback`". A page that showed sample data behind a refused read must branch on `__errorCodes.<id>`; a detail page that bound a fallback record must show its own not-found or error state.
- Added (minor): `{{__errorCodes.<id>}}` — why a source failed: the HTTP status as a number (`401`, `403`, `404`, `500` …), `"network"`, `"error"`, or `"unconnected"` (demo mode, the fallback is bound); `null` while the source is healthy.
- Changed: `{{__errors.<id>}}` is a sentence a visitor can read; the internal detail ("No entity facade available", "HTTP 500: Internal Server Error") goes to the console only. A form's and a `write` action's `statusKeys.message` is a visitor's sentence too ("Check the highlighted fields: email.", "You are not allowed to save this."); new `statusKeys.detail` carries the server's own words (`403 FORBIDDEN: You may not create Order records.`).
- Added: connector failures carry `code` (`ConnectorFailureCode`: the HTTP status, or `"network"`) on `ConnectorResult` and on the query and aggregate results.
- Added (minor): the `write` action — writes one record of a source (`op: "create" | "update" | "delete"`, `id`, `values`, resolved like the rest of the action) through the path a form uses: the entity facade for an `entity` source, otherwise `POST <endpoint>`, `PATCH <endpoint>/<id>`, `DELETE <endpoint>/<id>`. The server enforces the access rules; a successful write runs `refreshAll`; an update or delete without an `id` fails without sending anything. A `write` action's `sourceId` is not a read of the source.
- Fixed: a behavior's actions are resolved against the page scope when the event fires — a `navigate` url and a `setState` value read `{{state.x}}`, and a `navigate` url whose page is an expression is checked like a link from data. Actions carried in an event payload (a control's `stateKey`) are never evaluated.
- Added (minor): `formBindings[].successRedirect` is resolved after the write, against the page scope plus `result` (the written record): `/confirmation?id={{result.id}}`.
- Fixed: a write-only source is read only by an expression that names it (`{{orders}}`, `{{__errors.orders}}`) or by its exact id as a value. A nav link `/orders` made a checkout page list `Order` and log a 401.
- Added (minor): a surface `title` may carry expressions (`{{dish.0.name}}`); the resolved title is reported through the new `onTitle` render option (`undefined` while it resolves to nothing). A receipt `description` may carry expressions the same way, reported through `onDescription`; a template is never shown.
- Added (minor): the `locale` render option (BCP 47): `date()`, `time()`, `datetime()`, `currency()`, the new `number(n, decimals?)` and `n.toLocaleString()` write in it. Absent, the visitor's locale.
- Added (minor): `notFoundWhenEmpty` on a data source — when it settles with no record (a 404, no row, or not fetched because the path value it needs is empty) the page tells its host's address it is not found, and the host draws the app's not-found page at the same address. A refused read or a server error is not "not found"; it is the source's error state.
- Added (minor): the `address` render option (`SurfaceAddress`; `documentAddress()` and `SurfaceAddressContext` are exported) — the page's address as the host owns it: where a split shell's selection and `urlState` live, and where a page reports a missing record. Absent: the document's own query.
- Changed (behaviour, split-view blocks): a split shell's selection is read and written through the page's address — under the hash router the route's own query (`#/reference?endpoint=x`, pushed, so Back undoes it), no longer `location.search` beside the route — and it is page state, `{{state.<selectionKey>}}`. `useShellSelection(key, { fallback, ids })`: with `ids`, an address naming an unknown id is no selection (`undefined`, state `null`) instead of the fallback; the fallback applies only when the address names nothing.
- Added (minor): `urlState` in the persistence config — those keys are seeded from the address query and written back (`replaceState`) when they change; `''`/`null` removes the key, lists and objects are not written.
- Changed (behaviour, blocks): the block wrapper carries `data-block-id` and `data-block-wrapper` only, never `id` (every id was in the page twice). A block renders `id={block.id}` on its own root, as first-party blocks already do.
- Added (minor): block sizing `fill` (`BlockSizing`) — for a block with no content width (a progress bar, a rule): its wrapper fills the line in a column or centred parent instead of collapsing to zero. Fixed: an installed block's `sizing` reaches its wrapper once its module loads.
- Fixed: a link to the app's own media (`pwpack/media/<file>`) stays a relative file link, under both router modes and when its value comes from data (`{{item.receiptUrl}}` rendered a bare `<span>`). New exports: `isMediaLink`, `mediaLinkOf`, `MEDIA_PATH_PREFIX`.
- Fixed: the first render already has the window's breakpoint (`useViewport` started at `lg` and corrected itself in an effect, so a phone painted the desktop layout first — a layout shift of up to 0.5).
- Fixed: a `static` source is bound in the first frame, not one tick after the first paint.

## 2.1.0

- Fixed: a link whose href is a whole expression (`{{item.url}}`) is rewritten for the router once its value is known (`linkHref` render option), instead of being taken for a page key. A resolved value is used only when it is a root-relative path, a `#` fragment or an http, https, mailto or tel URL; anything else — `javascript:`, `data:`, a value that is not a string — leaves the link without an href.
- Fixed: a behavior aimed at a block inside a `repeat` fires for every copy (`<id>--N`); a copy's own id still matches only that copy.
- Fixed: grid placement (`gridColumn`, `gridRow`, `gridArea`, also as breakpoint maps) goes on the grid item, the block's wrapper, not on its inner element.
- Fixed: a `rest` source that cannot be served (401, 403, 5xx, network) binds its `fallback`, with the error flag set, as data-protocol says.
- Fixed: `length(v)` is the length of a list or a string and 0 for anything else (`length(undefined)` was 9, `length(null)` 4).
- Fixed: a prop the block manifest declares `bindable: false` is left exactly as written — its `{{…}}` is not resolved (block-manifest). **First-party packs before foundation 9.0.0 marked props apps bind (`text.content`, `heading.text`, `link.href`…) `bindable: false`; move to the corrected packs together with this release.**
- Fixed: `createApiOutput` accepts `data` without `json` again, as in 1.x (zod 4 made the `z.unknown()` member required; it is now `.optional()`).

## 2.0.0

- Changed (breaking): `zod` is a peer dependency at `^4.6.6` (was `^3.23.0`). zod 3 has no fix for GHSA “Zod can exhaust memory while validating oversized constrained collections”. A project on zod 3 stays on 1.x.
- Form and surface validation report zod 4's messages (`Invalid input: expected number, received string`); a field path is joined from its keys as strings.

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- A static source's `query` (sort, filter) is applied, and re-applied when the page state it reads changes.

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- Fixed: a dynamic block that fails to load says so on the console (`[pwfabric] block "<type>" failed to load: <reason>`), not only in its on-page placeholder.
- Docs: an `entity` data source binds its records as a list under its id, `{{<id>}}` (comments said `{{data.<id>.items}}` / `.total`).

## 1.0.0-rc.1

- Removed: `DataCapability`, `DefaultDataCapability`, `createDataCapability` (use `DataServiceInterface`, `DataService`, `createDataService`); `EntityCapability`, `DefaultEntityCapability`, `createEntityCapability` (use `EntityFacade`, `DefaultEntityFacade`, `createEntityFacade`); `EntityBehavior`, `BehaviorEngine`, `DefaultBehaviorEngine`, `createBehaviorEngine` and the facade's `behaviors` accessor and option (use `EntityLifecycleHook`, `EntityLifecycleEngine`, `DefaultEntityLifecycleEngine`, `createEntityLifecycleEngine`, `entityLifecycle`) (deprecated).
- Themes no longer emit `--pw-color-surface`; use `--pw-color-card`.
- `zod` is a peer dependency (`^3.23.0`); `react` is a required peer (the main entry imports it); the unused `react-dom` and `next` peers are gone.
- Removed from the public API: `populateTestBlocks` and `TEST_BLOCK_DEFINITIONS` (`@pwfabric/runtime/blocks`); test fixtures and test setup files are no longer in the package.
- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.

## 1.0.0-rc.0

First release under the @pwfabric scope.
