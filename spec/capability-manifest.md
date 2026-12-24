---
status: stable
formatVersion: "1.0"
---

# The capability manifest

A **capability** is a pack atom an app calls: its atom is
`atoms/capabilities/<name>/handler.ts` with a `manifest.json` beside it, and its
id is `capability.<name>`. What the module offers an app (`namespace`,
`helpers`, `actions`) is in [capability-module](capability-module.md). The manifest tells a host what the capability is and,
in `config`, which settings a page may give it — as data, so a host can draw a
settings form and validate a page's binding without loading the handler.

Schema: [`schemas/capability-manifest.schema.json`](schemas/capability-manifest.schema.json)
(generated from the reference schema `AtomFileManifestSchema`, narrowed to
`kind: "capability"`).

**Why stable.** The shape is the same closed manifest blocks use, with one
kind-specific member (`config`) whose schema is closed as well; every
first-party capability manifest validates against it.

## Example

```json
{
  "id": "capability.booking",
  "kind": "capability",
  "version": "1.0.0",
  "name": "Booking",
  "state": "stable",
  "knowledge": {
    "purpose": "Free slots of a calendar and booking one of them",
    "useCases": ["An appointment form that offers only free times"],
    "composesWith": ["form.form", "control.select"],
    "antiPatterns": ["Holding the calendar's data in the page"]
  }
}
```

A capability whose host reads settings declares them in `config`
(informative, `examples/capability-manifest/valid/with-config.json`):

```json
"config": {
  "fields": [
    { "key": "slotMinutes", "type": "number", "required": false, "defaultValue": 30,
      "label": "Slot length (minutes)", "constraints": { "min": 5, "max": 240 } }
  ]
}
```

## Members

All members of the [block manifest](block-manifest.md#members) apply, with:

- `id` is `capability.<name>`, where `<name>` is the folder below
  `atoms/capabilities/`.
- `kind` is `"capability"`.
- `category` and `definition` are absent.
- `config` (OPTIONAL) — the capability's settings, `{ fields: ConfigField[] }`.

### `config.fields[]`

| Member | Type | Required | Meaning |
|---|---|---|---|
| `key` | non-empty string | yes | The setting's key in the page's binding `config`. |
| `type` | `string` · `number` · `boolean` · `select` · `multi-select` · `url` · `email` · `json` | yes | Value type. |
| `required` | boolean | yes | Whether a binding must set it. |
| `label` | non-empty string | yes | Form label. |
| `defaultValue` | any | no | Applied when a binding leaves it unset. |
| `description`, `group` | string | no | Help text; form section. |
| `order` | number | no | Position within the group. |
| `sensitive` | boolean | no | A host MUST NOT echo the value back to a client that did not write it. |
| `options` | `{ value, label, description? }[]` | no | Choices for `select` / `multi-select`. |
| `constraints` | `{ min?, max?, pattern?, patternMessage? }` | no | `min`/`max` bound numbers (and lengths for strings); `pattern` is a regular expression a string value must match. |

Every object in `config` is closed.

## Capability atoms and the engine's own services

A capability atom is called by its `namespace` (`{{iban.format(x)}}`,
`"capability": "iban"`; see [capability-module](capability-module.md)). The
services the engine itself provides are not atoms: a page configures them in
its `capabilities` list (see [receipt](receipt.md)) as `platform/persistence`
(data sources, state, behaviours — see [data-protocol](data-protocol.md)) and
`platform/entities` (record CRUD and form bindings). Readers MUST also accept
the short form (`persistence` for `platform/persistence`).

## Rules beyond the schema

- `id` MUST equal `capability.<folder name>`.
- Keys in `config.fields` MUST be unique.
- `defaultValue`, when present, MUST be a valid value of `type` and satisfy
  `constraints`.
- The validation and default-application *logic* of a capability lives in its
  handler; the manifest carries only the data projection. A host MAY validate a
  binding against `config` alone, and MUST NOT require the handler to do so.

## Conformance

- `examples/capability-manifest/{valid,invalid}/*.json`, checked against the
  JSON Schema and the reference schema.
