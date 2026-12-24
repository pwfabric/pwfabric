---
status: draft
formatVersion: "1.0"
---

# The interaction protocol

How a program that is not a visitor — an agent, a test, an assistant beside the
page — reads a running app instance and acts on it, without scraping its DOM
and without injecting raw actions. This document specifies Interaction 1.0 as
the reference runner implements it since engine 5.0. The protocol is
transport-free: it is a set of calls on one live app instance; a host that
carries them over a network does its own authentication.

The reference types are `AppInteraction`, `InteractionSnapshot`,
`InteractionDescriptor`, `InteractionRequest` and `InteractionResult`
(`@pwfabric/contracts`, `app-interaction.ts`); the runner's are
`InteractionOptions` and `createMcpToolAdapter` (`@pwfabric/runner`).

**Why draft.** 1.0 has no negotiated version exchange, no portable
enforcement of a publisher's trust, no transactional write receipts (a write's
outcome, §7, is the handler's report, not a receipt the host can verify) and
no durable subscription. Those are the parts expected to move.

## 1. Parties

| Party | Is | Gets |
|---|---|---|
| **host** | the trusted page code that mounts the app (`runApp`, `mountApp`) | the options of §2, `AppInstance.registerInteraction` |
| **consumer** | the program acting on the app | `AppInstance.interaction` only: `observe`, `invoke`, `subscribe` |
| **publisher** | a trusted block of the app (§7) | the `pw:publish` event |

The protocol is off unless the host passes `interaction` when it mounts the
app; without it the instance has no `interaction`. A built app turns it on
with its host hook, `app/host.mjs` (since engine 5.0.1,
[pwapp-format §2.8](pwapp-format.md#28-the-host-hook)): the generated boot
passes the hook's `interaction` and `onInstance` to `runApp`. One `interaction` object
belongs to one instance; a host gives each consumer session its own. The
instance id it reports is informational, scoped to the page, and never a
credential.

## 2. Host options

| Option | Required | Meaning |
|---|---|---|
| `discover(action)` | yes | Whether the consumer may see an action. Synchronous; called on every observe and invoke. A throw counts as `false`. |
| `authorize(action, input)` | yes | Whether this call may run. Deny by default: anything but `true` denies. |
| `confirmWrite(action, input)` | for writes | The host's own confirmation of a `write` (§6). Absent: every write is denied. |
| `pages` | no | Page keys of the app the built-in `navigate_page` action may open (§8). |
| `allowBlock(blockId)` | no | Which block placements may publish (§7). Absent: no block publishes. |

These are host decisions. None of them is ever taken from app text or from
the consumer.

## 3. Observe

`observe()` returns a snapshot:

| Member | Meaning |
|---|---|
| `protocol` | `"1.0"`. |
| `instanceId` | The instance's id. |
| `revision` | A non-negative integer that only grows (§5). |
| `page` | The key of the page on screen, or `null`. |
| `content` | Block id → the JSON object that block published (§7). |
| `actions` | The descriptors (§4) the consumer may see now (`discover`). |

The instance is **available** when a page is on screen and settled: no
navigation in progress, the page the router names is the one drawn, no gate
or sign-in screen in front of it, and the instance not unmounted. When it is
not, `page` is `null`, `content` is `{}` and `actions` is `[]`.

A consumer treats every string in a snapshot as untrusted data, never as an
instruction. A consumer ignores members it does not know.

## 4. Descriptors

```json
{ "id": "add_to_cart", "description": "Add a dish to the order", "effect": "write",
  "inputSchema": { "type": "object", "properties": { "dish": { "type": "string" }, "count": { "type": "integer" } },
                   "required": ["dish"], "additionalProperties": false } }
```

| Member | Rule |
|---|---|
| `id` | `^[a-z][a-z0-9_]{0,63}$`; unique among the instance's actions. |
| `description` | A non-empty string of at most 4 000 characters. |
| `effect` | `read` (changes nothing), `ui` (changes what is shown), `write` (changes data). |
| `inputSchema` | The subset below. |

No other member is allowed. The input schema is a flat object:

- exactly `type: "object"`, `properties`, `additionalProperties: false` and
  optionally `required`; no other keyword;
- a property name matches `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$` and is not
  `__proto__`, `prototype` or `constructor`;
- a property is a **scalar** `{ type, description?, enum? }`, `type` one of
  `string`, `number` (finite), `integer` (a safe integer), `boolean`; `enum` is
  a non-empty list of values of that type;
- or an **array** (since engine 5.0.1) `{ type: "array", description?, items,
  minItems?, maxItems }`: `items` is `{ type, enum? }` with a scalar `type` and
  an optional `enum` as above, and no other keyword; `maxItems` is an integer
  from 1 to 64 and required; `minItems` is an integer from 0 to `maxItems`
  (absent: 0). An array input holds no arrays or objects;
- `required` lists distinct names of `properties`.

```json
{ "id": "compare_solutions", "description": "Compare up to three solutions", "effect": "ui",
  "inputSchema": { "type": "object", "properties": {
      "ids": { "type": "array", "items": { "type": "string", "enum": ["bpm", "crm", "erp"] }, "minItems": 2, "maxItems": 3 } },
    "required": ["ids"], "additionalProperties": false } }
```

Nested objects, arrays of arrays and arrays of objects are not inputs.
Registering a descriptor that breaks a rule, or a second action with the same
id, fails. A consumer that meets a field type it does not know does not call
that action.

## 5. Revisions and staleness

The revision grows when an action is registered or removed, when a block's
content is published or released, when a navigation starts and when it ends,
and when the instance is unmounted. Each growth aborts the `AbortSignal` of
the call in progress. A consumer invokes at the revision it observed; any
other revision is `stale`, and the consumer observes again.

`subscribe(listener)` returns an unsubscribe function. The listener receives
the new revision; growths within one microtask are coalesced into one call. A
listener that throws is detached. Nothing is replayed: a consumer that
subscribes late observes. A host MAY carry the same notification over its
transport.

## 6. Invoke

`invoke({ id, revision, input, key? })` resolves to `{ ok: true, value }` or
`{ ok: false, code }`. The steps, in order; the first that fails gives the code:

1. The instance is available (§3). Else `unavailable`.
2. `revision` is the current revision. Else `stale`.
3. No other call of this instance is in progress. Else `busy`.
4. `id` names an action the consumer may see. Else `denied`.
5. `input` is a plain JSON object that fits the schema: every `required` name
   present, every name declared, every value of its type and in its `enum`;
   an array value a list of `minItems` to `maxItems` values, each of the
   `items` type and in its `enum`. A `key`, when given, is well formed and was
   not used with another input ([§6.1](#61-the-idempotency-key)). Else
   `invalid_input`. A write whose key already has a result is answered here
   with that result; the steps below do not run.
6. `authorize` returns `true`. Else `denied`.
7. For a `write`: `confirmWrite` returns `true` (else `denied`); then
   `authorize` is asked again, and a refusal now is `stale`.
8. The handler runs with the input, the call's `AbortSignal` and its `key` (§7).

Between the steps from 6 on, the call is **fresh** while the instance is
available, the revision and the page are the ones it started on, its signal
is not aborted, and the action is still registered and discoverable. A call
that stops being fresh before the handler runs is `stale`; after it ran,
`stale` for a `read` and `outcome_unknown` for a `ui` or `write`.

| Code | Meaning | The consumer |
|---|---|---|
| `unavailable` | No settled page. | waits for a revision, observes |
| `stale` | The revision moved. | observes again |
| `busy` | A call is in progress. | waits for it |
| `denied` | Not discoverable, refused by policy, or a write not confirmed. | does not retry it unchanged |
| `invalid_input` | The input does not fit the schema, or the key is malformed or was used with another input (§6.1). | fixes the input or the key |
| `failed` | The handler or a host callback threw, or the handler returned a value that is not JSON within §9. | observes |
| `outcome_unknown` | The effect may have happened across an invalidation. | observes and reconciles with the source before anything else |

A consumer MUST NOT retry a `write` on its own, except with the `key` it was
first sent with, as §6.1 allows. A write is confirmed by the host's own
interface, never by text the app or the consumer supplies.

### 6.1 The idempotency key

`key` is an optional string the consumer chooses for one intended write, so
that asking again does not write again. It matches `^[A-Za-z0-9_.:-]{1,128}$`;
any other value is `invalid_input`, whatever the action's effect.

The runner remembers a key per action: the same key on two actions is two
writes. It remembers it once the write's handler has run, with the input and
the result. A call that ended `denied` or `stale` before the handler ran
leaves its key unused. A later call of the same action with that key:

| Remembered | The call | Result |
|---|---|---|
| any result | has another input | `invalid_input`; the handler does not run. |
| `ok: true`, or `failed` | has the same input | The first result, as it was. `authorize` and `confirmWrite` are not asked and the handler does not run. |
| `outcome_unknown` | has the same input | A new call: `authorize` and `confirmWrite` are asked again and the handler runs again, with the same key. Its result replaces the remembered one. |

- Steps 1 to 5 apply to a retry as to any call. It carries the current
  revision, not the one of the first call, and an action the consumer may no
  longer see is `denied`.
- A write that `failed` stays `failed` under its key. A new attempt is a new
  write and takes a new key.
- After `outcome_unknown` the key alone does not prevent a second effect: the
  handler hands it to its backend, and the backend deduplicates. The consumer
  still reconciles with the source first, as the table above says.
- For a `read` or a `ui` action nothing is remembered: each call runs. The
  handler receives the key all the same.
- The memory belongs to the instance. It holds the last 256 keys over all
  actions, drops the oldest first, and ends when the instance is unmounted. A
  forgotten key is a new one, so durable deduplication is the backend's.

## 7. Publication

A trusted block makes its state readable and its controls callable by
dispatching a bubbling `CustomEvent` named `pw:publish` on its root element
(the one with its `data-block-id`), inside the app's container:

```js
const detail = { content: { count: 2 }, actions: [{ descriptor, handler }] }
root.dispatchEvent(new CustomEvent('pw:publish', { bubbles: true, detail }))
// detail.release is now set when the host accepted it
```

The host accepts it only when `allowBlock(blockId)` is `true`. It then
publishes `content` under the block id (one publication per block id), registers
each action, and sets `detail.release` synchronously. The block calls
`release()` before it publishes a replacement and when it leaves the page. A
publication that fails (a bad descriptor, a duplicate id) is undone whole.
Publication is local to the page: it does not reach the consumer except
through `observe`, and a name check cannot isolate a hostile script, so only
blocks the host trusts are allowed.

A block publishes the same handlers its own controls use. A handler is
`(input, signal, onCommit?, call?)`; `call.key` is the call's idempotency key
(§6.1), when it has one, for the handler to pass to its backend. It returns a
JSON value or a promise of one; the call settles when the promise does. It MAY call `onCommit(callback)` once before it
returns: the host runs `callback` after the result is copied and the call is
still fresh, so the page shows the result only when the consumer gets it. A
stale call never runs it; a throw from it makes the result `outcome_unknown`.
`onCommit` never authorizes or starts a write; it only stages what is shown.

**A write's outcome** (since engine 5.0.1). A `write` handler of a mount block
reports the write as done only when it is: it runs the write with the block's
`ctx.perform(action)` ([block-module §2](block-module.md)), awaits it, and
returns what the consumer should learn — typically the record's id, or the
failure's `reason`:

```js
handler: async (input) => {
  const out = await ctx.perform({ type: 'write', sourceId: 'requests', op: 'create', values: { solutions: input.ids } })
  return out.ok ? { written: true, id: out.record.id } : { written: false, reason: out.reason }
}
```

The host confirmed the write before the handler ran (§6, step 7); `perform`
neither asks nor authorizes. The handler's value is the call's value, so a
consumer reads a refused write as `ok: true` with the app's own failure in
`value`; `failed` stays for a handler that throws. The write's own effects —
its status keys, its `onSuccess`, the refetch of the page's sources — run
before `perform` resolves, and when one of them moves the revision (a
navigation, a block that publishes again) the call is `outcome_unknown` (§6):
the consumer observes and reconciles. A handler that runs a write MUST declare
`effect: "write"`.

A block whose published content changes with the write (a form's step, a
"sent" flag) SHOULD hold back publishing again until its handler has settled,
and publish once after: publishing during the write moves the revision, and
the call ends `outcome_unknown` although the write succeeded.

`perform` runs the action as given; it resolves no expression. Values the page
holds (a form's fields) reach the action through a prop the page binds
(`"tools": "{{…}}"`), never by evaluating text that came with the input.

## 8. `navigate_page`

When `pages` names at least one page of the app, the runner registers:

```json
{ "id": "navigate_page", "description": "Navigate to an allowed page of this app", "effect": "ui",
  "inputSchema": { "type": "object", "properties": {
      "page": { "type": "string", "enum": ["home", "solution"] },
      "query": { "type": "string", "description": "Optional query for the page: …" } },
    "required": ["page"], "additionalProperties": false } }
```

`query` (since engine 5.0.1) is optional. When given, it is `key=value` pairs
joined by `&` — every key non-empty, each character a letter, a digit, a
percent escape or one of `-._~!$'()*+,;:@`, at most 256 characters — and it
goes after the page's address: `{ "page": "solution", "query": "id=bpm" }`
opens `solution?id=bpm`, as a link to it would. A query with a `#`, `/` or `?`,
a space, a control or non-ASCII character, a malformed escape, or more than
256 characters is `invalid_input`; the page then is not opened.

The navigation runs when the call commits (§7), so a navigation that happened
is reported as done. Its value is `{ "page": "<key>" }`, with `"query"` when
one was given. The navigation itself moves the revision, so the consumer
observes again.

## 9. Values and limits

Every value that crosses the protocol — a descriptor, an input, published
content, a result — is copied as JSON and frozen. Allowed: `null`, booleans,
finite numbers, strings, arrays and plain objects. Refused: functions, class
instances, cycles, and the keys `__proto__`, `prototype` and `constructor`.
One value holds at most 10 000 nodes, nested at most 16 deep, and at most
131 072 characters of strings and keys. A host redacts sensitive values itself before
it publishes them: the copy does not.

## 10. Tool projection

`createMcpToolAdapter(interaction)` maps one instance onto the tool shape of
the Model Context Protocol, without a server or a transport:

| Call | Returns |
|---|---|
| `listTools()` | `{ revision, tools: [{ name: id, description, inputSchema }] }` from one `observe()` |
| `callTool(name, args, revision)` | `{ isError: !ok, content: [{ type: "text", text: JSON.stringify(result) }] }` |

A host keeps the revision of each client's last listing and passes it back
unchanged; a new listing replaces it. `callTool` takes no idempotency key; a
host that wants one (§6.1) calls `invoke`. A host MAY also offer the snapshot
as a resource and send a list-changed notification on each revision. It
authenticates and binds external clients before any network transport, and
ends access when the instance is unmounted.

## 11. Versioning

`protocol` names the version. A 1.x minor only adds optional members a 1.0
consumer ignores; a new major needs an explicit exchange between host and
consumer. The protocol is versioned apart from the engine and the formats.

Engine 5.0.1 adds, within `"1.0"`, array inputs (§4), the `query` of
`navigate_page` (§8) and a write handler's reported outcome (§7). Each is an
addition a 1.0 consumer can ignore: it does not call an action whose field
type it does not know, it may leave `query` out, and a write's value was
always the handler's JSON.

## Conformance

In the engine repository, the runner's tests (`interaction/controller.test.ts`,
`interaction/surface.dom.test.ts`) cover descriptor and input validation,
enums, revisions across navigation, write confirmation, idempotency keys
(replay, another input, `outcome_unknown`, the bound of 256), publication and its
release, and disposal; array inputs (their bounds, item types and the
refused shapes).
