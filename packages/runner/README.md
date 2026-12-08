# @pwfabric/runner

The pwapp runner: a browser ES module that runs a built pwapp. It loads the
pwpack envelope, routes pages (hash or path), assembles navigation, and runs
the sign-in bridge, on top of the `@pwfabric/embed` renderer. `pwf build`
copies it into every app's `assets/runner.js`; you rarely import it yourself.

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

## Main exports

| Export | What it is |
|--------|------------|
| `runApp` | Boot a pwapp |
| `createRouter`, `resolveRouterMode` | The hash/path router |
| `createAuthBridge`, `bootSession`, `mountSignInGate`, `createAccountController` | Sign-in and session |
| `assembleNav`, `assembleFooter`, `composeTitle`, `renderNotFound` | Page assembly |
| `sessionDataCache`, `buildEntityFacade` | Data access |
| `THEME_PRESETS`, `RUNNER_MESSAGES`, `runnerMessages` | Theme presets; the runner's message ids and their neutral fallbacks (the app's `messages` win) |

## Entry points

| Import | Contents |
|--------|----------|
| `@pwfabric/runner` | The bundled browser module `dist/runner.js` (the only entry point) |

## Licence

Business Source License 1.1 — see `LICENSE`. Source-available, not open source: anyone may read it, change it, redistribute it and use it outside production (evaluation, development, testing). In production, the community grant covers an individual acting for themselves, for non-commercial purposes (personal projects, learning, hobby); production use by or for a business or other organisation, for a client or an employer, or for a commercial purpose, needs a commercial licence. Offering PWFabric itself as a service is not permitted under the grant. Each version becomes Apache-2.0 on the Change Date in `LICENSE`. See [licensing](https://pwfabric.com/licence).

Part of [PWFabric](https://pwfabric.com) — the engine that renders an app. Source: [github.com/pwfabric/pwfabric](https://github.com/pwfabric/pwfabric).
