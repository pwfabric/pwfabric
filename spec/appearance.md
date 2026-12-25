---
status: stable
formatVersion: "1.0"
---

# Appearance

An app's look is data: a set of design tokens, an optional dark variant, a few
escape hatches, the colour modes the app wears and the contrast it promises.
The renderer turns that data into CSS custom properties (`--pw-*`) on the page
root; blocks read only those properties. This document specifies the
appearance configuration, the token vocabulary, how layers combine, how modes
apply, and the contrast rules a renderer must keep.

Schemas:
[`schemas/appearance.schema.json`](schemas/appearance.schema.json) (the
configuration; generated from the reference schema `AppearanceConfigSchema`)
and [`schemas/appearance.theme.schema.json`](schemas/appearance.theme.schema.json)
(the token set; hand-written from the token vocabulary — see "Differences").

## 1. Where appearance lives

| Place | Shape |
|---|---|
| A page's receipt, `appearance` | `{ config: AppearanceConfig }` |
| The app, `app/definitions/appearance.json` (and the envelope's `appearance.json`) | see [definitions](definitions.md#appearancejson) |
| A `ui-appearance` atom, `atoms/appearance/<theme>/manifest.json` | an atom manifest whose `theme` member is a token set |

Selecting a theme atom copies its tokens into the configuration; nothing is
resolved by reference at render time.

### 1.1 A page's own appearance

A receipt's `appearance` is read in the shapes of the app's `appearance.json`
([definitions](definitions.md#appearancejson)): a configuration, a reference
`{ config }`, or a theme name with overrides `{ use, … }`. A producer resolves
it at build to the whole configuration the page wears:

- **A page that names a theme wears it**: that theme's tokens, light and dark
  (the atom's own `darkTheme`; without one the page is light only, unless
  its mode policy is stated, when the renderer derives the dark variant
  (§4) — the app's dark tokens do not follow the page), with the app's
  other members (`mode`, `styleVariables`, `brand`, …) kept. A page that names
  the theme the app wears gets the app's tokens, overrides included.
- **A page that names none** starts from the app's configuration.
- The page's own members then apply over that: `theme` and `darkTheme` per
  group, an object member per key, anything else replaced.

The served receipt carries the result as `{ config }`; a page that comes out
wearing exactly the app's configuration carries no `appearance`. A theme name
the app and its packs do not carry is an error, as it is for the app
([definitions](definitions.md#appearancejson), `THEME_NOT_FOUND`); no other
theme is drawn in its place. A
runner hands the renderer the page's own appearance when the receipt carries
one, else the app's ([envelope §4](envelope.md#4-per-page)).

## 2. The configuration

| Member | Type | Meaning |
|---|---|---|
| `theme` | token set | The light (base) tokens. |
| `darkTheme` | token set | Dark-variant overrides. Only the tokens set here change; the rest fall back to the resolved light values. When absent or empty, a renderer derives a dark variant only for a stated `mode.policy` of `system` or `dark`; with no stated policy the configuration is light only (§4). |
| `styleVariables` | `{ name: string }` | Extra custom properties outside the token vocabulary. |
| `keyframes` | `{ name: body }` | Page-scoped `@keyframes`; see §5. |
| `extensions` | object | Free-form, for forward compatibility. Readers ignore what they do not know. |
| `mode` | `{ policy?, contrast? }` | Colour-mode policy and contrast level (§4). Closed. |
| `brand` | `{ logo?, favicon? }` | References (URL or path, 1–2048 characters) to the app's logo and favicon. Closed. The logo belongs in the app's shell (its navbar), the favicon is the app icon; neither is a body block. `favicon` is a media file of the app (`media/<file>`, served as `pwpack/media/<file>`), a public file (`public/<path>` or `<path>`, served at the app's root, [pwpack-format §1.4](pwpack-format.md#14-public-files)), or an absolute `https` address, visible ASCII, whose origin joins `img-src` (an `http` icon on an `https` page is mixed content, which the browser blocks) ([pwapp-format §2.1](pwapp-format.md#21-content-security-policy)). A file the app does not have, or any other form, is an error, the same for validating and for building (the reference CLI: `FAVICON_INVALID`, in `pwf validate` and `pwf build`); a document built anyway carries the empty icon. |

Unknown top-level members are allowed and carried.

## 3. Tokens

A token set has ten groups; every group and every token is optional. Values
are CSS values (strings), except `zIndex`, whose values are integers. A value
that could end the rule it is written in (an unmatched quote or bracket, a `;`,
a brace) is left out of the theme stylesheet, and is a warning
(`THEME_VALUE_UNSAFE`); so is such a `styleVariables` entry.

| Group | Tokens | Custom properties |
|---|---|---|
| `colors` | `primary`, `secondary`, `accent`, `background`, `card`, `text`, `textMuted`, `border`, `error`, `success`, `warning`, `info`, `textOnPrimary`, `selected` | `--pw-color-<kebab-name>`. `card` is the container colour's only name; a theme that carries `surface` is invalid. |
| `border` | `radius`, `radiusSmall`, `radiusLarge`, `radiusXl`, `radius2xl`, `radiusFull`, `width`, `style` | `--pw-border-radius{,-sm,-lg,-xl,-2xl,-full}`, `--pw-border-width`, `--pw-border-style` |
| `typography` | `fontFamily`, `headingFontFamily`, `monoFontFamily`, `baseFontSize`, `headingWeight`, `headingLineHeight`, `letterSpacing`, `bodyLineHeight`, `bodyWeight`, `bodyLetterSpacing`, `fontSizeXs`, `fontSizeSm`, `fontSizeLg`, `fontSizeXl`, `fontSize2xl`…`fontSize4xl`, `fontSizeH1`…`fontSizeH5`, `headingWeightH1`…`headingWeightH6`, `headingLineHeightH1`…`headingLineHeightH6` | `--pw-font-*`, `--pw-line-height-*`, `--pw-letter-spacing-*`; per heading level `--pw-font-weight-h1`…`-h6` and `--pw-line-height-h1`…`-h6`, each following `headingWeight` / `headingLineHeight` when unset |
| `spacing` | `base`, `xs`, `sm`, `md`, `lg`, `xl`, `xxl` | `--pw-spacing-base`, `--pw-space-{xs…xxl}` |
| `shadows` | `card`, `button`, `sm`, `md`, `lg`, `xl` | `--pw-shadow-*` |
| `motion` | `durationFast`, `durationNormal`, `durationSlow`, `easing`, `easingBounce` | `--pw-duration-*`, `--pw-easing*` |
| `layout` | `gap`, `padding`, `containerMaxWidth`, `gridGap`, `sectionPaddingY`, `sectionPaddingX` | `--pw-layout-*`, `--pw-space-section-{x,y}` |
| `focus` | `ringColor`, `ringWidth`, `ringOffset` | `--pw-focus-ring-{color,width,offset}` |
| `zIndex` | `sticky`, `nav`, `dropdown`, `drawer`, `modal`, `toast` | `--pw-z-*` |
| `blocks` | `<block>.<token>`: the look tokens the blocks declare (§3.4) | `--pw-<block>-<kebab-token>` |

Beside the groups, a token set MAY carry `fonts`, the app's own font files (§3.3).

A renderer MAY emit derived properties beyond these (for example
`--pw-color-primary-subtle`, `--pw-color-primary-ink`); a pack that depends on
a derived property declares it in its requirements so a host can refuse a pack
it cannot serve. A reader MUST ignore tokens it does not know.

**Block colours.** A block may paint a surface the groups above have no name
for — a code block's surface, header, text, muted text and border. A theme
carries such a colour in `colors` under a camelCase name of letters and digits,
and a renderer emits it as `--pw-color-<kebab-name>`: `codeSurface` →
`--pw-color-code-surface`, likewise `codeHeader`, `codeText`, `codeMuted`,
`codeBorder`. It cascades like any colour (baseline, project, surface) and
`darkTheme.colors` sets its dark value; without one the dark map keeps the
light value. A name that is not camelCase, and a value containing `;`, `{`,
`}`, `<`, `>` or a line break, is not emitted. A property the renderer itself
emits or derives (§3.2) keeps the renderer's value. A block that reads a block
colour names a fallback in its own CSS (`var(--pw-color-code-surface, #0b1020)`).

### 3.2 Derived colour properties

A theme names fills; it does not name every ink that sits on them. The
reference renderer derives these from the `colors` group, and a renderer that
serves first-party packs SHOULD emit them, because their blocks read them. A
page reads them like any other property — `var(--pw-color-on-accent)` in a
block's `style`.

| Property | Emitted when | Value |
|---|---|---|
| `--pw-color-on-accent` | `accent` is set | Ink for text on an `accent` fill, meeting the text line (§4) against it. |
| `--pw-color-on-<status>` | that status colour is set (`error`, `success`, `warning`, `info`) | Ink for text on that status fill. |
| `--pw-color-<status>-ink` | that status colour is set | The status colour adjusted to read as text on `background` and `card`. |
| `--pw-color-text-on-card` | `card` is set | Text ink on a card: the theme's `text` when card and page are on the same lightness side, a contrasting ink when they are not (a white card on a dark page). Always a concrete colour, never a reference. |
| `--pw-color-text-muted-on-card` | `card` is set | Muted text ink on a card, derived the same way. |
| `--pw-color-selected`, `--pw-color-selected-edge`, `--pw-color-on-selected` | `colors.selected` is set — and only then | `selected` as written; its **edge**, the same hue moved to the UI line (§4) against `background` and `card` (an outline or stroke that says "selected" and clears the line even when the fill alone would not); and the ink for text on a `selected` fill, meeting the text line against it. |
| `--pw-color-primary-ink` | `primary` is set | `primary` adjusted to read as text on `card` (on `background` when there is no `card`). |
| `--pw-color-primary-subtle`, `--pw-color-accent-subtle` | `colors` is present | A light tint of the colour toward `background` (selected rows, soft chips). |
| `--pw-color-primary-strong` | `colors` is present | `primary` moved toward `text` (pressed and hover fills). |
| `--pw-color-surface-muted` | `colors` is present | `card` moved slightly toward `text` (a recessed band inside a card). |

A block that draws a selected item reads `var(--pw-color-selected-edge, var(--pw-color-primary))`: a theme that names no `selected` colour draws the primary, as before.

The tint and shade properties are written as `color-mix()` over the role
properties, so they follow a theme that changes the role colour. A derived ink
never moves the fill it sits on; it moves the ink.

### 3.3 Fonts

**Fonts are the app's own files; the format knows no font service.** A
token set's `fonts` lists the families the app ships, each with its files:

```json
"fonts": [
  { "family": "Inter", "fallback": "sans-serif",
    "files": [
      { "src": "media/fonts/inter-latin.woff2", "weight": "100 900", "unicodeRange": "U+0000-00FF, U+2000-206F" },
      { "src": "media/fonts/inter-latin-italic.woff2", "weight": "100 900", "style": "italic" }
    ] }
]
```

| Member | Required | Meaning |
|---|---|---|
| `family` | yes | The family name the typography tokens use (`fontFamily: "Inter, system-ui, sans-serif"`). Each family once. |
| `files[]` | yes, ≥ 1 | One per face: `src` is a media path of the app, `media/fonts/<file>.woff2`; `weight` a CSS weight from 1 to 1000, or a variable font's range written low to high (`"200 800"`, up to `"1 1000"`); `style` `normal` (default) or `italic`; `unicodeRange` the code points the file covers, written as CSS `unicode-range`. |
| `fallback` | no | The generic family (`sans-serif`, `serif`, `monospace`, `system-ui`, `ui-sans-serif`, `ui-serif`, `ui-monospace`, `ui-rounded`, `cursive`, `fantasy`, `math`, `emoji`) drawn until a file arrives and when it cannot be had. Absent: `sans-serif`. |

The files live in the pack's `media/fonts/` ([pwpack-format §1.3](pwpack-format.md#13-media)),
WOFF2 only, at most 500 KB (512 000 bytes) each. A licence text MAY sit
beside them (`media/fonts/OFL.txt`); it is served as it is and needs no
entry in `media/provenance.json`. A file that is
not WOFF2 (by its name or its bytes, which start with `wOF2`), is larger, or
is missing is an error (`FONT_FILE_INVALID`). A family a typography token
names first (`fontFamily`, `headingFontFamily`, `monoFontFamily`) that is
neither a generic family nor in `fonts` is drawn in the stack's next family
— its fallback — and a validator warns (`FONT_FILES_MISSING`: add the files
under `media/fonts/` and list them in `fonts`). How a producer serves them —
`@font-face`, preload, a metric-matched stand-in, the policy — is
[pwapp-format §2.3](pwapp-format.md#23-fonts).

### 3.1 Layers

Tokens resolve in four layers, highest first:

1. a block's own `style`;
2. the block's variant logic;
3. the page's theme — merged per group over the app's (project) theme, which is
   merged per group over the renderer's defaults;
4. the renderer's defaults.

"Per group" means a page that sets `colors.primary` keeps every other colour
from the layer below.

One exception: a layer that sets its own `colors.background` states a new
palette, so the block colours (§3: `heading`, `link`, `codeSurface`, …) of the
layers below do not reach it unless it sets them too. They were chosen for
another ground; a dark heading carried onto a page's own dark ground draws
invisible. Left unset, a block falls back to what the layer's own colours give
(a heading to `text`, a link to the primary's ink). The fourteen named colours
merge as above.

The dark palette is not such a layer for this rule. A block colour the light
palette sets and the dark one does not MUST get a dark value: the reference
renderer moves its lightness onto the dark ground, keeping its place between
the ground and the text (a near-ground surface stays near the ground, an ink
stays an ink) and its hue; a value that is no hex colour is kept as written.
Left without one, a colour a theme adds (`surfaceLow`) had no dark value at
all and every block fell back to its own default in dark mode. A colour the
dark palette sets wins. The same holds for a block's look tokens: a `#hex` colour in
`theme.blocks.<block>.<token>` that `darkTheme.blocks` does not restate is moved
onto the dark ground in the same way (`#218379` becomes `#98e5dd` on the
default dark ground); another literal colour is kept as written, which a
validator warns of (`THEME_BLOCK_TOKEN_NO_DARK`, §3.4).

The reference defaults (informative): primary `#4f46e5`, background `#ffffff`,
card `#f8fafc`, text `#1e293b`, border `#e2e8f0`, radius `0.375rem`, body font
`Inter, system-ui, -apple-system, sans-serif`, base size `1rem`, z-index scale
sticky 50 · nav 100 · dropdown 200 · drawer 300 · modal 400 · toast 500.

### 3.4 Block look tokens

A block declares the look knobs a theme may turn in its manifest
(`definition.tokens`, [block-manifest](block-manifest.md#look-tokens)): a
name, a type, a default and a description. The theme sets them in `blocks`,
by block name and then by token name:

```json
"theme": {
  "blocks": {
    "sidebar": { "rowGap": "4px", "currentInk": "#218379" },
    "table-of-contents": { "titleWeight": "600" }
  }
},
"darkTheme": { "blocks": { "sidebar": { "currentInk": "#51c8b8" } } }
```

- **Name.** A block name is the type a receipt places (kebab-case); a token
  name is camelCase. The renderer emits `--pw-<block>-<kebab-token>`:
  `sidebar.rowGap` → `--pw-sidebar-row-gap`. A name of another form, and a
  value containing `;`, `{`, `}`, `<`, `>` or a line break, is not emitted.
- **Cascade.** `blocks` merges per block and per token through the layers
  (§3.1): a page that sets `sidebar.rowGap` keeps every other sidebar token
  from the layer below.
- **Dark.** A token keeps its light value in the dark scheme unless
  `darkTheme.blocks` restates it.
- **Fallback.** The block reads the property with its declared default as the
  fallback, so a theme that never names a token draws the block as it ships.

**Checking.** A validator judges the app's own themes (its appearance and its
own theme atoms) against the manifests of the blocks the app and its packs
carry. Each finding is a warning: a mis-named knob draws the default, never a
broken page.

| Code | When |
|---|---|
| `THEME_BLOCK_UNKNOWN` | `blocks` names a block the app and its packs do not carry. |
| `THEME_BLOCK_TOKEN_UNKNOWN` | A token the block does not declare. |
| `THEME_BLOCK_TOKEN_TYPE` | A value that is not of the token's type: a `color` (hex, a colour function, a named colour), a `length` (a number with a unit, a percentage, or `calc()` and its kin; a bare `0` is not one — write `0px` — because a length token may sit inside `calc()`, where `0` is a number), a `number`, a `fontWeight` (1–1000 or a weight keyword), or a `lineHeight` (a number, a length or `normal`). A `var()` reference and the CSS-wide keywords (`inherit`, `initial`, `unset`, `revert`) pass every type. |
| `THEME_BLOCK_TOKEN_NO_DARK` | A `color` token set to a literal colour the dark scheme cannot derive (not a `var()`, which follows the scheme, and not a `#hex`, which a producer moves onto the dark ground) in `theme.blocks` and in no `darkTheme.blocks`, while the app may be drawn dark (its effective mode policy, §4, is not `light`). |
| `THEME_APP_UNREACHED` | The app names a theme, and every page names its own in `appearance`, so the app's theme is never drawn. |
| `THEME_LITERAL_LOOK` | A page writes a corner radius or a shadow as a fixed value (`borderRadius: "999px"`, `boxShadow: "0 8px 24px …"`) in a block's `style` or props, which no theme can change; `var(--pw-border-radius-*)` and `var(--pw-shadow-*)` can. A circle (`50%`), zero and `none` pass. One finding per page. |
| `THEME_LITERAL_COLOR` | A page writes a colour as a fixed value — a hex, a colour function (`rgb()`, `hsl()`, `oklch()` …) or a named colour, with no `var()` — in a block's `style` or a same-named prop: `color`, `backgroundColor`, `background`, `borderColor` and the other `border*` members and shorthands (`border: "1px solid #ddd"`), `outlineColor`, `fill`, `stroke`. No theme, and no dark variant, can change it; `var(--pw-color-*)` can. `transparent`, `currentColor` and the CSS-wide keywords pass. One finding per page, with the count and the first value. |

**Heading levels.** `typography.headingWeightH1`…`H6` and
`headingLineHeightH1`…`H6` set one heading level's weight and line height
(`--pw-font-weight-h<n>`, `--pw-line-height-h<n>`). An unset level follows
`headingWeight` / `headingLineHeight`, so a theme that names neither draws
every level alike, as before.

### 3.5 A theme that builds on another

A `ui-appearance` atom MAY name the theme it builds on in `extends` (a theme
name, matched as `use` is). It then writes only what differs: it is drawn as
its base's `theme` merged per group with its own on top, and its base's
`darkTheme` with its own `darkTheme` on top, by the rules of §3.1 (blocks per
block and per token; a colours group that states its own `background` does
not keep the base's block colours). A base MAY extend another. A base that no
theme of the app or its packs is called is a warning (`THEME_BASE_NOT_FOUND`),
and so is a chain that comes back to itself (`THEME_BASE_CYCLE`); either way
the theme is drawn from its own tokens alone. They are warnings because a pack
may ship a theme the app never wears; its broken base must not fail the app. A reader that copies a theme's
tokens (a published app's runner) carries them with the base already merged.

## 4. Modes and contrast

`mode.policy`:

| Value | Meaning |
|---|---|
| `system` | Follow the visitor's device: the dark variant applies under `prefers-color-scheme: dark`. The default when the configuration carries a dark palette. |
| `light` | Light only. A renderer MUST NOT emit a dark variant. The default when it carries none. |
| `dark` | Dark only. The dark variant is the only palette. |

**The default.** A configuration that states no `mode.policy` follows the
device (`system`) when the resolved configuration carries a dark palette — a
non-empty `darkTheme`: its own, one of the theme it wears, or, for a page
that wears the app's configuration, the app's — and is light only (`light`)
when it carries none. A renderer derives a dark variant from the light tokens
only for a policy that is stated `system` or `dark`: an app that never asked
for dark is never drawn dark. A validator SHOULD warn when a policy is stated
`system` or `dark` and no dark palette is carried, since every dark colour is
then derived (the reference CLI: `THEME_DARK_DERIVED`, a warning). "The
effective policy" below is the stated one, else this default.

Independently of the device, a renderer MUST apply the dark variant when the
page root or the document element (`<html>`) carries `data-pw-theme="dark"`
(an explicit toggle), unless the policy is `light`; `data-pw-theme="light"`
on either holds the light palette under a dark device. A page's own dark
rules (`[data-pw-surface="<id>"]`) follow the nearest ancestor that carries
`data-pw-theme`, as well as the page root's own attribute, so one attribute on
`<html>` ([§4.1](#41-the-visitors-choice)) switches every page. The dark rules of
a page drawn without an id match only a page root without one
(`[data-pw-surface=""]`), never every `[data-pw-surface]`: a host page that
embeds an app holds two pages, and neither may repaint the other. A runner
that embeds an app in a host page gives the app's page root an id of its own.

**`color-scheme`.** A renderer writes the CSS `color-scheme` beside each
palette it emits, so native controls, scrollbars and form fields follow the
scheme the page wears: `color-scheme: light` with the light palette (on
`:root` and `[data-pw-surface]`), `color-scheme: dark` with the dark one —
under a forced `data-pw-theme="dark"` and under `prefers-color-scheme: dark`
when the policy follows the device (`:root:not([data-pw-theme="light"])`).
A `light` or `dark` policy writes its one scheme. A page's own palette
([§1.1](#11-a-pages-own-appearance)) carries its own `color-scheme` the
same way.

**Print** (5.3). Printed, an app is dark ink on a white ground whatever its
palette: a renderer's print rules set the ground and ink tokens over any dark
palette (brand colours are kept), and an element marked
`data-pw-print="hide"` is not printed. App chrome carries it: a runner's
session bar and sign-in wall, and a block that is navigation (a menu bar, a
tab bar, a table of contents, a pager).

### 4.1 The visitor's choice

Under `system` an app MAY let the visitor choose light or dark and remember
the choice. The runtime hands every block two members of its context:

| Member | Meaning |
|---|---|
| `context.colorScheme` | The visitor's choice: `"light"`, `"dark"`, or `"system"` (none made: the device decides). |
| `context.setColorScheme(scheme)` | Records `"light"`, `"dark"` or `"system"`. Any other value is ignored. |

`setColorScheme` sets `data-pw-theme="light"` or `"dark"` on the document
element (`<html>`) and keeps the choice in
`localStorage["pwapp_color_scheme:<appId>"]` (`appId` of
[envelope §4](envelope.md#4-per-page)); `"system"` removes both. The choice
holds on every page and on the next visit. Storage that cannot be read or
written is not an error: the choice then lasts for the page load. Under
`light` and `dark` there is nothing to choose, and the attribute changes
nothing a renderer draws (above); a page whose own appearance
([§1.1](#11-a-pages-own-appearance)) says `light` or `dark` keeps it.

**Before the first paint.** The choice is applied before anything is drawn,
so a visitor who chose dark never sees a light page first: the shell carries
the **colour-scheme script**, an inline `<script>` in `<head>` before the
theme stylesheet, that reads the stored choice and, when it is `light` or
`dark`, sets `data-pw-theme` on the document element
([pwapp-format §2](pwapp-format.md#2-the-shell)). It does nothing else, MUST
NOT throw when storage is blocked, and its text — which names the app's
storage key — is allowed by its hash in `script-src`
([pwapp-format §2.1](pwapp-format.md#21-content-security-policy)). A shell
carries it only when the app or one of its pages wears `system` (its
effective policy).

The first frame (pwapp-format §2.5) is the same for every visitor: it is
drawn with `context.colorScheme` `"system"`, and its colours are custom
properties the attribute switches, so the choice needs no other markup. A
block reads the stored choice in the update after hydration, never in its
render.

`mode.contrast` is the contrast the app promises:

| Value | Text | UI components (focus ring, control edges) |
|---|---|---|
| `normal` (default) | 4.5:1 | 3:1 |
| `high` | 7:1 | 4.5:1 |

A renderer that derives colours (inks on a fill, a focus ring on the page, a
control border, the dark variant) MUST derive them to meet the promised lines
against what they sit on, keeping hue and saturation and moving lightness. In
particular: text on `primary` against `primary`; when `colors.selected` is set, its edge against `background` and `card` and the ink on it against it; `primary` used as text against
`background` and `card`; the focus ring against the page ground in both
variants; control borders against the ground. Ratios are WCAG 2 contrast
ratios.

Unknown `policy` or `contrast` values in a stored document are read as the
defaults by the reference reader, but the schema refuses them; producers MUST
write only the listed values.

## 5. Keyframes

Each `keyframes` entry `name: body` is emitted as
`@keyframes pw-kf-<name> { <body> }`; a block references it as
`animation: pw-kf-<name> …`. The prefix keeps page keyframes from colliding
with the host page. A renderer MUST honour `prefers-reduced-motion`. An entry
whose name is not a CSS name, or whose body could end the `@keyframes` rule
(braces, brackets or quotes that do not match), is left out.

### 5.1 Built-in keyframes

A block's `style` cannot declare `@keyframes`, so a renderer provides a small
named set that any block may use from `style.animation` without a `keyframes`
entry — `"animation": "pw-pulse 1.5s ease-in-out infinite"`:

| Name | Motion |
|---|---|
| `pw-fade-in` | opacity 0 → 1 |
| `pw-slide-up` | in from 8px below, fading in |
| `pw-slide-down` | in from 8px above, fading in |
| `pw-scale-in` | in from 96% scale, fading in |
| `pw-spring-in` | in from 90% scale with an overshoot; the overshoot curve is the theme's `motion.easingBounce` |
| `pw-pulse` | opacity 1 → 0.45 → 1 (a loop) |
| `pw-bounce` | up by a quarter of the height and back (a loop) |
| `pw-spin` | one full turn (a loop) |
| `pw-marquee` | `translateX(0)` → `translateX(-50%)`: a strip holding its content twice scrolls seamlessly when looped |

The set is closed for this version: a renderer provides no keyframes for a
name outside it and outside the page's own `pw-kf-*` names, so a producer MUST
NOT rely on one. Under `prefers-reduced-motion: reduce` a
renderer runs every animation once and near-instantly.

## Differences from the reference schema

The reference schema for a token set (used to validate a `ui-appearance` atom's
`theme`) names fewer tokens than the vocabulary in §3 and drops what it does
not name: `focus`, `zIndex`, the radius scale beyond `radiusLarge`, the
typography scale beyond `fontSizeXs`, the spacing scale beyond `base`, and the
shadow ramp. It therefore accepts, for example, `zIndex.modal: "top"`, which
`appearance.theme.schema.json` refuses. Within the configuration
(`AppearanceConfigSchema`), `theme` and `darkTheme` are open objects. The
examples here are chosen where both agree; the hand-written token schema is the
normative one.

## Conformance

- `examples/appearance/{valid,invalid}/*.json` — configurations, checked
  against the JSON Schema and the reference schema. `valid/light-by-default.json`
  states no policy and no dark palette: it is drawn light only (§4).
  `valid/system-derived-dark.json` states `system` with no dark palette: its
  dark variant is derived, and a validator warns.
- `examples/appearance.theme/{valid,invalid}/*.json` — token sets, checked
  against the hand-written schema and the reference token schema, among them
  the `blocks` group (`valid/block-tokens.json`; an unsafe value, a block name
  that is not kebab-case, a token name that is not camelCase).
- Checking `blocks` against the manifests (§3.4) needs the blocks an app
  carries; it is exercised by the reference engine's tests.
- Contrast derivation is exercised by the reference engine's tests; rendered
  fixtures (a theme in, the emitted custom properties out) are reserved for
  `fixtures/`.
