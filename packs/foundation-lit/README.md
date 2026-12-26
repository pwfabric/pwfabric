# Foundation (Lit)

A slice of [foundation](../foundation)'s blocks drawn with Lit's templates
(`lit-html`) instead of React: each block is a framework-neutral `mount`
block (PWFabric 5.0, contracts `block-module.ts`). Same block names, props,
defaults, words, events, look tokens and accessibility as foundation's, so a
receipt written for foundation draws the same with these.

| Area | Blocks |
|---|---|
| layout | container, grid, section |
| container | card, tabs, accordion |
| text | heading, text, alert |
| control | button, link, badge |
| media | image |
| form | form, input, checkbox, select |
| data | list, progress (bar and ring) |
| overlay | modal |

The pack carries blocks only. An app pins **foundation** too, for its theme,
shells, capabilities and every other block.

## Choosing the Lit blocks: pin order

The blocks keep foundation's atom ids (`control.button`) and names (`button`).
Two pinned packs defining the same exact name are not ambiguous
(`BLOCK_TYPE_AMBIGUOUS` is only for two different blocks sharing a *short*
name): the first pin wins and the other is reported as shadowed
(`BLOCK_TYPE_SHADOWED`, info). So an app lists foundation-lit **before**
foundation in `pwpack.json` (`packs` and `requires`):

```json
"packs": [
  { "id": "@pwpack/foundation-lit", "version": "0.1.2", "hash": "sha256:…" },
  { "id": "@pwpack/foundation", "version": "4.0.0", "hash": "sha256:…" }
]
```

and every `button`, `control.button`, `card`… on its pages (and inside
foundation's shells and patterns) draws with Lit. The engine has no
pack-qualified block type (`@pwpack/foundation-lit/button`), so one page
cannot mix the React and the Lit block of the same name.

## How a block is written

`atoms/lib/lit-kit.ts`: a block writes its view once, `view(k, props, ctx,
state)`. `mount` draws it with Lit (`render`, updated in place); `html()` —
the first frame, drawn with no DOM — writes the same view as escaped markup.
Only `lit-html` and the allowed directives are imported (host-imports.ts).

## What differs from foundation (engine gaps)

A mount block sees only `BlockMountContext`; these React-side inputs have no
equivalent yet, so the Lit blocks do the closest honest thing:

- **No `block.style`** (layer-4 instance styles): a receipt's `style` (minus
  the keys the engine hoists to the wrapper) does not reach the block.
- **No `context.icons`**: the app's own icons are not drawn; the pack's set is.
- **`ctx.emit` goes to `context.onEvent`, not the surface event bus**: the
  page's actions and behaviours run, but bus listeners do not hear it — a
  form wired by `platform/entities` `formBindings` writes nothing.
- **`ctx.emit` always names the block's own id**: the form's secondary
  control clicks as `<id>`, not `<id>-secondary`.
- **One child slot**: tabs draw every panel and hide the inactive ones;
  foundation draws only the active one.
- **No `block.children` / authored props / `viewport`**: grid cannot see a
  child's `layout.span`; a vertical tab strip reads the width itself.
- **First-frame children**: a container's `html()` names their place
  (`<pw-children>`, engine 5.0) and the static paint fills it. Under jsdom
  (a document exists) the engine leaves it empty; the built page has them.
- **The host element** (`<div data-pw-mount>`): the engine's
  `[data-pw-fill] > :not(style)` and `[data-block-wrapper]:empty` rules reach
  the host, not the block; `HOST_CSS` in lit-kit restates them for the block.

## Changes

Newest first.

### Unreleased

- `card`: a click on a positioned, animated or transformed child of a card with `href` opens the card's link, as foundation's `card`.
- `card`: a card with `href` shows its children in the page's first frame. It was drawn empty until the block had loaded.
- `heading` with `accentBar`: a `maxWidth` in `ch` counts the heading's characters, as without the bar.

### 0.1.4

- A long label in the bottom bar stays on one line in Georgia bold too, as foundation's 4.4.1.
- `input`: a text box written with only `stateKey` keeps every letter while the visitor types, as foundation's 4.4.1.

### 0.1.3

- `tabs`: the selected tab is a 3px line and a 600 label weight (tokens `indicatorWidth`, `activeWeight`), and the underlined strip no longer shows a vertical scrollbar, as foundation's 4.4.0 `tabs`.
- Not yet followed from foundation 4.4.0: `accordion`'s `contentFormat`, children and `status`; `modal`'s `trigger: "none"` and its open child list; `form`'s `fieldErrors` and `disabledWhen`. A receipt that sets them draws them with foundation's blocks only.

### 0.1.2

- `form`: the submit button takes the theme's button shadow (`--pw-shadow-button`), as `button` does.
- `form`: `submitSize` (`small`, `medium`, `large`) and `submitFullWidth` give the submit button the size and width choices of `button`. The defaults are the look it had; `large` is at least 56px tall.
- `progress` and `input` declare the words they read (`ui.progress`; `ui.form.pattern`, `.minLength`, `.min`, `.max`, `.step`, `.email`, `.url`, `.badInput`), so `pwf validate` asks for them. Texts to copy are in foundation's README.
- `progress` (bar and ring): the track is a 12% wash of the text ink in place of the border colour, which is near-black in some themes.

All follow foundation 4.3.0.

## Tests

`test/` renders the blocks through the engine's renderer
(`SurfaceRenderer` + `componentFromMount`), never by calling `mount`
directly. `parity-*.dom.test.tsx` draw each receipt with foundation's React
block and with the Lit block and compare the accessible tree and the CSS
variables they read.

```
cd packs && npx vitest run --project foundation-lit
```
