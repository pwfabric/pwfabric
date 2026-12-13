# @pwfabric/embed

> **Deprecated.** From 4.4.0 the code lives in [`@pwfabric/runner`](https://www.npmjs.com/package/@pwfabric/runner).
> This package is a shim that re-exports it, keeps the core version line, and is removed in 5.0.

## Move to `@pwfabric/runner`

```bash
pnpm add @pwfabric/runner react react-dom
```

| Before | After |
|--------|-------|
| `import { renderFat } from '@pwfabric/embed'` | `import { renderFat } from '@pwfabric/runner/embed'` |
| `@pwfabric/embed/embed.js` (the browser bundle) | `@pwfabric/runner/embed.js` |
| `@pwfabric/embed/static.js` (the build's static first paint) | `@pwfabric/runner/static.js` |

Everything the package exported is exported by `@pwfabric/runner/embed`, under the same names. `react` and `react-dom`
(18 or 19) are optional peers of the runner: only `@pwfabric/runner/embed` needs them.

Until 5.0 the old specifiers keep working: `@pwfabric/embed` re-exports `@pwfabric/runner/embed`, and
`@pwfabric/embed/embed.js` and `@pwfabric/embed/static.js` are byte-for-byte copies of the runner's files (they are
classic scripts that define a global and export nothing, so a re-export cannot serve them; a copy serves the same
bytes from the old path to `<script src>`, `<script type="module">` and `require.resolve`).

## Licence

Business Source License 1.1 — see `LICENSE`. Source-available, not open source: anyone may read it, change it, redistribute it and use it outside production (evaluation, development, testing). In production, the community grant covers an individual acting for themselves, for non-commercial purposes (personal projects, learning, hobby); production use by or for a business or other organisation, for a client or an employer, or for a commercial purpose, needs a commercial licence. Offering PWFabric itself as a service is not permitted under the grant. Each version becomes Apache-2.0 on the Change Date in `LICENSE`. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
