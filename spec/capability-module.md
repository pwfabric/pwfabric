# Capability module

**Status: draft. Since engine 5.0.**

A capability is a pack atom with no view of its own: functions an app calls.
It offers **helpers**, called in an expression, and **actions**, run by a
behavior or a block's action. A pack whose purpose is such functions is a
`capabilities` pack ([pwpack-format](pwpack-format.md), `category`).

## 1. Files

```
atoms/capabilities/<name>/handler.ts     the module
atoms/capabilities/<name>/manifest.json  what it offers
```

The atom's id is `capability.<name>`.

## 2. Manifest

| Member | Type | Required | Meaning |
|---|---|---|---|
| `namespace` | `^[a-z][a-z0-9_]{0,31}$` | yes | What an app writes before the dot: `{{iban.format(x)}}`, `"capability": "iban"`. Unique among the app and the packs it pins. |
| `helpers` | `{ name, description }[]` | one of the two | The helpers the module exports. |
| `actions` | `{ name, description, input? }[]` | one of the two | The actions the module exports; `input` is an optional JSON Schema of their input. |

A name is `^[a-z][A-Za-z0-9_]{0,63}$`, unique within the capability. A
capability atom without `namespace` is the 4.x declaration form: no app can
call it (`CAPABILITY_NOT_CALLABLE`, warning). Other faults are
`CAPABILITY_INVALID` (error).

## 3. Module

```ts
export const helpers = {
  format: (iban: unknown) => String(iban ?? '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim(),
}
export const actions = {
  validate: async (input, ctx) => ({ ok: /^TR\d{24}$/.test(String(input.iban ?? '').replace(/\s+/g, '')) }),
}
```

- **Helpers** are synchronous and pure: they run while a page is drawn, the
  static first paint included, with no DOM, no network and no state. They
  are called as `<namespace>.<helper>(…)` in any expression. A page's own
  name (a source, a state key) wins over a namespace of the same name.
- **Actions** take a JSON object and a context (`signal`, aborted when the page
  goes; `locale`; `interactive`, false on an inert page) and return a JSON
  value or a promise of one. Only JSON reaches the page.

## 4. How a build ships it

A build compiles every capability atom of the app and its pinned packs and
ships the ones the app uses — an expression that calls `<namespace>.<name>(`
or an action naming the namespace, anywhere in `app/` — as
`capabilities/<namespace>.<hash>.mjs`, listed in `capabilities/manifest.json`:

```json
[{ "namespace": "iban", "moduleUrl": "capabilities/iban.1a2b3c4d.mjs", "integrity": "<sha256 hex>",
   "helpers": ["format"], "actions": ["validate"], "execution": { "mode": "trusted", "profile": "native" } }]
```

Each module carries its integrity and the build's execution decision, as a
block module does ([hosting-security §7](hosting-security.md#7-which-code-runs)).
The page verifies a module's bytes before evaluating it, loads the modules
before the first page is drawn, and the boot script's `manifestLocks` lock
the manifest. A capability of a pack drawn from its `view/1` data is not
shipped (`EXECUTION_BLOCKED`). Build codes are in
[pwpack-format](pwpack-format.md#codes).
