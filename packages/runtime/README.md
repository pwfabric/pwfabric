# @pwfabric/runtime

The engine that renders a surface: the React surface and block renderers, data binding,
forms, entities, connectors, routing, SEO, state and the capability kernel. It
re-exports `@pwfabric/contracts`.

## Install

```bash
pnpm add @pwfabric/runtime zod@4 react react-dom
```

ESM only: import it from an ES module (`"type": "module"` or `.mjs`). Node 22+. Peers: `react` and `react-dom` 18 or 19; `next` 14–16 only if you use the
Next.js image adapter.

## Main exports

| Export | What it is |
|--------|------------|
| everything from `@pwfabric/contracts` | Re-exported |
| `BlockSurfaceRenderer`, `DataBoundSurfaceRenderer`, `BlockRenderer`, `BlockErrorBoundary` | Render a surface and its blocks |
| `createFabric`, `FabricKernel`, `createRegistry`, `createEventBus` | The capability kernel |
| `useSurfaceEvents`, `useSurfaceId`, `useSurfaceConnections`, `useEntitlements` | Hooks for block components |
| binding, forms, entity, connector, routing, SEO, state and cache APIs | Re-exported from their modules |
| `DefaultImageAdapter`, `NextImageAdapter` | Image adapters |

## Declared connectors

`createDeclaredConnector` builds an `EntityConnector` from a connector atom's
declaration (see `@pwfabric/contracts`): the runtime knows how to turn the declared
facts into requests, never which API they are for. A query is put to the API
whole where the declaration maps it, and applied in the browser (with a
development warning) where it does not; pictures are fetched with the
connection's token and bound as `blob:` URLs; files and picture columns are
uploaded as declared; 429 and 503 answers are retried after `Retry-After`.

A declaration reads **one object** with `read.item` (an endpoint such as `/me`
answers an object, not a list), and the connector it builds can **download a
file** (`download(path)`: `GET` on the declared host with the connection's
bearer token, kept as a blob and named by `Content-Disposition`; a path that
leaves the declared host is refused before any request). The renderer's
`download` action calls it and saves the blob. Two connections may serve one
entity type: a source names its connection, and the second connection to bind a
type holds `<connection>::<type>` (`entityKeyFor`).

## Following the address from a block

When the runtime changes the page's address (a link it follows, a route change, `popstate`), it dispatches one `pw-locationchange` event on `window`; `event.detail.href` is the new `location.href`. A block listens for it instead of patching `history.pushState`:

```js
window.addEventListener('pw-locationchange', (e) => read(e.detail.href))
```

Nothing is dispatched on a server, and the runtime never replaces the global `history` methods. An address changed by the page's own code, outside the runtime, is not announced.

## The runtime contract a pack binds to

A pack states what it needs from the engine in `pwpack.json` as `runtime`: the
runtime contract, `"4"` (the major) or `"4.2"` (the major and the lowest minor
with a feature the pack uses, such as `{entityType}` in upload paths or the
`pw-locationchange` event). The contract is the block, receipt, connector and
runtime API surface a pack relies on. It is the `MAJOR.MINOR` of this package,
exposed by `@pwfabric/contracts` as `RUNTIME_CONTRACT`; a change to the command
line or the pack library alone does not move it.

A pack runs when the majors are equal and this package's minor is at least the
pack's (`isRuntimeCompatible(packRuntime, engineRuntime)`); `"runtime": "4"` is
met by every 4.x, `"runtime": "4.2"` by 4.2 and later. `pwf validate` and
`pwf build` refuse a pack that is not met (`RUNTIME_CONTRACT_EXCLUDED`). A
pack with no `runtime` is still judged by its `engines.pwfabric` range, and
`pwf validate` warns (`RUNTIME_NOT_DECLARED`) that `runtime` replaces it; with
both, `runtime` decides and `engines` is ignored.

## Entry points

| Import | Contents |
|--------|----------|
| `@pwfabric/runtime` | Everything above |
| `@pwfabric/runtime/adapters` | Image adapters (`DefaultImageAdapter`, `NextImageAdapter`) |
| `@pwfabric/runtime/capability` | The platform capability catalogue and lookups |
| `@pwfabric/runtime/blocks` | Block registry, component types, composition rules |
| `@pwfabric/runtime/auth` | Auth providers (`createAuthProvider`, `ApiKeyAuthProvider`) |
| `@pwfabric/runtime/data` | `DataService`, `createDataService` and the data capability provider |
| `@pwfabric/runtime/schemas` | The zod schemas of the runtime, for tooling; the other entry points export no zod value |
| `@pwfabric/runtime/blocks/*` | One module of `blocks/`, e.g. `@pwfabric/runtime/blocks/hooks` |
| `@pwfabric/runtime/render/*` | One module of `render/`, e.g. `@pwfabric/runtime/render/renderer` |

## Licence

Business Source License 1.1 — see `LICENSE`. Source-available, not open source: anyone may read it, change it, redistribute it and use it outside production (evaluation, development, testing). In production, the community grant covers an individual acting for themselves, for non-commercial purposes (personal projects, learning, hobby); production use by or for a business or other organisation, for a client or an employer, or for a commercial purpose, needs a commercial licence. Offering PWFabric itself as a service is not permitted under the grant. Each version becomes Apache-2.0 on the Change Date in `LICENSE`. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
