# @pwfabric/contracts

The types and schemas every part of PWFabric agrees on: ids, results, versions,
blocks, surfaces, capabilities, events and the pwpack manifest. Everything else
in the engine depends on this package. Its only peer is `zod`, and only the
`/schemas` entry point loads it: the package root exports no zod value.

## Install

```bash
pnpm add @pwfabric/contracts zod@4
```

ESM only: import it from an ES module (`"type": "module"` or `.mjs`). Node 22+. Peer: TypeScript 5.4+.

## Main exports

| Export | What it is |
|--------|------------|
| `ok`, `err`, `isOk`, `isErr`, `unwrap`, `mapResult`, … | The `Result` type every engine call returns |
| `surfaceId`, `capabilityId`, `artifactId`, `parseId`, `isValidId`, … | Branded ids |
| `parseVersion`, `compareVersions`, `isValidVersion` | Semver helpers |
| `toJsonSchema`, `validationOk`, `validationErr` | Schema and validation helpers |
| `BlockPropDescriptor`, `PropShape`, `applyBlockProps`, `checkPropValue` | A block's declared props, and how the runtime applies them |
| `CapabilityBuilder`, `defineCapability` | Declare a capability |
| Block, surface, event and manifest types and schemas | The shapes a pwpack and a pwapp are made of |

## Declared engines

A connector atom can `declare` its engine as data (`engineDeclarationSchema`,
in `@pwfabric/contracts/schemas`) instead of shipping code; nothing in the engine
names an API. Besides `host`, `path`, `auth` and `read`, a declaration may state:

| Field | What it says |
|-------|--------------|
| `write` | `bodyWrap`, `update` (method, path, wrap), `upload` (files per entity type: `path`, `paths`, `field`, `maxBytes`, `query`, `response` keys, `pictureValue` for picture columns) |
| `query` | How a filter (`odata` or `params` dialect), sort, limit, offset and search are put to the API; `field`/`fieldMap`, `select`, `headers`, `nonIndexed`, `recordKey`, `next` page link |
| `search` | A POST search: `path`, `body` template, `items`, `map`, `more`, `pageSize`, `maxPages`, `args` |
| `enrich` | Fields only a read per row returns, optionally in batches |
| `media` | Pictures fetched with the connection's token: `fields`, `via`, `derived`, `hosts`, `extensions`, `rebase`, `maxBytes`, `jsonFields`, `lazy`; `downloadUrl` = `{ via, path, thumbnail?: { size, via, path } }`: a signed address looked up at `via` and read at `path` (key segments in the JSON answer; a segment of digits picks a list element), optionally a smaller rendition (`{size}` is filled in `via` and `path`), else the file |
| `read.items` / `read.item` | Exactly one: `items` is where a list of records is in the answer; `item` is where ONE object is (`"user"`, or `"$"` for the whole answer), an endpoint such as `/me` that answers one record. An object with no `id` is the record `id: "item"` |
| `read.rename` | A row key read along path segments, for a key that holds dots or an `@` |

```json
"media": {
  "fields": ["Image"],
  "via": "/files/{urlBase64Url}/content",
  "downloadUrl": {
    "via": "/files/{urlBase64Url}/info",
    "path": ["downloadAddress"],
    "thumbnail": { "size": "large", "via": "/files/{urlBase64Url}/info?renditions={size}", "path": ["renditions", "0", "{size}", "url"] }
  }
}
```

## Identity, resources and downloads

- `ProjectIdentityIssuer` (an external OIDC issuer, `auth.json` `issuer`) states `issuer`, `clientId`,
  `scopes`, `audience`, `doorScope`, `resource` (an RFC 8707 resource indicator: sent on the
  authorize, code and refresh requests), `apiBase` (the app's API base: a `rest` source under it carries the
  visitor's token) and `refresh` (`false`: no `offline_access`), with optional `authorizeUrl`, `tokenUrl`
  and `jwksUri` (else found at `{issuer}/.well-known/openid-configuration`).
- A connection in `connections.json` may name its `resource` (the indicator or audience its API verifies
  tokens for); the runner keeps one access token per resource.
- The surface action `download` (`connection`, `path`, `filename`, `loadingKey`, `errorKey`) saves a file
  a connection serves, fetched with the visitor's token.

## Entry points

| Import | Contents |
|--------|----------|
| `@pwfabric/contracts` | Everything above; no zod value |
| `@pwfabric/contracts/schemas` | The zod schemas of the contracts, for tooling (CLI, validators, tests) |
| `@pwfabric/contracts/edit-policy` | An app's edit policy: which files, props and values a site editor may change (`EditPolicy`, `checkEditedFile`, `diffJson`) |

## Licence

Apache-2.0 — see `LICENSE`. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
