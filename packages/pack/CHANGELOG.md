# @pwfabric/pack

## 5.6.0

- Fixed: `FIELD_UNKNOWN` no longer takes a state key for a row field. A `…Key` prop whose manifest description says it names a state key or a storage key (`askKey`) is not checked. `checkRowFields` and `checkReceiptRowFields` take the block catalogue (`blockPropsCatalog`) as an optional last argument; without it they judge by the name alone, as before.

## 5.5.0

- The icon sanitiser (`sanitizeIconSvg`) lives in `@pwfabric/contracts/icon-svg`; this package still exports it, unchanged.

## 5.4.0

No changes in this package; released with the rest of the engine.

## 5.3.3

No changes in this package; released with the rest of the engine.

## 5.3.2

- **Security: a pack cannot stop the process that opens or validates it with its archive, its paths or its source text.** Member names, comments, import statements, public markup and access rules are read in linear time.
- A pack path is at most 1024 bytes and 64 segments (`UNSAFE_PATH`), and a PAX or GNU long name at most 4096 bytes.
- **Security: a prop's `pattern` is matched under a deadline.** A pattern that takes exponential time on the declared default is an error (`BLOCK_PROP_DECLARATION`), and on placed values a warning (`BLOCK_PROP_SHAPE`), said once: slow patterns share 2 seconds of a run, and all patterns 10. Every other pattern works as before.
- **Security: script in a public HTML, XHTML or XML file is found by reading its tags** (`APP_PUBLIC_SCRIPT`): `<svg/onload=…>`, `<img src="x"onerror=…>`, a `javascript:` URL written with character references, a `srcdoc` attribute and a prefixed `script` element passed before. A UTF-16 file, a control character, an entity or attribute declaration and an `<?xml-stylesheet` instruction are refused.
- **Security: an SVG whose XML declaration names a multi-byte encoding, or that holds a control character, is refused** (`MEDIA_SVG_UNSAFE`, `APP_PUBLIC_SCRIPT`): a browser could read other markup in it than the screen did.
- **Security: icons, style sheets and lists of a pack are read in linear time and within limits.** An icon drawing is at most 32 KB from a pack too (`sanitizeIconSvg`), `pwpack.json` 256 KB, a media declaration 1000 slots, `media/provenance.json` 10000 entries, and a block 1000 origins per directive.
- `validatePack` reports the first 20 problems a schema finds in a file, and the first 1000 findings of one code about one file, with a count of the rest.
- `CONTAINER_QUERY_ON_SELF` reads brackets inside brackets (`.a:not(.x :is(.y .z))`), and leaves a selector over 256 characters alone.
- `BLOCK_IMPORTS_ZOD` finds an import of zod that follows an `export type` with no semicolon between them.

## 5.3.1

- An app icon's `transform` is judged in linear time. The same values are kept as before.
- `INSECURE_TOKEN_URL` checks `issuer.endSession` when it is not `true` or `false`: the address receives an ID token.

## 5.3.0

- Added: `BLOCK_PROP_BINDING_SOURCE`, an error: a placed block binds a prop that declares `bindableFrom` to a root the declaration does not name.
- `placedBlockWords` reads `includes`: a word under a list prop is asked for only while the list holds one of the values; a bound list, or a bound item of it, counts.
- Added: `BLOCK_STYLE_EXPRESSION` (6110), an error: a `{{…}}` in a block's `style`, at any depth. Style values are written as they stand and were never resolved; the look a page meant did not show, and nothing said so.
- Added: `BLOCK_KEY_UNKNOWN` (6111), a warning: a block node carries a member it does not have (`events` on a button), which nothing reads; with the member it most likely meant.
- Added: `BLOCK_STYLE_USE_LAYOUT` (6112), a warning: `order`, or `display: "none"`, in a block's `style` acts on the block inside its wrapper, so the container does not reorder it and a hidden block keeps its gap; `layout.order` and `layout.hideOn` act on the wrapper.
- `UNKNOWN_TOP_LEVEL` (1012) keeps quiet on the authoring entries a folder holds beside its content: root `*.md`, `*.mjs` and `*.cjs` files, `package.json`, `tsconfig.json`, and the folders `scripts/`, `server/`, `test/`, `tests/` and `node_modules/`. An allowlist: any other entry outside the pack content is still noted. None of them is pack content, so none ends up in the `.pwpack` or the build.
- Added: `MAP_EXPRESSION_COMPUTED` (6113), an error: a placed block calls `map` with a second argument that is not written in the page; the runtime does not use it. `computedMapCalls` reads the condition.
- `BLOCK_KEY_UNKNOWN` takes its members from the contracts block node schema, not a hand list: it reported `repeatEmpty` and `repeatLoading`, which the runtime reads, as unread. `loadingWhen` and `errorWhen` on a block node, carried but not read (receipt §2), are a note (`BLOCK_KEY_NOT_READ`, PWF6114) that points to the block's props.
- `THEME_BLOCK_TOKEN_NO_DARK` warns only of a light-only block colour the build cannot derive (an `rgb()`, a colour name …): a `#hex` one is now moved onto the dark ground (`#218379` → `#98e5dd`), and the message said dark drew the same value.
- `BLOCK_STYLE_USE_LAYOUT` (PWF6112) is no longer reported: `style.order` and `style.display: "none"` work on the wrapper now.
- `BLOCK_PROP_SHAPE` checks a value that holds a binding in its written parts: only what sits at, under or holds a `{{…}}` is not judged. The whole value was skipped, so a wrong member beside one binding (`{ size: "big", title: "{{state.t}}" }`) went unseen.
- A page in a subfolder (`app/surfaces/work/rope-warehouse.receipt.json`) is checked like any page: the words its blocks need (`ui.compare.handle`), its block props and the theme tokens it reaches were skipped, so `pwf validate` said nothing.

## 5.2.0

- `RUNTIME_UNSUPPORTED` says what the folder declares and the `runtime` to write (`"5"`, the major).

- `blockMessagesOf` and `placedBlockWords` read `is` and `unless` of a `definition.messages` entry: a word is listed while the prop `when` names has one of the values (a bound value counts), and not while the prop `unless` names is set.

## 5.1.0

No changes in this package; released with the rest of the engine.

## 5.0.1

- A block that repeats with no `children` is warned about (`BLOCK_REPEAT_INVALID`): `repeat` draws a block's children once per item, so such a block is drawn once with no item.

## 5.0.0

### Since 5.0.0-next.0

- UNKNOWN_TOP_LEVEL: tooling beside the pack is a note; a mistyped pack folder stays a warning.

### Breaking changes

- The rootless layout is refused: `LAYOUT_ROOTLESS` and `LAYOUT_MIXED` are errors, and root atom-family folders are no longer pack content (`ROOTLESS_FAMILY_DIRS` is removed; the content hash covers `app/`, `atoms/`, `media/`, `public/` and the root documents).
- `formatVersion` must be `1.3` or a later `1.x` (`FORMAT_VERSION_UNSUPPORTED`, an error, replaces the `FORMAT_VERSION_NEWER` warning), and `runtime` must fit the engine's contract (`RUNTIME_UNSUPPORTED`).
- `LEGACY_PACKAGE_JSON` (info) is gone: a root `package.json` is tooling.

### Added

- Capability manifests are checked: `CAPABILITY_INVALID` (namespace, names, descriptions), `CAPABILITY_NAMESPACE_DUPLICATE`, `CAPABILITY_NOT_CALLABLE` (warning: no namespace, the 4.x form).
- `checkThemeBlocks(app, sources, { judgeNames })`: with `judgeNames: false` an unknown block name is not reported (its pack is not read); the tokens of known blocks are still checked.
- `BLOCK_EVENT_INVALID` (error) and `blockEventProblems`: a block manifest's `definition.events` is a list of `{ name, description, payload? }` with unique `<namespace>:<name>` names.
- `pwf validate` / `pwf build`: the warning `CONTAINER_QUERY_ON_SELF`. A rule inside an `@container` block that selects the very element declaring `container-type` (or `container`) never applies, because a container query is measured on the nearest *ancestor* container. It is read from the CSS in a block's source and from `.css` files, and names the file, the line and the selector. `containerQueryOnSelf` is exported.

## 4.4.0

Prereleases 4.4.0-next.1 and -next.2 were published to GitHub Packages.

No changes in this package; released with the rest of the engine.

## 4.3.1

Never published; these changes ship in 4.4.0.

### Security

- Pack paths refuse what only some file systems read differently: a `:` in a segment (an NTFS stream), a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, with or without an extension), and a segment ending in a dot or a space.

## 4.3.0

No changes in this package; released with the rest of the engine.

## 4.2.0

No changes in this package; released with the rest of the engine.

## 4.1.1

### Fixed

- `pwf validate` no longer reports `INSECURE_TOKEN_URL` for an `auth.json` `issuer.resource` that is not an `http(s)` address, such as a URN (`urn:example:platform`). An RFC 8707 resource indicator may be any absolute URI; only an explicit plain `http://` address on a non-loopback host is still an error. Token endpoints, `apiBase` and the issuer stay strict.

## 4.1.0


### Security

- `validatePack` reports `INSECURE_TOKEN_URL` (error) for an address that would receive a token, a code or a client credential over plain http: `auth.json` `issuer.*` (`issuer`, `authorizeUrl`, `tokenUrl`, `jwksUri`, `apiBase`, `resource`), each provider's `issuer`, `authorizeUrl`, `tokenUrl`, `userinfoUrl` and `emailLookup.url`, and a connection's `resource` and `config.baseUrl`/`apiBase`/`base`. Loopback addresses are allowed.

## 4.0.0

- Added: `aggregate` is an access verb; `APP_ACCESS_AGGREGATE`: a rule's `aggregate` must be `{ fields: [...], minGroup? }`; a field that is not declared, or that says who a record is about or by, and a `minGroup` that is not a whole number >= 1, are errors.
- Fixed: `FIELD_UNKNOWN` skips a block that receives a second declared source whole.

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

- Added: an app's own icons are read from `app/icons` and sanitised.

## 3.11.0

- Added: `BLOCK_PROP_WITH_CHILDREN`, a warning once per block, for a prop whose descriptor says `withChildren: false` set on a block that has children (the children are drawn and the prop does nothing). `pwf describe-block` shows such a prop as "only without children".
- Added: a receipt's `noindex: true`; a layout may not carry it (`APP_LAYOUT_INVALID`).
- Added: the `*.` origin wildcard is accepted where contracts allow it.

## 3.10.0

- Added: `RECEIPT_WIRING_MISPLACED` warns on page wiring (`dataSources`, `initialState`, `sessionState`, `behaviors`, `formBindings`) written at a receipt's top level, where nothing reads it.

## 3.9.0

- Added: `THEME_LITERAL_COLOR`, a warning from `checkThemeReach`, once per receipt with the count and the first value: a colour written as a fixed value (a hex, a colour function, a named colour, with no `var()`) under `color`, `backgroundColor`, `background`, any `border*` colour member or shorthand, `outlineColor`, `fill` or `stroke`, in a block’s `style` or a same-named prop. `transparent`, `currentColor` and the CSS-wide keywords pass. `isLiteralColor` is exported.
- Added: `checkDarkPalette` and the warning `THEME_DARK_DERIVED`: the app states `system` or `dark` and carries no dark palette (its `darkTheme`, or the worn theme’s and its bases’).
- Changed: `THEME_BLOCK_TOKEN_NO_DARK` judges the effective mode policy: an app that states none and carries no dark palette is light only and gets no such warning.

## 3.8.0

- No changes; released with the other packages at 3.8.0.

## 3.7.0

- Added: `checkThemeBlocks` — a theme’s `blocks` judged against the blocks’ manifests: `THEME_BLOCK_UNKNOWN`, `THEME_BLOCK_TOKEN_UNKNOWN` (with the nearest name), `THEME_BLOCK_TOKEN_TYPE`, `THEME_BLOCK_TOKEN_NO_DARK`. Warnings.
- Added: `checkThemeReach` — `THEME_APP_UNREACHED` (every page names another theme, so the app’s is never drawn) and `THEME_LITERAL_LOOK` (a corner radius or shadow fixed in a page, which no theme can change). Warnings.

## 3.6.1

- No changes; released with the other packages at 3.6.1.

## 3.6.0

- Added: `blockMessagesOf(manifest)` and `placedBlockWords(sources)`: the `ui.*` words a block manifest declares in `definition.messages`, and those the app's placed blocks read (pages and the layout), skipping a word whose replacing prop the receipt sets, or whose `when` prop (or its default) is off.

## 3.5.1

- Fixed: the theme's font families are read from the theme atoms too, for `FONT_FILES_MISSING`.

## 3.5.0

- Added: `svgUnsafeReason(bytes)`, one SVG screen by a strict parse and an allowlist: no DOCTYPE or entity, no processing instruction past the XML declaration, only SVG picture elements (no `script`, `foreignObject`, `image`, `feImage`, no prefixed element), no `on…` attribute, `href` only `#id`, `url()` only `url(#id)` in any attribute or style, no CSS escape, comment, loading function or `@import`, no animation of `href` or `on…`, no element inside `<style>`.
- Changed: a `public/*.svg` is judged by that screen (`APP_PUBLIC_SCRIPT`), and an SVG under `media/` that fails it is an error (`MEDIA_SVG_UNSAFE`, new) in `validatePack`, so `pwf validate`, `pwf add` and `pwf media add` agree.

## 3.4.0

- No changes; released with the other packages at 3.4.0.

## 3.3.1

- No changes; released with the other packages at 3.3.1.

## 3.3.0

- No changes; released with the other packages at 3.3.0.

## 3.2.0

- Added: `checkBlockTypes` (`UNKNOWN_BLOCK_TYPE`) and `checkBlockIds` (`BLOCK_ID_DUPLICATE`), the page checks `pwf validate` and `pwf build` share, with `definedBlockTypes`, `blockTypeFirstUses`, `unknownBlockTypeIssue` and `walkReceiptBlocks`.

## 3.1.0

- Added: `checkReceiptBlockProps` names a member of an array item or a nested object that the prop's `jsonSchema` does not declare (`BLOCK_PROP_UNKNOWN`, with its path — `blocks[0].props.columns[1].label` — and the nearest declared name when it looks misspelled), unless the schema leaves the object open. Template values stay unchecked; the names beside them are read. `nearestName` is exported.

## 3.0.1

- No changes; released with the other packages at 3.0.1.

## 3.0.0

Upgrading from 2.x: see [Upgrading to 3.0](https://pwfabric.com/upgrading-to-3).

### Breaking

- A block (or any atom source) that imports `zod` no longer validates: `BLOCK_IMPORTS_ZOD`. `validateBlockProps` takes `manifests` (descriptors), not `schemas` (#53).

### Other changes

- Added: `BLOCK_PROP_SHAPE` (bounds, lengths, patterns, formats, nested members) and `BLOCK_PROP_DECLARATION` (a shape or default the runtime cannot read) (#53). A misfit value is reported as kept as written (#54).
- Added: `BLOCK_DEFAULT_COPY` and `ERROR_BOUND_AS_TEXT` warnings (`checkDefaultCopy`, `checkErrorsAsText`) (#49).
- Added: `pwpack.json` `app.signIn` (`APP_SIGN_IN_IS_A_ROUTE`) (#50).

## 2.2.0

- Added: `checkBlockProps` / `checkReceiptBlockProps` warn `BLOCK_PROP_NOT_BINDABLE` when a receipt puts a `{{…}}` template on a prop its block manifest declares `bindable: false` — anywhere in the value, nested lists and objects included. The runtime leaves such a prop as written, so the braces would render. The message names the block, the prop (with the path inside its value) and the template; a prop with no `bindable` declaration is bindable. A `bindable: false` value is now also checked against its schema as the literal it is (a template there is no longer skipped as a binding).
- Added: `isTemplate(value)` — whether a string is a template the runtime resolves; the runtime's own test, mirrored. `BlockPropDescriptor` carries `bindable`.
- Added: `validatePack` knows `pwpack.json` `app.notFound`: its receipt must exist like the entry's and the routes', it is not reported as a surface outside `surfaceOrder`, and listing it in `surfaceOrder` too is a warning (`APP_NOT_FOUND_IS_A_ROUTE`).

## 2.1.0

- Added: `validatePack` reports a malformed `definition.origins` on a block manifest (`BLOCK_ORIGIN_INVALID`).
- Added: `connectionFieldSets(app, sources)` — the known row fields of connector-served entities; `checkRowFields`, `checkReceiptRowFields` and `rowFieldSets` accept it.
- Added (minor): `validatePack` checks the `pwpack.json` format 1.1 members `name`, `description`, `category` and `tokens`; a malformed one is an `IDENTITY_INVALID` error whose message names the member. They are accepted without a warning under `formatVersion` 1.0 too.
- Added: `deriveManifest` carries `description` into `PwpackManifest.description` and `tokens` into `PwpackManifest.requires.tokens`. `name` and `category` have no place in `PwpackManifest` and are not carried.
- Added: `checkBlockProps(app, catalog)` / `checkReceiptBlockProps(receipt, catalog, path)` report receipt block props that do not fit the block manifests' `definition.props[].jsonSchema`, as warnings: `BLOCK_PROP_UNKNOWN` (a prop the manifest does not declare), `BLOCK_PROP_ENUM` (a value outside the prop's `enum`/`const`), `BLOCK_PROP_TYPE` (a value of a JSON type the schema does not accept). `{{…}}` bindings are not checked. `blockPropsCatalog(sources)` builds the catalogue from manifests only (no block code runs); `blockTypeNames(id, manifest)` is the name rule a receipt's `type` resolves by.
- Added: `checkRowFields(folder)` and `checkReceiptRowFields(receipt, entities, path, surface)` report `FIELD_UNKNOWN` (a warning) when an `app/surfaces/` receipt reads a row field its data source's rows do not have: `{{item.<f>}}` in a `repeat` over the source, a field-mapping prop (`*Field`, `*Key` except state keys, `columns[].key`) of a block given the rows whole, or `{{<src>.0.<f>}}`. Only sources with known fields are checked: an `entity` source (declared fields, its records' keys, the record envelope), `static` rows, and a `fallback` list. Also exported: `rowFieldSets`, `entityFieldSets`, `RECORD_ENVELOPE_FIELDS`.

## 2.0.0

- No changes; released with the other packages at 2.0.0.

## 1.2.0

- No changes; released with the other packages at 1.2.0.

## 1.1.0

- `validatePack` reports app content (`APP_CONTENT_UNDECLARED`, `APP_CONTENT_INVALID`, `APP_CONTENT_ID`, `APP_CONTENT_UNREADABLE`), access rules (`APP_ACCESS_RULE`) and receipts the app does not serve (`APP_SURFACE_NOT_SERVED`).

## 1.0.0

- First stable release. Same code as 1.0.0-rc.2.

## 1.0.0-rc.2

- No changes; version aligned with the family.

## 1.0.0-rc.1

- Packaging: `engines.node` is `>=22`; every export carries a `default` condition next to `import`, so `require()` works through Node 22's require(esm); source maps embed their sources (`sourcesContent`) and declaration maps are no longer shipped; `repository.url` is a full git URL.
