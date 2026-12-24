---
status: draft
formatVersion: "1.0"
---

# The block module

A block atom's code (`component.tsx`, or a precompiled `bundle.mjs`, beside its
[manifest](block-manifest.md)) compiles to one ES module per block type, listed
in `blocks/manifest.json` ([envelope §5](envelope.md#5-blocksmanifestjson)).
This document specifies what that module exports and how a renderer drives it.
Since engine 5.0 a block need not be a React component: it may draw into a DOM
element it is handed, with the DOM or with any library it may import
([pwapp-format §3](pwapp-format.md#3-the-import-map-and-shared-modules)).

The reference types are `BlockMount`, `BlockFirstFrame`, `BlockMountContext`
and `MountedBlock` (`@pwfabric/contracts`, `block-module.ts`).

**Why draft.** The `mount` module is new in engine 5.0. How a container's
children reach the first frame (§4) is the part still moving.

## 1. Exports

A compiled block module exports these names. A producer derives them from the
source; an author writes either a React component or `mount`, never both.

| Export | React block | `mount` block |
|---|---|---|
| `Component` | the component (a default export in source is named `Component`) | `null` |
| `mount` | `null` | `mount(el, props, ctx)` (§2) |
| `html` | absent | optional `html(props, ctx)`: the first frame (§4) |
| `sizing` | a static on `Component`, as before 5.0 | optional, as for a React block |
| `definition` | the block's definition, when the source exports one | the same |

A module is a `mount` block when `mount` is a function and `Component` is not.
A module that is neither is not a block. Since engine 5.0 a renderer reads no
other name: a prebuilt module that exports only `default`, `component` or
`render` is not a block.

`sizing` is `'intrinsic'`, `'fill'`, or a function of the props that returns
one of them or nothing; it is read per placement. A throw or an unknown word
counts as no declaration.

## 2. `mount`

```js
export function mount(el, props, ctx) {
  el.textContent = ctx.word('ui.greeting')
  return { update(next, ctx) { /* … */ }, unmount() { /* … */ } }
}
```

The renderer gives each placement one element of its own (`el`, a `div` with
`data-block-id` and `data-pw-mount`) and calls `mount` once that element is on
the page. From then on the element and everything inside it are the block's:
the renderer never writes inside it, except at the place the block names for
its children (§3).

`props` are the placement's props, applied as
[block-manifest, applying props](block-manifest.md#applying-props) says.

`mount` MAY return a `MountedBlock`:

| Member | Called when |
|---|---|
| `update(props, ctx)` | The placement's props change. Absent: the renderer unmounts the block, empties `el`, and calls `mount` again. |
| `unmount()` | The block leaves the page. `ctx.signal` is aborted first. |

A throw from `mount`, `update` or `unmount` is reported on the console and
affects that block only.

### 2.1 The context

| Member | Meaning |
|---|---|
| `blockId` | The placement's id (the `data-block-id` of `el`). |
| `blockType` | The block type as placed. |
| `locale` | The page's locale (BCP 47), when the app has one. |
| `interactive` | `false` in an editor or preview that draws the page inert: the block MUST NOT navigate, write data or run side effects. |
| `word(id, vars?)` | The app's word for a `ui.*` message id, `{placeholders}` filled from `vars`; `''` when the app sets none ([block-manifest, words](block-manifest.md#words-a-block-draws)). |
| `emit(type, payload?)` | Sends an event to the page's behaviors ([data-protocol §1](data-protocol.md)). `type` is `<namespace>:<name>` ([block-manifest, events](block-manifest.md#events)); any other form is dropped and said once on the console. A payload that carries `action` (one surface action) runs it. |
| `perform(action)` | Since engine 5.0.1, optional (absent where the page has no dispatcher). Runs one surface action as a payload `action` would ([data-protocol §1.2](data-protocol.md), way 3) — as written, no expression in it resolved — but without an event, so no behavior runs, and returns a promise of how it ended: for a `write`, `{ ok: true, record }` (the record the source returned, with its `id`) once its status keys, its `onSuccess` and the refetch of the page's sources ran, or `{ ok: false, reason, fields, detail }` with the reason code of [data-protocol §4.2](data-protocol.md#42-statuskeys); for any other action `{ ok: true }` once it ran. A value that is not one surface action, or any action on a page drawn inert, gives `{ ok: false, reason: "refused" }`. It never rejects. |
| `signal` | An `AbortSignal` aborted when the block leaves the page: listeners, timers and requests follow it. |
| `placeChildren(el)` | Where the renderer draws the block's child blocks (§3). |

The members are read when called: `word` and `locale` follow the app's current
words and locale.

## 3. Leaves and containers

A block whose manifest says `definition.canHaveChildren: false` is a leaf: it
never calls `placeChildren`, and its children, if a receipt gives any, are not
drawn.

A container calls `ctx.placeChildren(slot)` with an element inside `el`. The
renderer draws the placement's child blocks into `slot` and keeps them there.
The block MUST keep `slot` on the page and MUST NOT replace it or rewrite its
content (its library included). A later call moves the children; `null` takes
them out. A call after `ctx.signal` is aborted does nothing.

A container lays its children out itself (5.3): the renderer gives a child's
wrapper no column span of the page's grid unless the receipt writes
`layout.span` for it, so a container's own CSS grid places its children as it
means to.

On a page change in a layout, the layout's blocks live on and the page's own
blocks mount fresh, as the page's state starts fresh (5.3): a block is not
given `update()` across pages because it has the same id in the same place.
A change of the address's query alone keeps the page, and its blocks.

## 4. The first frame

A static first paint ([pwapp-format §2.5](pwapp-format.md#25-static-first-paint))
draws a `mount` block by calling `html(props, ctx)` and writing the string it
returns inside the block's element. `html` runs without a DOM, possibly on the
build machine: plain string work only, the same output for the same props. It
MUST NOT call `emit` or `placeChildren`; its `ctx.signal` never aborts. A
block without `html`, or whose `html` throws, has an empty first frame. The
renderer keeps that markup until `mount` runs on the same element, which may
adopt it or replace it.

The HTML is the block's own code, trusted as a React block's JSX is; a block
of a pack the build operator does not trust never reaches it
([hosting-security §7](hosting-security.md#7-which-code-runs)).

A container's `html` MAY write one empty `<pw-children></pw-children>` where
its children go. The first frame then holds the children's own first frames
inside that element, and when the block calls `placeChildren` with it the
renderer replaces them with the live children. A container whose `html` names
no such place has no children in the first frame.

## 5. React blocks

A React block's `Component` receives `{ block, props, context, children }`;
its rules are those of
[block-manifest, rules beyond the schema](block-manifest.md#rules-beyond-the-schema).
A `mount` block's `ctx` has no `appHref`: a `href` or `*Href` prop arrives
rewritten for the router as for a React block, but a link the block builds
itself from other text is not rewritten.

## Conformance

In the engine repository, the runtime's tests mount, update and unmount a
`mount` block, check that `emit` reaches a behavior and that children are
drawn into the element `placeChildren` names, and render a container's first
frame on a server with its children in place.
