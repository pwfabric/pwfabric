# Foundation

The floor of the catalogue: the atoms every PWFabric app stands on. Every
other pack requires it, directly or through another pack.

Foundation is the smallest general-purpose block library an app of any kind
can be built from. A block that belongs to one line of business, a page
pattern (hero, pricing, footer…) or a ready solution is not foundation's: it
belongs to another pack. What the engine already does is not a
block either: repeating items (`repeat` on any block), conditions
(`visibleWhen`), binding, state, events and behaviours, routing, sign-in and
languages.

**Source.** This folder is foundation's source of truth. A copy kept elsewhere
(for tools that render with foundation) is generated from it and checked, never
edited by hand: change the block here, then regenerate the copy. Changes are
listed under *Changes* below (a pwpack folder holds no CHANGELOG file).

## Layout

The canonical pwpack folder (see `tools/lib/pack-layout.mjs`):

```
foundation/
├── pwpack.json      identity: id, version, requires, license (generated from
│                    pack-map.json by tools/apply-pack-map.mjs)
├── LICENSE, NOTICE  Apache License 2.0 (the names and marks are not licensed: NOTICE)
├── test/            the pack's tests (never shipped)
└── atoms/
    ├── blocks/        the core block vocabulary (manifest.json + component.tsx)
    ├── appearance/    the base theme (theme-base, with its dark mode)
    ├── icons/         the icon dictionary (icons.json)
    ├── connectors/    the REST connector
    └── lib/           shared code: _shared-*, hooks, component-types and the
                       surface contexts
```

There is no `app/` and there are no patterns: foundation is blocks, one theme,
icons and a connector.

## Its place in the catalogue

`pack-map.json` declares the packs. Foundation alone gives a simple site. A
pack may name the packs below it, never the ones above, so foundation names
nothing outside itself. `tools/check-pack-map.mjs` holds the rule.

## Building and validating

`pnpm verify` at the repository root checks, validates, type-checks and tests
every pack. The `.pwpack` archive is written by the engine's packer (`pwf pack`;
`pnpm build` runs it for every pack through `tools/pack-all.mjs`).

## Versioning

`version` in `pwpack.json` is bumped by hand whenever the pack's content
changes; consumers pin to it.

## Changes

Newest first.

### 4.5.0

Ships with engine 5.6.0.

- `text`: `color` takes a binding, so one text changes colour with its value (`{{item.change < 0 ? 'var(--pw-color-error)' : 'var(--pw-color-success)'}}`); it took three texts and a `visibleWhen` each. A value that is no CSS colour is not written, bound or not, and the theme's text colour is drawn. Colours and theme tokens written on a page work as before.

### 4.4.3

Ships with engine 5.4.0.

- `card`: a click on a positioned, animated or transformed child of a card with `href` opens the card's link; the child took the click and nothing happened. A button, link, label, player, frame, open menu or dialog inside the card keeps its own click. Text in such a child can no longer be selected by dragging over it, as was already so for the rest of a linked card.
- `heading` with `accentBar`: a `maxWidth` in `ch` counts the heading's characters, as without the bar.

### 4.4.2

Ships with engine 5.3.2.

- `avatar`: `fallbackColor` takes a binding, so a list of people can draw each circle in the colour of its record (`{{item.color}}`). The initials are black or white, whichever reads on it. A value that is no CSS colour is not written, bound or not, and the theme's colour is drawn; a theme token (`var(--pw-color-accent)`) works as before.
- `heading`: a `fontSize` written as a number is pixels in an h1–h3 with a word of eight letters or more too. The browser's own size was drawn (32px for an h1). A heading that has such a number changes to the size it states.
- `navbar`: a page opened at `#section` stands below a sticky bar taller than 64px. The page scrolled before the bar was measured, and the heading stayed under it. The page is moved once, at the first measurement, and not when the visitor has scrolled.
- `grid`, `split-view` and `prose`: a block id with a quote or a line break, or a `listWidth` that is no number, cannot add rules to the page's stylesheet.

### 4.4.1

Ships with engine 5.3.1.

- A long label in the bottom bar ("Programme") stays on one line in Georgia bold too, which a serif theme draws until its web font arrives.
- `input`: a text box written with only `stateKey` keeps the focus and every letter while the visitor types.

### 4.4.0

New abilities an admin screen, a knowledge base and a booking flow need, and two fixes. Every new prop is optional; a page that sets none draws as before. Ships with engine 5.3.0.

- `tabs`: the selected tab reads at a glance: a 3px line in the primary and a 600 label weight (tokens `indicatorWidth`, `activeWeight`). The underlined strip no longer shows a vertical scrollbar: its rule and the line are drawn inside the strip, where the selected tab was pulled 2px over a border. foundation-lit's `tabs` too.
- `accordion`: `contentFormat: "html"` draws each item's body as HTML through prose's sanitizer (FAQ answers kept as HTML). Children fill the items' bodies in order, as tabs' children fill its panels. `status` and `statusTone` draw a short chip beside an item's title ("Read").
- `table-of-contents`: `content`, bound to the same field the page's prose block draws, lists that body's headings (`levels`, default 2 and 3), linked to the anchors prose writes (`anchors` as prose's).
- `prose`: every heading of an HTML body has an anchor: one without an id gets one from its text, as Markdown headings do. An id it has is kept.
- `prose`, `accordion`, `table-of-contents`: a numeric character reference that names no character (`&#99999999;`, a surrogate, zero) reads as U+FFFD, as a browser reads it. It threw, and one stored value broke the page.
- `modal`: `trigger: "none"` draws no button of its own; the page opens the dialog (`open` bound to a state key an action writes, `openOnQuery`, `defaultOpen`). Any block may sit inside the dialog: the `modal-content` trait is no longer required.
- `toast`: `mode: "region"` is a fixed stack (`position`, `duration`, `max`) with a polite live region, named by the new word `ui.notifications`. A block of any pack posts with the surface event `toast:show`; a page appends posts to a state list bound to `toasts`. A post is `{ message, title?, tone?, actionLabel?, action?, duration?, id? }`. The action button sends `toast:action`; a toast closes with its button or Escape (`toast:dismiss`) and pauses while hovered or focused; an error stays until closed.
  - A post read through `toasts` is data and carries no action: its button sends only the `toastId`, and a behavior the author writes on `toast:action` decides what runs. `toasts` may bind page state only (`bindableFrom`); `pwf validate` refuses anything else (`BLOCK_PROP_BINDING_SOURCE`). Only a post a block sends with `toast:show` carries its action.
- `table`: `rowActions` puts buttons at the end of each row; `"{field}"` and `"{*}"` in an action are filled from the row, and an action with `confirm` asks in the row first. They are the author's: the prop binds the app's words only (`bindableFrom: []`). `pageStateKey` and `pageSize` draw a pager that writes the row offset a source reads (server-side paging, as `sortStateKey` is server-side sorting); `totalRows` shows the range. `filters` draws a select per filter (a status) that writes its state key. A new sort, search or filter goes back to the first page.
- `form`: `fieldErrors` marks the fields a write refused (a write's `statusKeys.fields`, or a map of messages). `disabledWhen` shows a record read-only: the fields are disabled and no submit is drawn.
- `table`: `selectionStateKey` writes the chosen rows' `selectionField` (default `id`) to page state on every change, so the bulk actions its text promised are possible; bind `selected` to the same key and a page that empties it clears the ticks. The selection follows the rows' identity, never their position: a sort, a filter, a new page or a refetch keeps the same records chosen, and a chosen row that leaves the list leaves the selection.
- `table` safety: a row action's confirm is about one record (its identity and content when asked): it follows the record when the rows move and ends when the record leaves or changes. Row data in an action's address (`url`, `path`, `href`, `endpoint`, `successRedirect`) is one encoded segment per `{field}` (`.` and `..` refuse it), and a whole-value `{field}` there must be an in-app path. The selection starts as the bound `selected` cut to the rows shown, and the cut list is written back to the key. `filters` binds the app's words only (`bindableFrom: []`).
- `modal`: a block inside the dialog opens it with the bubbling DOM event `pw:overlay-open` (the counterpart of `pw:overlay-dismiss`), so a command palette's shortcut needs no state key. `triggerVariant: "search"` draws the trigger as a search field (a magnifier, the label as its placeholder, `triggerShortcut` as a key chip).
- `button`: its `action` declares `download` and `capability`, and a write's `onError`; `pwf validate` reported a download button as a wrong shape.
- `section` aligns its text to `start` (it forced `left`), and a `table` column without `align` starts at `start`: a right-to-left page reads from the right edge. `left` and `right` still mean those sides.
- `date-input`: a value the calendar does not have (`2026-02-30`) is not shown as another day (it read as 2 March).
- `grid`: `columns` may be a breakpoint map (`{ xs: 2, md: 3, lg: 4 }`): the widest value is the full count, `xs` the phone count, `md` (else `sm`) the count between 641 and 1024px. The phone rule overrode the `xs` value.
- `app-rail` on a phone keeps every item: with more than the bar holds it scrolls sideways (a sixth item was dropped without a word).
- `split-view` on a phone brings the detail into view after the chosen record is drawn; scrolled at the tap, the page stopped short of the record that came in below the empty text.
- `table`: `sort`, bound to `{{state.<sortStateKey>}}`, draws the header's arrow for an order kept in the address or the session after a reload, and follows the page.
- `form` with `fieldErrors` filled when the page loads: a field whose block hydrates later is marked once React owns it, so hydration no longer fails (React #418).
- `form`: a required field under a block the page hides (`visibleWhen` false) no longer refuses the submit; its rules hold only while it is shown. A field hidden another way (a closed panel) is still named in the alert. (Upgrade note: a wizard whose earlier step holds an empty required field now submits; check each step with its own next button.)
- `textarea` takes `value` from state (`{{state.<stateKey>}}`), as `input` does: a value set from outside is shown; the echo of typing is not written back.
- `app-rail` on a phone: six targets share the bottom bar evenly (a sixth was cut off at the screen edge); more than six scroll.
- `split-view` on a narrow box stacks list, detail and children by design; its knowledge says so.
- `select` keeps keyboard focus when bound to its own state (its choice echoed back as `defaultValue` remounted it), and takes `value` from state as `input` does.
- A sticky `navbar` publishes its bar's height as `--pw-sticky-top-offset`, not the open phone menu's: an in-page link pressed in the menu landed far below the bar once it closed.
- `modal` with `openOnQuery` beside a bound `open` / `stateKey`: its address watcher acts only when the parameter appears or goes. It ran again when the page drew anew (or the block was drawn again open), found no parameter, and closed a dialog a button had just opened.
- `form` takes `submissionRef`: a field it sends a reference under, one per filled-in form (the same on a resend after an error, new after a reset), so a server can tell a form sent twice. `button` and `chip` take the `print`, `copy` and `share` actions (the Lit button too).
- A line only a screen reader reads: `text` and `heading` have `srOnly` (visually hidden, still read).
- `theme-toggle` without System, on a page that follows the device: the first press moves away from what the device shows (it moved to Light, which on a light device changed nothing).
- Navigation chrome is left off paper: `navbar`, `bottom-bar`, `app-rail`, `sidebar`, `table-of-contents`, `language-switch`, `theme-toggle` and `pagination` carry `data-pw-print="hide"`, which the build's print rules hide.
- `navbar` and `app-rail` hide their skip link with the clip pattern (a 1px clipped box at the inline start, shown on focus), not at `left: -9999px`: a right-to-left page counted the far-off link as scroll width, so the navbar folded into its burger menu on a wide screen. foundation-lit's skip link style too.
- `button` and `chip`: a `capability` action follows the contract: `capability` is a namespace (`^[a-z][a-z0-9_]{0,31}$`), `action` a member name (`^[a-z][A-Za-z0-9_]{0,63}$`), and its `onSuccess`, like a write's `onSuccess` and `onError`, lists page steps only (state, sources, blocks, `navigate`, `download`). `pwf validate` names a step the runtime would drop (a write, a capability or an identity action) or a name it would not run.
- `prose`, and `accordion` with `contentFormat: "html"`, show the visitor's body after hydration: React never patches markup set as HTML while it hydrates, so a `{{today()}}` in the body kept the day the site was built. The body is compared once mounted and written when it differs.
- Words an app may be asked for when it moves to 4.4.0 (`pwf validate` names the ones its pages show, `MESSAGES_MISSING`):

  | Id | Read by | English | Turkish |
  |---|---|---|---|
  | `ui.notifications` | toast with mode region | Notifications | Bildirimler |
  | `ui.table.actions` | table with rowActions, without actionsHeader | Actions | İşlemler |
  | `ui.table.cancel` | table with rowActions, without cancelLabel | Cancel | Vazgeç |
  | `ui.table.range` | table with totalRows | {from}–{to} of {total} | {total} kayıttan {from}–{to} |
  | `ui.form.refused` | form with fieldErrors as a list | {label} was not accepted. | {label} kabul edilmedi. |
  | `ui.pagination.label` | table with pageStateKey | Pages | Sayfalar |
  | `ui.pagination.previous` | table with pageStateKey | Previous | Önceki |
  | `ui.pagination.next` | table with pageStateKey | Next | Sonraki |
  | `ui.sidebar.menu` | sidebar without title (the phone fold's button); now asked for by `pwf validate` on every page that places one, nested pages too | Menu | Menü |

### 4.3.0

Look faults found by placing the blocks in forty themes. No prop or name changed.

- `app-rail`: a label never splits inside a word. `width` (default still 88) is the least the rail is wide; a longer word, a wide font or text at 200% makes it wider, the same on every page. A rail whose words already fit is unchanged. Only a word past 12em still breaks.
- `bottom-bar`, and `app-rail` on a phone: the label's size is worked out per letter with room for wide fonts ("Programme" took two lines in some themes), and each tab has 4px more for it. Labels are no longer cut after two lines: `height` is the least the bar is tall, the bar grows (a long label, text at 200%), and `--pw-bottom-bar-height` and the room kept in the page follow it.
- `segmented-control` `wrap: false`: the row scrolls and its pills keep their width and one line (they were squeezed and broke their words). In both forms the control no longer holds the page at the width of its pills on one line.
- `form`: the submit button takes the theme's button shadow (`--pw-shadow-button`), as `button` does. foundation-lit's `form` too.
- `skeleton` and `progress` (bar and ring): the ground is a 12% wash of the text ink in place of the border colour, which is near-black in some themes. In a theme with a soft border colour the two are almost the same; a saturated one is replaced by a neutral. foundation-lit's `progress` too.
- `toggle`: off is hollow, a quiet ground inside the control edge (3:1 on the page and on a card) with a knob in the muted ink. Filled with the border colour, off looked on in a theme with near-black edges and was hardly visible in a soft one. On is unchanged.
- `avatar` with no name and no picture: its ground is the same quiet wash in place of the border colour, which hid the figure in a theme with near-black edges.
- `file-dropzone`: a form reset clears the picked files' names and any refusal shown (it emptied the input and kept the old name on screen). The console warning for a dropzone inside a form is gone: the block cannot know whether the form's source takes files, and a source that does not refuses the write itself.
- Words an app may be asked for when it moves to 4.3.0. `pwf validate` names the ones its pages can show (`MESSAGES_MISSING`), and `pwf upgrade --check` names them before the move; copy them into the app's messages:

  | Id | Read by | English | Turkish |
  |---|---|---|---|
  | `ui.file.drop` | file-dropzone without label | Drop a file here or choose one | Dosyayı buraya bırakın veya seçin |
  | `ui.file.maxSize` | file-dropzone with maxSizeMb | Up to {size} MB | En fazla {size} MB |
  | `ui.file.tooLarge` | file-dropzone with maxSizeMb | {name} is larger than {size} MB | {name}: {size} MB sınırını aşıyor |
  | `ui.file.wrongType` | file-dropzone with accept | {name}: this file type is not accepted | {name}: bu dosya türü kabul edilmiyor |
  | `ui.pagination.page` | pagination | Page {n} | Sayfa {n} |
  | `ui.nav.search` | navbar with showSearch, without searchPlaceholder | Search… | Ara… |
  | `ui.avatar.user` | navbar with avatarSrc, without avatarName | User | Kullanıcı |
  | `ui.splitView.list` | split-view without listTitle | Entries | Kayıtlar |
  | `ui.remove` | chip with removable (badge with dismissible asked already) | Remove {name} | Kaldır: {name} |
  | `ui.table.filter` | table with filterable, without filterPlaceholder | Filter… | Filtrele… |
  | `ui.table.selectAll` | table with selectable | Select all rows | Tüm satırları seç |
  | `ui.table.select` | table with selectable | Select | Seç |
  | `ui.table.selectRow` | table with selectable | Select row {n} | {n}. satırı seç |
  | `ui.date.previousMonth` | date-input with calendar | Previous month | Önceki ay |
  | `ui.date.nextMonth` | date-input with calendar | Next month | Sonraki ay |
  | `ui.date.placeholder` | date-input with calendar, without placeholder | Pick a date | Tarih seçin |
  | `ui.date.unavailable` | date-input with disabledWeekdays | {day} is not available. Pick another day. | {day} seçilemiyor. Başka bir gün seçin. |
  | `ui.progress` | progress without label or labelledBy | Progress | İlerleme |
  | `ui.form.pattern` | input with pattern, without patternMessage | Use the format asked for. | İstenen biçimde yazın. |
  | `ui.form.minLength` | input with minLength | Use at least {minLength} characters. | En az {minLength} karakter yazın. |
  | `ui.form.min` | input with min; date-input with minDate, without calendar | Enter {min} or more. | En az {min} girin. |
  | `ui.form.max` | input with max; date-input with maxDate, without calendar | Enter {max} or less. | En çok {max} girin. |
  | `ui.form.email` | input with type email | Enter an email address, such as name@example.com. | Bir e-posta adresi yazın, örneğin ad@example.com. |
  | `ui.form.url` | input with type url | Enter a web address that starts with https://. | https:// ile başlayan bir web adresi yazın. |
  | `ui.form.badInput` | input with type number, date, time or datetime-local; date-input without calendar | Enter a value this field can take. | Bu alana uygun bir değer girin. |
  | `ui.form.step` | input with step, or with type number | Enter a value in steps of {step}. | Değer {step} ve katları olmalı. |

  Four more are read when the app sets them and never asked for. Without them nothing is left nameless: a refused field in a hidden part of a form is named by its label and message, a sidebar toggle by its group, and a table link in a new tab does not say so:

  | Id | Read by | English | Turkish |
  |---|---|---|---|
  | `ui.form.hidden` | form with a required field in a hidden part | {label}: {message} | {label}: {message} |
  | `ui.table.newTab` | table with a link column with newTab | opens in a new tab | yeni sekmede açılır |
  | `ui.tree.expand` | sidebar with a group that is also a page | Expand {label} | {label}: aç |
  | `ui.tree.collapse` | sidebar with a group that is also a page | Collapse {label} | {label}: kapat |
- `date-input`: a day on one of `disabledWeekdays` is refused also when the app has no word for it; the day's name is shown then. It was accepted.
- `form`: a refused field in a hidden part is named also when the app has no `ui.form.hidden`; the alert was empty. foundation-lit's `form` too.
- Every word a block draws or reads out is the app's. Six blocks still had English of their own; a placed block now asks for its word in `pwf validate` (`MESSAGES_MISSING`) unless the prop in brackets is set:
  - `file-dropzone`: `ui.file.drop` (`label`); with `maxSizeMb`, `ui.file.maxSize` (`{size}`) and `ui.file.tooLarge` (`{name}`, `{size}`); with `accept`, `ui.file.wrongType` (`{name}`). The accepted types are joined in the page's language; a whole family (`image/*`) is no longer listed beside the size, so say it in `label`.
  - `pagination`: `ui.pagination.page` (`{n}`), the name of a page button.
  - `navbar` with `showSearch`: `ui.nav.search` (`searchPlaceholder`, which no longer defaults to "Search…").
  - `split-view`: `ui.splitView.list` (`listTitle`), the name of the list.
  - `chip` with `removable`: `ui.remove` (`{name}`), the word `badge` already asks for.
  - `avatar` needs no word: it is named by `alt`, else by `name` as it is written (was "Avatar for …"); with neither it is decoration.
- `form`: `submitSize` (`small`, `medium`, `large`) and `submitFullWidth` give the submit button the size and width choices of `button`. The defaults are the look it had; `large` is at least 56px tall. foundation-lit's `form` too.
- `table-of-contents`: the `lineHeight` token's default is `max(20px, 1.4em)` (was `20px`), so wrapped lines do not overlap at 200% text. Unchanged up to 14px text.
- `container`: a box that is only a rule (an edge such as `borderTop` in `style`, with no ground, whole border or shadow) has square ends instead of the theme's corners. `borderRadius` still wins.

### 4.2.0

- `form` `onSubmitAction` reads expressions, as `secondaryAction` and a button's `action` do: `{ "type": "navigate", "url": "/search?q={{state.q}}" }` goes to the address with the page's state as it is at the submit (it was declared `bindable: false`, so the braces went into the address). It sees the page's state, not the submitted values: a field is read through its `stateKey`. A value is put into an address as it is, not percent-encoded, as in every `navigate` action: where a visitor types it, write `/search?q={{urlEncode(state.q)}}` (engine 5.1), or the value ends at the first `&` they type. foundation-lit's `form` too.

### Unreleased (5.0)

- `layout.navbar` 3.0.0 is a plain navigation block. Removed props:
  `showCTA`, `ctaLabel`, `ctaHref`, `narrowCta`, `secondaryCtaLabel`,
  `secondaryCtaHref`, `socialLinks`, `secondaryLogoText`, `logoTagline` and
  `rightInfo`, with the `buttonRadius` token (`--pw-navbar-button-radius`)
  that styled only the call-to-action buttons. A marketing header (call to
  action, secondary call to action, social links) is the navbar plus foundation
  buttons and links as its children.
- A call to action is a child: `control.button` and `control.link` carry the
  new `nav-action` trait, which the navbar takes as children beside
  `nav-utility`. New navbar prop `drawerChildren` (block ids): such a child sits
  in the wide bar's right cluster and, in the narrow form, at the end of the
  drawer, full width, a 44px target — what `narrowCta: "menu"` did. A child
  named nowhere stays in the bar beside the menu button on a phone — what
  `narrowCta: "bar"` did. Migration: `showCTA` + `ctaLabel` + `ctaHref` → a
  child `{ "type": "button", "props": { "label", "href", "variant": "primary",
  "size": "small" } }`; `narrowCta: "menu"` → its id in `drawerChildren`;
  `secondaryCtaLabel`/`secondaryCtaHref` → a ghost button child named in
  `menuChildren`; `socialLinks` → `link` children with `icon` and `ariaLabel`
  named in `menuChildren` (draw a brand icon in `app/icons/`); `logoTagline`,
  `secondaryLogoText`, `rightInfo` → no replacement (write the words in the page).
- No patterns: the 22 frames (shell-*, layout-*, weave-notice, weave-pair) and
  their tests left foundation.
- The brand icons (facebook, github, instagram, linkedin, twitter, youtube)
  left the icon set (`icons.json`, the generated `ICON_PATHS`), with their
  attribution and the brand-marks notice; `NOTICE` keeps the
  Lucide (ISC) and Feather (MIT) attribution of the rest. `x` stays: it is the
  close icon. A block given a brand icon name now draws no icon unless the app
  carries it (`app/icons/<name>.svg`).
- The pack version is left to the engine owner (this section is 5.0's).

### 4.1.3

- `progress` `color` takes `info` in place of `accent`: accent is a pale ground in the stock themes (about 1.1:1 on a card, where a bar needs 3:1); info clears it (5.2 to 7.7:1). The tones are primary, info, success, warning and error.

### 4.1.2

- `navbar`, `app-rail` and `bottom-bar` accept the account state `unknown`, which the runner gives in the first frame (who is signed in is not known to the build); the account control draws nothing in it.
- `navbar` sets `color` from the text token it re-points, so a child that inherits its colour (a language switch, a theme toggle, the menu button) is drawn in the bar's ink.
- `progress` declares the tones its `color` takes (primary, accent, success, warning, error). Any other value fell back to primary without a word; validate now names it (BLOCK_PROP_ENUM).

- Knowledge, READMEs and comments only: foundation's texts name no other pack,
  its blocks or its themes, and no atom that is gone (`panel.*`, the repeater,
  `radial-progress`, the announcement bar, the callout and bento patterns);
  the notes on engines before 5.0 are out. Those were text changes; the two above touch code.

### 4.1.1

- Knowledge only: no block lists a `platform/*` capability under `composesWith` any more. Those were the 4.x capability atoms, which foundation no longer carries; a composer read them as atoms to place. No component, prop or theme changed.

### 4.1.0

- New `layout.spacer`: an empty block that holds space. `size` is a theme
  spacing token (`xs`, `sm`, `md`, `lg`, `xl`, `xxl` → `--pw-space-*`, or
  `base` → `--pw-spacing-base`), a number of pixels or a CSS length; `axis`
  `vertical` (default) or `horizontal`. Both may be breakpoint maps. It is
  `aria-hidden` and draws no word; sizing `fill` when vertical, `intrinsic`
  when horizontal.
- New `form.field`: a label, an optional hint and an error for a control that
  has none of its own (a widget, another pack's block). It finds the first
  `input, select, textarea` or form-control role inside its children, gives it
  an id if it has none, and links it: `<label for>` (labelable elements) and
  `aria-labelledby`, `aria-describedby` for the hint and the error (other
  describers kept), `aria-invalid` while `error` is set, `aria-required` with
  `required`. Words only from props (`label`, `hint`, `error`, copy props, no
  defaults). Takes `form-field` children; is a `form-field` itself.

### 4.0.0

The first version for engine 5.0 (runtime contract 5).
