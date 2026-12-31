---
status: draft
formatVersion: "1.0"
---

# The connector manifest

A **connector** is a data engine: what turns "the `Product` collection of the
connection called `shop`" into HTTP requests against somebody's API. A
**provider** is the same thing for one entity of a vendor that serves many
(`providers/<vendor>/entities/<entity>`). Both are atoms whose manifest is a
knowledge file — `atoms/connectors/<Name>.knowledge.json` and
`atoms/providers/<vendor>/entities/<entity>.knowledge.json` — that says which
connection name the engine answers to, which settings that connection takes,
which delegated permissions it needs, and, increasingly, the engine itself as a
**declaration**: facts about the API — where it is, how records are read,
changed, searched and fetched — and no code.

Schema: [`schemas/connector-manifest.schema.json`](schemas/connector-manifest.schema.json)
(generated from the reference schema `AtomFileManifestSchema`, narrowed to
`kind` `connector` or `provider`).

**Why draft.** Two parts are still moving. (1) The knowledge files packs
ship today predate this shape: they carry no `id`, `version` or `state` and add
catalogue-only members, so none of them validates (see
`examples/connector-manifest/invalid/knowledge-file-without-identity.json`).
Whether a reader derives the missing identity from the path and the pack, or
the files are brought up to the shape, is open. (2) The set of named value
transforms (§3.9) is closed and will grow.

## 1. Members

All members of the [block manifest](block-manifest.md#members) apply (the
manifest is closed), with:

- `kind` is `connector` or `provider`.
- `id` is `<Name>` for a connector and `<vendor>.<entity>` for a provider
  (derived from the path, see [pwpack-format §1.1](pwpack-format.md#11-how-a-path-becomes-an-atom)).
- `category` and `definition` are absent.

and five kind-specific members, all OPTIONAL:

| Member | Type | Meaning |
|---|---|---|
| `connection` | non-empty string | The connection name this engine answers to — the value a connection's `connector` (or a data source's `connector`) is matched against. |
| `configSchema` | `{ fields: ConfigField[] }` | The settings a connection of this engine takes (where the source is — never who we are). Same shape as a capability's [`config`](capability-manifest.md#configfields). |
| `scopes` | `{ name, adminConsent?, reason? }[]` | Delegated permissions the engine needs. Absent means **needs none** — a positive statement. `adminConsent` absent means "not stated", which is not `false`. |
| `engine` | engine declaration | The engine as data (§3). Absent: the engine is compiled from the sibling source file (`<Name>.ts`). |
| `entities` | `{ entityType, displayName?, fields }[]` | The entities the engine serves and the fields of their rows (§4). Absent: the row fields are unknown. |

A declaration is not a grant. `scopes` says what an engine needs; consent
stays with the user and the identity provider.

## 2. Two ways to ship an engine

- **Compiled.** The engine's source travels as inert cargo beside the
  knowledge file (`connectors/<Name>.ts`; for providers also the vendor's shared
  `providers/<vendor>/index.ts`). A publisher compiles it into an ES module; a
  delivered app lists it in `engines/manifest.json` with `moduleUrl` and
  `integrity` (see [envelope](envelope.md#6-enginesmanifestjson)); the facets
  of one provider share one module, each named by its `export`. A failure to
  compile a connector or provider MUST NOT fail the publish; the atom ships
  knowledge-only and the publisher reports a warning.
- **Declared.** The manifest's `engine` member is the engine. Nothing is
  compiled; a delivered app lists the declaration in `engines/manifest.json`
  under `engine`, and the runtime builds the engine from it.

## 3. The engine declaration

```json
{
  "host": "{baseUrl}",
  "path": "/{entityType}",
  "params": { "format": "json" },
  "auth": { "type": "none" },
  "read": { "items": "{itemsPath}", "id": "{idField}", "flatten": "*" },
  "write": { "bodyWrap": "data", "update": { "method": "PATCH", "bodyWrap": "data" } },
  "transforms": [{ "field": "price", "use": "numeric-string" }]
}
```

| Member | Required | Meaning |
|---|---|---|
| `host` | yes | Origin and path prefix, as a template (`api.example.com/v1.0`, `{baseUrl}`). |
| `resolve` | no | Pre-flight `{ path, field, as }`: request `path`, read `field` from the answer, bind it as `{as}` for `path`. |
| `path` | yes | Collection path template; `{entityType}` plus any `resolve.as` binding. |
| `params` | no | Fixed query parameters the API requires. |
| `auth` | yes | `{ type: "bearer" \| "api-key" \| "basic" \| "none" }` — the **kind** of credential, never a credential. |
| `read` | yes | Where the records are and which field is the id: exactly one of `items` / `item`, plus `id`, `flatten?`, `lift?`, `rename?` (§3.2). |
| `write` | no | `{ bodyWrap?, update?, upload? }`: how a record is created, changed, and how files are stored with it (§3.2, §3.6). |
| `query` | no | How the page's filter, sort, limit, offset and search are put to the API, and how its next page is followed (§3.3). |
| `search` | no | A search the API answers to a `POST` with a query body (§3.4). |
| `enrich` | no | Fields only a read per row returns (§3.5). |
| `transforms` | no | `{ field, use, parts? }[]`: named value transforms applied to row fields (§3.9). |
| `media` | no | Pictures the API serves only with the connection's token, and signed download addresses (§3.7). |

The declaration is closed at every level. **Nothing executable may appear in
it**: no functions, expressions or template language beyond `{name}`
substitution (and the fixed placeholders each member names below).

### 3.1 Templates

`{name}` in `host`, `path`, `resolve.path`, `read.items`, `read.item`,
`read.id` and `read.flatten` is replaced by the connection's `config` value of
that name (string values only); `{entityType}` by the collection being
addressed; and `{as}` by the pre-flight's result. A placeholder with no value
is left as written (visible), not blanked. After substitution the host's scheme,
if any, is removed and `https://` is prepended: a reader MUST NOT send a
declared engine's requests over plain HTTP, with one exception for development.
A host that states `http://` explicitly is kept as `http://` when its name is
loopback — `localhost`, `127.0.0.1`, `[::1]` or a name ending in `.localhost` —
so an engine can reach a development server. An explicit `http://` on any other
host is treated like no scheme: the request goes to `https://`. A reader MUST
NOT send it over plain HTTP. The `https://` in the request rows below reads
`http://` for an allowed loopback host.

**Values bound into an address.** A value a page or a row supplies (a search
key, a row's `{id}`) never chooses where a request goes:

- A template that **begins with a placeholder** (`{x}`, `{x}/more`) takes its
  whole address from a bound value. A declaration MUST NOT do that in
  `search.path`, `enrich.path`, `enrich.batch.path`, `media.derived[].path`, or
  in a member of `search.body` whose name is an address key (`url`, `path`,
  `uri`, `href`, `endpoint`, `address`; any letter case): it starts with a fixed
  path or an `https://` address.
- A value bound into **one path segment** MUST be one safe segment: not empty,
  not `.` or `..`, and with no `/`, `\`, `?`, `#`, `%`, whitespace or control
  character. Nothing is decoded first, so `a\/b` (which a JSON parse turns into
  `a/b`) and `%2f` are refused. Ids, e-mail addresses and ISO timestamps pass.
  A passing value is then percent-encoded as one segment.
- A value bound into an address **inside a JSON body** (a `search` body, for
  example the `url` of a `$batch` sub-request) is judged by position: in the
  path part it must be one safe segment and is encoded as one; after `?` or
  `#` it is encoded as a query value. A value that is refused sends nothing and
  the search fails with a message naming the key. A body address that is only a
  bound value is refused.

**Values a query supplies in place of connection config.** A data source's
query can supply a value where the connection's configuration would (a path
such as `sitePath` that reads a list on another site). Such a value is not
trusted as the author's own config is. Before it is put into any request path
it is split on `/` and **every segment is checked**: an empty middle segment,
`.`, `..`, a backslash, `?`, `#`, a control character, or a `%` sequence that
decodes to one of these, is refused, and no request is sent (the source fails
with `unsafe path override (<key>)`). An override of a default that starts with
`/` MUST start with `/` too; one that does not is refused. A passing segment is
then encoded like any other path segment. A value the author set in the
connection's configuration is trusted and unchanged.

**The visitor's token stays on the declared host.** Every request a declared
engine makes with the visitor's token (list, read one, expand, update, delete,
upload, a resolve pre-flight, a batch) is checked once, on its final address:
it MUST parse, stay on the declared **origin**, sit under the declared **base
path**, and carry no user information. The check
reads the path as a server that decodes it, once or more, and that drops path
parameters and white space: with a `.` or `..` segment then (`..%2fx`,
`..%252fx`, `..;/x`, `..%20/x`) it is not under the base path, whether a row, a
link or the answer of the pre-flight brought it. An encoded separator alone
(`a%2fb`) is. A request that fails the check is not sent. A `path` or `resolve.path` template MUST NOT begin with a placeholder.

A **connection's host** is the origin and path prefix `host` gives once
substituted. Every request a declared engine makes — reads, writes, uploads,
searches, enrichment, media and downloads — goes to an address on that host, or
to an address the declaration names for the purpose (`media.hosts`, a signed
download address, a next-page link: each is said where it is described).

### 3.2 Requests

| Operation | Request |
|---|---|
| list | `GET https://<host><path>?<params>`, plus the query parameters §3.3 maps. Rows are read from `read.items` (a dotted path; `$` is the answer itself, for an API that answers with a bare list, and a leading `$.` is the same as none). What is there must be a list: nothing there (absent or `null`) is no rows, and anything else is an error of the source, never an empty list. The rows are mapped: `{ id: item[read.id], …lift, …flatten }`, then transformed. What the declaration does not map of the page's query is applied by the reader to the mapped rows; a filter or a search it maps whole is the API's alone and is not applied again (a condition may name a parameter that no row carries). |
| read one object | with `read.item` instead of `read.items`: `GET` the same address; the object at that path is **one** record, flattened as a row is. Nothing there is no record; a list there is an error that names the fix (`read.items`). |
| read one by key | a query whose filter is exactly `<query.recordKey> eq <value>` is `GET https://<host><path>/<value>`: that one record, not the collection (§3.3). Otherwise: the list, then the row whose `id` matches. |
| create | `POST https://<host><path>` with the row (after transforms), wrapped as `{ [bodyWrap]: row }` when `write.bodyWrap` is set. The answer is mapped like a list item. |
| update | when `write.update` is declared: `<update.method>` (`PATCH` or `PUT`) to `https://<host><path><update.path>`, where `update.path` defaults to `/{id}` and `{id}` is the record's id, percent-encoded; the changed fields (after transforms), wrapped as `{ [update.bodyWrap]: fields }` when `update.bodyWrap` is set and sent as they are when it is not — an API whose update takes the bare fields while its create wraps them. The answer MAY be the whole item, the changed bag alone, or nothing (`204`); the row the reader reports is the changed fields over what came back, under the changed `id`. |
| delete | `DELETE https://<host><path>/<id>`. |

A declaration **without** `write.update` is not an engine that updates: a
reader MUST report an update as unsupported, naming the missing declaration,
and MUST NOT guess the API's update shape or silently drop the write.

**One object, no id.** The record `read.item` reads has the id its `read.id`
path names; a single object that carries none is the record whose `id` is the
text `item`.

**Renamed keys.** `read.rename` is `{ "<row key>": ["segment", …] }`: the row
key is read along the path given as **segments**, not as a dotted path, so a
nested key whose own name holds dots or an `@` can be named
(`{ "link": ["item", "@api.link"] }`).

**Answers that say wait.** A reader MUST honour `Retry-After` on a `429` and
a `503` answer (at most 30 seconds), try at most three times, and otherwise
back off by 1, 2 and 4 seconds; concurrent reads to one host pause together.

The pre-flight result is cached per resolved request URL; a failed pre-flight
is not cached.

### 3.3 The query put to the API

`query` states how the page's query
([data-protocol §3](data-protocol.md#3-query-language)) is written into the
list request. It names **dialects and keys, never templates**: a filter is
written in one of a closed set of forms. Every part is optional; what the
declaration does not map is applied by the reader to the rows after the read,
as for an engine with no `query` (a reader SHOULD warn a developer when it
does so for a filter, sort or search, because the API then sends more than the
page uses).

| Member | Meaning |
|---|---|
| `filter.dialect` | `odata` — one `$filter`-style expression (`eq ne gt ge lt le`, `startswith()`, `contains()`, `in` as a chain of `or`); `params` — each `eq` of the filter's top-level `and` as `<field>=<value>`. REQUIRED when `filter` is present. |
| `filter.param` | The query parameter that carries the `odata` expression (default `$filter`). |
| `filter.operators` | The operators (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `contains`, `startsWith`) the API honours. A node using any other is **not sent**: the reader applies the whole filter itself. |
| `filter.booleans` | `literal` (`true`, the default) or `numeric` (`1`, `0`). |
| `filter.numeric` | Field names (a trailing `*` makes a suffix: `*RefId`) whose text that looks like a number is written as a number (`CategoryRefId eq 5`, not `'5'`). |
| `filter.maxIn` | The longest `in` list sent as a chain of `or` (1–200, default 50); a longer one stays with the reader. |
| `field` | How a field is named in a request, with `{field}` filled (`fields/{field}` for a row kept in a nested bag). |
| `fieldMap` | Fields named differently from `field`: `{ "id": "fields/ID" }`. |
| `sort` | `{ param, style }`; `style` is `space` (`name asc`), `colon` (`name:asc`) or `minus` (`-name`). |
| `limit`, `offset` | The query parameters that carry the page size and the rows to skip. |
| `search` | The query parameter that carries the page's free text (data-protocol §3). |
| `select` | `{ param, value }`: how the columns the page reads are asked for; `{fields}` in `value` is filled with them. |
| `headers` | Fixed headers a mapped read needs. |
| `nonIndexed` | `{ headers, fields }`: `fields` names, per entity type (`*` for every one), the columns the host keeps **no index** on; a read that filters or sorts on one carries `headers` (whatever the API needs to answer a filter it has no index for) and warns a developer. Without `nonIndexed` no read carries them. |
| `recordKey` | The query field that **is** the record's address (usually `id`). A filter `<recordKey> eq <v>` reads `GET <collection>/<v>`. |
| `next` | `{ link, maxPages? }`: where the answer names the next page's address (a dotted path; `@odata.nextLink`-style); the reader follows it on the connection's host **only**, at most `maxPages` pages (1–100, default 10). |

Pagination (`limit`, `offset`, `next`) is sent **only after** the whole filter,
the search and the sort were mapped: a page cut by the API before the reader's
own filtering is not the page the reader asked for. A reader that applies any of
them itself reads every page it can and cuts the page last. A declaration that names `limit` but no `offset` asks the API for the first `offset + limit` rows and the reader cuts the page.

**Lookups.** `EntityQuery.expand` ([data-protocol §3](data-protocol.md#3-query-language))
reads only the records it needs: a lookup of up to 25 ids is asked for through
the filter (`fieldMap` naming the key), each target collection once per query.

### 3.4 Search

`search` is for an API whose search is a `POST` with a query body, not a
collection read:

```json
"search": {
  "method": "POST", "path": "/search/query",
  "body": { "requests": [{ "query": "{q}", "from": "{from}", "size": "{size}" }] },
  "items": "value.0.hits", "map": { "id": "resource.id", "title": "resource.name" },
  "more": "value.0.moreResultsAvailable", "pageSize": 25, "maxPages": 4
}
```

When the page's query carries `search` text, the request is
`<method> https://<host><path>` with `body`, a JSON template whose strings fill
`{q}` (the text, with quotes removed), `{from}` and `{size}` (a string that is
only one of those two becomes a number) and the connection's settings. The rows
are the list at `items`; each key of `map` is read from the hit at that path
(the hit's id is the key `id`). `more` names a boolean in the answer: while it
is true, the next page is read (`from` moves by `pageSize`) until the query's
limit is met or `maxPages` pages were read. **With no text, no request is
sent.**

A search text that is a JSON **object** (`{"day":"2026-12-10","rooms":["a"]}`)
is not stripped of quotes: each key is bound as `{key}` in the body — a string
that is only `{key}` becomes that key's JSON value (a list, a number, an
object), a `{key}` inside a longer string its text. `args` is the allow-list of
keys that may be bound (word characters only); without it every key that is not
`q` or `size`, or a connection setting, is accepted. A key outside the list is
refused, never sent.

### 3.5 Enrichment

`enrich` supplies fields the list read does not carry but one read per row
does:

```json
"enrich": { "path": "/users/{id}?select=birthday", "fields": ["birthday"],
            "when": { "field": "kind", "equals": "person" },
            "batch": { "path": "/batch", "size": 20 }, "max": 200 }
```

For each row that passes `when` (`{ field, equals }`; every row without it),
`path` — filled from the row's text values — is read, and the named `fields`
are copied into the row (`""` when the API has none). With `batch`, the reads
go as JSON batches (`POST batch.path`, `size` requests each, 1–20); without it,
one `GET` per row. At most `max` rows are read (default 200). A reader keeps
answers per row id for the engine's life. A row whose bound value is not one
safe segment (§3.1) is left blank and nothing is sent for it.

### 3.6 Files stored with a record

`write.upload` says how a file is stored when a write carries files (`$files`,
an array of `File`; a picture column carries `$images`, `$imageFields` and
`$imageAlts`):

| Member | Meaning |
|---|---|
| `path` | A template; the file's bytes are `PUT` there, one request per file. `{name}` is the file's name, made safe. |
| `paths` | Another `path` template per entity type: a write to that entity type stores its files there instead of `path`. |
| `field` | The record field that receives the JSON list `[{ url, name, type }]` (`url` the stored file's address, relative to the host; `type` is `image`, `video` or `file`). |
| `maxBytes` | A file over it is refused **before anything is sent**, naming the file. |
| `maxBytesByType` | Another `maxBytes` per entity type (5.5): a write to that entity type may carry files this large. |
| `query` | A query string (`name=value`) added to the address each file is `PUT` to (an API's name-conflict policy, say). |
| `response` | `{ id?, name?, address? }`: the keys of the `PUT`'s JSON answer that say what was stored. Absent: `id`, `name` and `url` (the file's absolute address, whose path becomes the stored `url`). |
| `pictureValue` | Required for `$images`: the JSON object stored in a picture column, one string template per key, filled with `{name}` (the stored file's name), `{origin}` and `{path}` (of the stored address) and `{alt}`. A key whose template names `{alt}` is left out when no alt text was given. |

Since engine 5.5 a `write` action's `statusKeys.progress` follows the files, 0 to
100 over all of them, and `cancelWrite`
([data-protocol §1.2](data-protocol.md#12-actions)) stops them: the record is
not written. A file already stored stays where it was stored.

A change that names the list keeps only the entries the record really holds.
A write to an `entity` source that names a connection goes to **that
connection's** engine.

### 3.7 Media and downloads

Some APIs serve a picture only to a request that carries the connection's
token, so a plain `<img>` cannot show it. `media` names the fields whose value
is the address of such a picture; the reader fetches it with the connection's
token and binds a `blob:` (or `data:`) address in the value's place.

| Member | Meaning |
|---|---|
| `fields` | The row fields that hold a picture's address. |
| `derived` | `{ field, path, lazy? }[]`: pictures the row does not store but the API serves by the row's own key (a person's photo): the row's `field` becomes the `blob:` address of `path` on the connection's host, `{key}` filled from the row's text values; `""` when the API has none (a `404`). |
| `via` | A path on the connection's host that names `{url}` or `{urlBase64Url}`: how an address on **another** host is reached through the connection's host. Without it, an address on another host, or outside the connection's base path, is left as it is. |
| `downloadUrl` | A signed address looked up in JSON, below. |
| `hosts` | Hosts (templates like `host`) the picture's address may **redirect** to. A reader adds their origins to the page's `connect-src`; **the token is not sent there**. |
| `extensions` | File extensions (no dot, any case) a value's path must end in to be fetched; a value of another kind is left as it is. Absent: every address is fetched. |
| `rebase` | An origin (a template like `host`) a picture's **path** is read from: an address on any other origin is read from this one, path and query kept. For a site moved between hosts whose stored addresses name the old one. |
| `maxBytes` | The largest picture fetched. |
| `jsonFields` | Fields that hold a JSON list of `{ url, name, … }` (the files of a record, §3.6): each `url` is fetched like a media field's value (any file type) and replaced by a `blob:` address. |
| `fileAddress` | `true` (5.5): each entry of a `jsonFields` list also carries `address`, the file's own absolute address (`rebase` applied, `""` when the entry's `url` is no address), and, where `downloadUrl.thumbnail` is declared and the entry's `type` is not `image`, `thumbnail`: a lazy token for that rendition alone, `""` when the API has none and **never the file itself**. Both replace a stored value of the same name; `url` is bound as without it. |
| `lazy` | Fields (of `fields` and `jsonFields`) fetched only when a block asks for them, near the viewport; the row carries a lazy token (`pwlazy:<n>`) in the value's place. |

The token goes **only to the declared host, under its base path** (§3.1): an
address a row stores elsewhere, on another path of the same host too, is left
as it is, unless `via` reaches it. A `derived` address stays under
the connection's origin and the template's fixed prefix, and a row value that
is `.`, `..` or holds a `/` asks for nothing.

**`downloadUrl`.** A file endpoint that answers `302` to a storage host's
download address carries no CORS header, so a browser cannot read it.
`downloadUrl` is `{ via, path, thumbnail? }`:

1. the reader looks the picture up at `via` (a path on the connection's host
   naming `{url}` or `{urlBase64Url}`, answering JSON);
2. it reads the address from the answer along `path`, an array of **segments**
   (a segment of digits picks a list element; segments allow a key that holds
   dots or an `@`);
3. it fetches **that address without the token**: it is signed and
   CORS-enabled. An address under the connection's host and base path (§3.1) is
   the API's own, not a signed one: it is fetched **with** the token (5.6).

A failed lookup, or an address that is refused, falls back to the media `via`.
`thumbnail` is `{ size, via, path, content? }`: a smaller rendition for a list card. Its `via` names
`{url}` or `{urlBase64Url}` and `{size}` (filled with `size`), and also answers
the file's signed address at the main `path`; its `path` is where the
rendition's address is read (`{size}` filled). A file with no such rendition (a
vector picture, an animation) is fetched whole. `content` (5.6) is a path on the
connection's host that answers the rendition **itself** (it names `{url}` or
`{urlBase64Url}`, and may name `{size}`): the reader asks for it with the token
when the looked-up address is refused, and only when the lookup named one or an
earlier picture of the connection was read this way.

An API may stop signing its addresses: a declaration with `via` and
`thumbnail.content` keeps its pictures then, with no change. Once an address was
refused and the same picture was read with the token, a reader MAY ask for the
next ones with the token first.

**Downloading a file for the page.** The surface action `download`
([data-protocol §1.2](data-protocol.md#12-actions)) asks the connection's
engine for a file, `download(path)`:

- `path` MUST start with one `/` and name an address **on the connection's
  host**. A path that starts with `//`, is an absolute address, holds a
  backslash or a control character, has a segment that is `.` or `..` (also
  after percent-decoding) or that decodes to something holding a `/`, a
  backslash or a control character, or whose resolved address leaves the host's
  origin or its path prefix, is refused **before any request**.
- The request is `GET https://<host><path>` with the connection's bearer token
  and **no cookies** (`credentials: omit`).
- A non-success answer is a failure carrying the status. A success is the
  response body as a blob, named by `Content-Disposition` (RFC 6266; `filename*`
  of RFC 5987 wins over `filename`, the name made safe: no directory part, no
  control or file-system-reserved character, not empty or hidden, at most 200
  characters), else by the last segment of `path`.

An engine that cannot download (a compiled engine need not) answers the
action's failure.

### 3.8 Credentials

- `bearer`: the reader attaches `Authorization: Bearer <token>` with the
  visitor's live token for this connection's resource (see
  [session-protocol §3.6](session-protocol.md#36-resources-one-token-per-api));
  with no token, the request goes without the header and the API's refusal is
  reported.
- `none`: the reader MUST NOT attach any credential.
- `api-key`, `basic`: the declaration states only the kind; where the value
  comes from is the host's business and is not part of this format.

A reader MUST NOT send a bearer token to a non-loopback `http:` address: the
request is not made and the error names the address (loopback is allowed for
development). The same holds for a connection's `resource`, `apiBase` and
`config.baseUrl`: an address that receives a token is `https`
([definitions](definitions.md#authjson)).

A connection's tokens are for the connection's `resource`
([definitions](definitions.md#connectionsjson)), and a token never goes to
another host: not to a `media.hosts` redirect, not to a `downloadUrl` address outside the
connection's own host and base path, not to a next-page link that leaves the host.

### 3.9 Transforms

`use` names a transform from a closed list. A reader MUST refuse a declaration
naming a transform it does not know, rather than pass values through: a
silently skipped transform looks exactly like a field the source never sent.
A transform function receives the value and **the transform's own declaration**
(its second argument), which is how `parts` reaches it.

| Name | Effect |
|---|---|
| `numeric-string` | A non-empty string that parses as a number becomes that number. |
| `json-url` | A JSON string (or object) whose members `parts` names becomes one absolute address. `parts` is `[originKey, pathKey]`: the member that holds the origin and the member that holds the path; the value becomes `origin + path`. `parts` is REQUIRED (exactly two names). `{ "field": "Icon", "use": "json-url", "parts": ["serverUrl", "serverRelativeUrl"] }` turns `{"serverUrl":"https://files.example.com","serverRelativeUrl":"/a/b.png"}` into `https://files.example.com/a/b.png`. |

`hosted-file-url`, which `json-url` replaces, is **removed** (engine 4.0): a
reader MUST refuse it as an unknown transform.

### 3.10 Several connections for one entity type

Two connections may serve the same entity type. A data source names its
connection (`connector`). The first connection to bind a type holds the plain
`entityType`; each later one holds **`<connection>::<type>`** (the separator is
`::`), which a reader asks for when a source or a form writes to a source that
names that connection. A reader MUST NOT fail the second registration (earlier
versions answered "Entity type already registered").

A **connection name declared twice** in `connections.json` is an error
(`CONNECTION_DUPLICATE`, reported when the app is built): the name is what a
source refers to, so two entries of one name leave a source's connection
ambiguous.

## 4. Entities and their row fields

Every data source binds row objects, and a page reads a row field by name
(`{{item.title}}`, a block's field-mapping prop). An app's own entities declare
their fields in [`entities.json`](definitions.md#entitiesjson); `entities`
declares them for the entities a connector or provider serves, in the same
shape, so a composer reads both the same way.

```json
"entities": [
  {
    "entityType": "TodoTasks",
    "displayName": "To Do tasks",
    "fields": [
      { "name": "title", "type": "text", "required": true },
      { "name": "isCompleted", "type": "boolean" },
      { "name": "dueDate", "type": "date", "label": "Due" },
      { "name": "listId", "type": "relation", "targetTypeId": "TodoLists" }
    ]
  },
  { "entityType": "TodoLists", "fields": [{ "name": "displayName", "type": "text" }] }
]
```

| Member | Required | Meaning |
|---|---|---|
| `entityType` | yes | The value a data source's `entityType` names (data-protocol §2.2). |
| `displayName` | no | A human name for the entity. |
| `fields` | yes | `{ name, type, label?, required?, targetTypeId? }[]` — the fields of its rows. |

A field is an app entity field ([definitions](definitions.md#field-types)),
with one difference: the manifest is closed, so `type` MUST be one of the five
field types — `text`, `number`, `boolean`, `date`, `relation` — and nothing
else. `targetTypeId` is allowed on a `relation` only and names another entity
of the same manifest. `required: true` says every row carries a value for the
field. `id` is not declared: every row carries it (§3.2).

**Informative for hosts.** The declaration is for whoever reads a page before
it runs — a composer choosing which field to bind, a validator checking a read.
A reader MUST NOT change how it fetches or maps rows because of it. A
connector's rows MAY carry fields it does not declare; the declared ones are
the contract: a field it declares is in its rows under that name, and a field
it does not declare is not promised.

**A known field set.** For an `entity` source whose `connector` names a
connection this engine answers to (§1, `connection`) and whose `entityType` the
manifest declares, `id` and the declared fields are the source's **known row
fields**: a validator MAY report a read of any other field as `FIELD_UNKNOWN`,
a warning, exactly as for an app entity. An entity type the manifest does not
declare — a connector whose entity types are not fixed, such as a list the user
names — has no known fields and is not checked.

## Rules beyond the schema

- `search.path`, `enrich.path`, `enrich.batch.path`, `media.derived[].path` and
  a `search.body` member named by an address key MUST NOT begin with a
  placeholder (§3.1). The examples under `examples/connector-manifest/invalid/`
  are refused by this rule, not by the JSON Schema.
- `id` MUST equal the path-derived id.
- `configSchema` field keys MUST be unique; every `{name}` a template uses
  (other than `entityType` and `resolve.as`) SHOULD be a `configSchema` key.
- A manifest whose prose (`knowledge`, `description`) names a permission that
  is missing from `scopes` SHOULD be refused at publish: the list, not the
  prose, is the statement.
- `entities[].entityType` MUST be unique in a manifest, and a field `name`
  unique in its entity. A `targetTypeId` SHOULD name an `entityType` the same
  manifest declares. A field SHOULD NOT be named `id`; a reader treats one as
  the row id.
- Prose (`knowledge`, `description`) that names a row field of a declared
  entity SHOULD use a declared name.

## Conformance

- `examples/connector-manifest/{valid,invalid}/*.json`, checked against the
  JSON Schema and the reference schema; `provider-with-entities.json` declares
  entities, and the `entity-*` examples are refused.
- `examples/envelope.engines-manifest/` — how a delivered app lists compiled
  and declared engines.
