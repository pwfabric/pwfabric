---
status: draft
formatVersion: "1.0"
---

# Expressions

A receipt binds data into a page with **expressions**: text between `{{` and
`}}` inside a string. This document specifies where expressions are read, the
names they can see, their grammar, the helpers and methods they may call, and
what a renderer does when one cannot be evaluated — so that a page renders the
same in any runtime.

There is no schema: an expression is a string inside documents that have their
own schemas ([receipt](receipt.md), [data-protocol](data-protocol.md)).

**Why draft.** The grammar and the helper list are restated from the reference
renderer. Two details are kept for compatibility and may change in a next
format version: a `-` between two name characters is part of the name (§4.1),
and `??` binds tighter than `&&` and `||` (§4.4). The status moves to stable
when the expression cases of the Conformance section exist and a second
renderer passes them.

## 1. Where expressions are read

| Place | What the expression sees | Notes |
|---|---|---|
| Block `props` — every string value, at any depth inside objects and arrays (the `action` prop included), except in a prop the block's manifest declares `bindable: false` ([block-manifest](block-manifest.md#prop-descriptor)), which is taken as written | the page scope (§2) | §3 |
| Block `visibleWhen` / `if` | the page scope | §3.3 |
| Block `repeat` | the page scope | §5 |
| Data source `endpoint` | `state` only | see [data-protocol §2](data-protocol.md#2-data-sources) |
| Data source `query` and `aggregate` | `state`, `me`, and the rows of the page's other sources | §3.4; [data-protocol §3](data-protocol.md#3-query-language) for a source that reads another |
| The actions of a persistence `behaviors` entry | the page scope **when the event fires** | a `setState` value `"{{state.count + 1}}"` writes the number; see [data-protocol §1.2](data-protocol.md#12-actions) |
| Receipt `title` | the page scope | see [receipt §1](receipt.md#1-document) |
| Form binding `successRedirect` and `onSuccess` | the page scope plus `result`, the record the write returned, after the write | see [data-protocol §4](data-protocol.md#4-writes) |
| A `write` action's `onSuccess`: a string that reads `result` | the page scope plus `result`, after the write | every other string is read with the rest of the action; see [data-protocol §1.3](data-protocol.md#13-the-write-action) |

Nothing else is evaluated. In particular a block's `id`, `type`, `style`,
`states`, `conditionalStates`, `groupStates` and `layout` are taken as written.
An action a block emits in an event payload (a control writing its `stateKey`)
carries the visitor's value and is never evaluated.

## 2. Names in the page scope

| Name | Value |
|---|---|
| `state` | The page state (`initialState`, then every `setState`). A runner MAY seed it from the address (see [envelope §4](envelope.md#4-per-page)). |
| `<sourceId>` | The data the source with that id is bound to (see [data-protocol](data-protocol.md)). Undefined until its first answer. A prop whose expression reads a source that has not answered, and no `__` name, is **absent** until it does, so the block takes the prop's `default`, or what it does without it; write `__loading.<id>` into the expression where that is not what the page means. Except a **boolean** prop (5.3): it is `false` until the source answers, as a `visibleWhen` reading it draws nothing — and a prop that locks (`disabled…`, `readOnly…`, `locked…`, `submitting…`) is `true`, so a control is never open before the answer that decides it. A `rest`, `entity` or `graphql` source that answers with one object is bound as a list of one; a `static` or `state` source is bound as it is; an aggregate source is bound as `{ fn, field?, value, count }`. |
| `__loading.<id>` | `true` while the source is fetching, and before its first fetch has started. Always `false` for a `state` source and for a source only a form writes to. |
| `__anyLoading` | `true` when any source is loading. |
| `__errors.<id>` | Why the source's last fetch failed, as a code to branch on — `unauthenticated`, `forbidden`, `not_found`, `conflict`, `server`, `network`, `unconnected` or `error` — or `null` ([data-protocol §2.5](data-protocol.md#25-failure)). Not words: the page writes those. |
| `__errorCodes.<id>` | The failure's HTTP status, or `"network"`, `"error"` or `"unconnected"`; `null` when it did not fail. |
| `__anyError` | `true` when any source has an error. |
| `__status.<id>` | The HTTP status of the last answer, or `null` (network failure, not fetched, or not an HTTP source). |
| `__notFound.<id>` | `true` when that status is `404`. |
| `__idle.<id>` | `true` when the source was not fetched because a required path value of its endpoint is empty. |
| `__meta.<id>` | The envelope the source's `returns` unwrapped its rows from (`total`, `limit` …), or `null`. |
| `__total.<id>`, `__hasMore.<id>` | How many rows match the source's query before paging (`null` until known), and whether rows exist past the ones bound ([data-protocol §3.1](data-protocol.md#31-queries-the-server-applies)). |
| `__auth` | The visitor's identity: `{ signedIn, user, methods, registration, error }` ([session-protocol §6](session-protocol.md#6-identity-on-the-page)). Read-only; it carries no token. Without a host that signs visitors in: `{ signedIn: false, user: null, methods: [], registration: "closed", error: null }`. |
| `me` | `__auth.user`: `{ id, name?, email?, roles }` of the signed-in visitor, `null` while nobody is. |
| `item`, `index` | Inside a `repeat`: the current element and its zero-based position (§5) — in a block's props, and in the actions of a behavior aimed at a block drawn for that element. |

A name that is none of these is `undefined`; it is not an error (the reference
CLI warns where a prop or a title reads one with nothing in its place:
`EXPRESSION_NAME_UNKNOWN`). Braces that are text are written as a string (§4.1):
`Write {{'{{'}}Product}} here.` draws `Write {{Product}} here.` A source id
SHOULD NOT be `state`, `item` or `index`, and MUST NOT be `me` or start with
`__`: the identity names win over a source of the same name, which is then
never read (the reference CLI: `SOURCE_ID_RESERVED`, an error).

## 3. Evaluation

### 3.1 Whole value and interpolation

A string that is **exactly one** expression, `"{{ … }}"`, is a whole value:
the prop receives the expression's value with its type — a list, an object, a
number, a boolean. `"items": "{{products}}"` passes the list.

A string that mixes text and expressions, `"Total: {{count}} items"`, is
interpolated: each expression is evaluated and written in as text, and the
prop receives a string. A value is written as JavaScript's `String(value)`
would write it, except that `undefined` and `null` are written as nothing:
`5` → `5`, `true` → `true`, a list → its elements joined by `,`, an object →
`[object Object]`. A producer SHOULD NOT interpolate lists and objects.

An expression cannot contain `}}`. In an interpolated string an expression
does not span lines.

### 3.2 When an expression fails

An expression **fails** on a syntax error, a call to a name that is not a
helper (§6), a helper that throws, or a method that is not allowed on its
value (§7). A path that
leads nowhere does not fail; it is `undefined` (§4.2).

- In a prop, a failed whole value leaves the string as written
  (`"{{foo(1)}}"`). One failed expression in an interpolated string leaves
  the **whole string** as written, the expressions that succeeded included.
- A renderer MUST NOT render a partial value of a failed expression.

### 3.3 Conditions

`visibleWhen` (or its shorthand `if`) hides the block, with its children, when
the value is falsy. Falsy is `undefined`, `null`, `false`, `0`, `NaN`, and the
strings `""`, `"false"`, `"undefined"`, `"null"` and `"0"` (after trimming,
case-insensitive). A condition that fails **hides** the block: a condition
left as written would be a non-empty string, which is truthy, and the block
would show forever.

A block hidden inside a `form` block stays mounted but not displayed, so its
inputs keep their values and stay part of the submission; anywhere else a
hidden block is not rendered.

### 3.4 In a query

In a data source's `query` and `aggregate`, a value that is exactly one
expression takes the value's type. When it resolves to `""` or `null`, or
fails, its key is **dropped**, so an empty search box or an "All" choice means
"no constraint" rather than `field eq ""`. A mixed string is interpolated; when
it fails it stays as written.

A query sees `state` and **`me`** — not the rest of `__auth`, and no source.
`me` lets a page find the caller's own record in a shared collection:
`{ "field": "email", "operator": "eq", "value": "{{me.email}}" }`. It is only
a filter value: which records the caller may read is still the session
server's access rules ([definitions](definitions.md#access)), whatever the
filter says. A condition whose value is one expression reading `me` that
resolves to nothing — nobody is signed in — **matches nothing** in a fetched
(`rest`, `entity`) source: the source asks for no record
([data-protocol §1.1](data-protocol.md#11-page-state)), whatever the
condition's operator. It is never dropped, so a signed-out "your team" lists
no team rather than every one. A sign-in or a sign-out asks such a source
again.

## 4. Grammar

### 4.1 Tokens

- **Names**: a letter, `_` or `$`, then letters, digits, `_` or `$`. A `-`
  directly between two name characters, with no space around it, is part of
  the name, because source ids are hyphenated: `hero-stats.0.text` reads the
  source `hero-stats`, and `count-1` is the name `count-1`. Subtraction is
  written with spaces: `count - 1`.
- **Numbers**: digits with an optional fraction, `12`, `4.5`. A leading `-` is a
  sign where no value precedes it (`-3`, `a * -3`). There is no exponent
  (`1e3`) and no leading dot (`.5`).
- **Strings**: in `'…'` or `"…"`; `\n` and `\t` are a newline and a tab, `\`
  before any other character is that character.
- **Literals**: `true`, `false`, `null`, `undefined`.
- **Punctuation**: `( ) [ ] { } . , ? :` and the operators of §4.4.

Any other character is a syntax error, as is anything left over after a
complete expression.

### 4.2 Paths

`a.b`, `a[0]`, `a.0`, `a[expr]` and `a["key"]` read a property or an element.
After a `.`, digits and keywords are property names (`rows.0`,
`item.default`). Reading from `undefined` or `null`, or a property a value
does not have, gives `undefined`. A string has one property, `length`.

**A list of one is read through.** Reading a property from a list that holds
exactly one element, where the list itself has no such property, reads it from
that element: `{{product.title}}` works when `product` is a single-record
source bound as a list of one. A list of two or more has no `.title`.
`length`, indices and the list's own members still read the list.

**Own data only** (5.3). A path reads a value's own data properties, never
what its prototype carries: a record field named `entries`, `keys`, `map` or
`filter` is that field (it read the list's method), and `__proto__`,
`constructor` and `prototype` never resolve, by `.` or by `[…]`. A bracket
key is a string or a whole number (`a[item.key]` with a text key reads like
`a.key`, through a list of one too); any other key reads nothing. A source is
read by a page only where a name in an expression is that source's id as a
root: never a member (`order.returns`), an object key or text inside quotes.

### 4.3 Calls

`name(args…)` calls a helper (§6). `value.name(args…)` calls a method of the
value (§7). Nothing else can be called. Calling a method on `undefined` or
`null` gives `undefined`.

### 4.4 Operators

From the loosest binding to the tightest:

| Level | Operators | Notes |
|---|---|---|
| 1 | `c ? a : b` | right-associative |
| 2 | `\|\|` | short-circuits; yields an operand, as in JavaScript |
| 3 | `&&` | short-circuits; yields an operand |
| 4 | `??` | short-circuits; the right side when the left is `undefined` or `null` |
| 5 | `===` `!==` `==` `!=` | `==` and `!=` compare as JavaScript's loose equality |
| 6 | `>` `<` `>=` `<=` | as in JavaScript: two strings compare as text (`"10" > "9"` is false) |
| 7 | `+` `-` | `+` joins as text when either side is a string, otherwise adds |
| 8 | `*` `/` `%` | |
| 9 | `!` `-` `+` | prefix |

Operators of one level associate left to right: `'a' + 1 + 2` is `"a12"`,
`1 + 2 + 'a'` is `"3a"`. Parentheses group. `[a, b]` is a list.
`{ n: a, 'a key': b }` is an object: each key is a name or a string, each
value an expression; a later key of the same name wins. It is how a message
gets its values, `t('cart.count', { n: items.length })`. A `}` right before
the closing `}}` ends the expression early, so write a space between them:
`{{ { n: 1 }.n }}`.

`??` binds tighter than `&&` and `||`, which differs from JavaScript:
`a ?? b == c` is `a ?? (b == c)`. Write parentheses where it matters.

## 5. Repeat

A block whose `repeat` is an expression treats its `children` as a template.
The expression is evaluated as a whole value; when it gives a list, the
template is rendered once per element with `item` bound to the element and
`index` to its position. When it gives anything else — undefined while the
source loads, an object, a string — the block renders no children. The
repeating block's own props are evaluated outside the repeat, in the scope
around it.

Each copy of a template block gets the id `<id>--<index>`, so ids stay unique
on the page; `states`, `conditionalStates` and `groupStates` apply to every
copy, and a behavior whose `targetBlockId` is the template id fires for every
copy (see [data-protocol §1](data-protocol.md#1-declaring-data)). Its actions
are resolved when the event fires, in the page scope plus the `item` and
`index` of the copy the event came from — the same names, with the same
values, as the copy's props read — so a per-row write (remove this cart line)
is one behavior: `{ "type": "write", "sourceId": "cart", "op": "delete", "id":
"{{item.id}}" }`. In a nested repeat they are the innermost element's. An
event from a block outside any repeat has no `item` or `index`.

While the list loads, and when it is empty, a repeating block can draw
something in place of its rows:

- `repeatLoading: { "when": "{{__loading.products}}", "count": 3, "blocks": [...] }`
  — while `when` is truthy, `blocks` are drawn `count` times (1–50, default 1),
  whatever the list holds: a skeleton. Each copy gets the id `<id>--loading-<n>`.
- `repeatEmpty: [...]` — when the list is empty (or not a list) and nothing is
  loading, these blocks are drawn once, each with the id `<id>--empty`.

Neither has `item` or `index` in scope. Without them an empty list draws no
children, as above.

Repeats nest: an inner `repeat` such as `"{{item.reviews}}"` is evaluated with
the outer `item`, and inside it `item` and `index` are the **inner** element
and position. The outer `item` is not reachable from the inner template; there
is no alias for it. Copy what the inner template needs from the outer item into
the inner rows, or show it outside the inner repeat.

## 6. Helpers

Helpers are called by name: `{{currency(total, 'EUR', 'de-DE')}}`. A helper
name is not a value (`{{upper}}` is `undefined`). Arguments are converted the
way the description says, and a bad argument gives what the conversion gives
(`NaN`, `"undefined"`). A helper that throws — `currency` with an unknown
currency code — fails the expression.

| Helper | Result |
|---|---|
| `t(id, vars?)` | the app's message for `id` in the locale drawn ([envelope §2.1, §2.3](envelope.md#23-locales)), with `{name}`-style placeholders and plurals filled from `vars`; the default locale's when the drawn one does not set it; `""` when neither does. `vars` is a value of the page — a source's row, `state`, `item` — since the grammar has no object literal: `{{t('cart.count', cart.0)}}` fills `{n}` from the row's `n`, `{{t('hello', me)}}` fills `{name}` from the visitor |
| `upper(s)`, `lower(s)`, `trim(s)` | the text of `s` in upper case, lower case, trimmed |
| `capitalize(s)` | the text of `s` with its first character in upper case |
| `concat(a, b, …)` | the texts of the arguments joined |
| `urlEncode(v)` | since engine 5.1.0: the text of `v` percent-encoded (UTF-8) as one value of an address: every character but the ASCII letters, digits and `-_.!~*'()` is escaped. An expression in a link or a `navigate` address is written as it is, so a value a visitor typed is encoded by the page: `/search?q={{urlEncode(state.q)}}`. A source's `endpoint` encodes each value itself ([data-protocol §2.1](data-protocol.md#21-rest)) and needs no helper; `""` for `undefined` and `null`; a lone surrogate is written as U+FFFD |
| `length(v)` | the length of a list or a string; `0` for anything else (`undefined`, `null`, a number, an object) |
| `round(n, d = 0)` | `n` rounded to `d` decimals |
| `floor(n)`, `ceil(n)`, `abs(n)` | as `Math.floor`, `Math.ceil`, `Math.abs` |
| `min(a, b, …)`, `max(a, b, …)` | the smallest and the largest number |
| `pages(total, size)` | `ceil(total / size)`; `0` when either is missing, not a number, zero or negative |
| `sumBy(list, field?, whereField?, whereValue?)` | the sum of `field` over the elements (of the elements themselves without `field`); values that are not numbers are skipped; `0` for a non-list. With `whereField` and `whereValue`, only the elements whose `whereField` equals `whereValue` (as `find` compares) count, and none does when `whereValue` is `undefined`, `null` or `""`: a basket's units of one variant, `{{sumBy(state.cart, 'qty', 'variant', state.variant)}}` |
| `groupCount(list, field)` | an object: each value of `field` → how many elements carry it; a missing or empty value counts as `"unknown"` |
| `pluck(list, field)` | the `field` of every element, in order (`undefined` for an element without it); `[]` for a non-list. With `join` and `sumBy` a basket writes as one record: `{{join(pluck(state.cart, 'label'), '; ')}}`, `{{sumBy(state.cart, 'total')}}` |
| `unique(list)` | the distinct values of the list, in order of first appearance, without the empty ones (`undefined`, `null`, `""`); `[]` for a non-list: `{{unique(pluck(posts, 'categoryId'))}}` is the ids a query must ask for, once each |
| `first(list)`, `last(list)` | the first and the last element; `undefined` for a non-list |
| `find(list, field, value)` | the first element whose `field` (a name or a dotted path) equals `value` — a number and its numeral are equal (`7`, `"7"`) — or `undefined` when none does, when `value` is `undefined` or `null`, or for a non-list: `{{find(members, 'email', me.email).team}}` |
| `join(list, sep = ',')` | the elements joined by `sep`; the text of a non-list |
| `includes(v, x)` | whether the list contains `x`, or the text of `v` contains the text of `x` |
| `slice(v, start?, end?)` | part of a list, or of the text of `v` |
| `isEmpty(v)` | `true` for `undefined`, `null`, `""` and an empty list |
| `isNotEmpty(v)` | the opposite of `isEmpty` |
| `isArray(v)`, `isString(v)`, `isNumber(v)`, `isBool(v)`, `isBoolean(v)` | type tests; `isNumber(NaN)` is `true` |
| `isNull(v)` | `true` for `undefined` and `null` |
| `typeof(v)` | JavaScript's `typeof v` |
| `keys(o)`, `values(o)` | an object's keys and values; `[]` for a non-object |
| `json(v)` | `v` as JSON text |
| `today(days = 0)` | the visitor's local date, shifted by whole `days`, as `YYYY-MM-DD` — the form date fields are stored in, so `{{event.date >= today()}}` compares as text. A page that reads `today()` or `now()` resolves them again at every minute, so they stay current, midnight included; a page that reads neither has no tick (5.3). In a build's first frame both are empty ([pwapp-format §2.5](pwapp-format.md#25-static-first-paint)) |
| `now(minutes = 0)` | the visitor's local date and time to the minute, shifted by whole `minutes`, as `YYYY-MM-DDTHH:mm` — the form a `datetime-local` field stores, so `{{slot.start >= now()}}` compares as text and keeps the times of today still ahead |
| `newId()` | a new random, URL-safe id of 22 characters (128 bits) on every call (5.3): a key made in the browser (`{ "type": "setState", "key": "draftId", "value": "{{newId()}}" }`) |
| `date(v, style?)` | `v` read as a date and written in the **app's locale** (below). Without a style: the day, the short month name and the year (`18 Nov 2026` in `en-GB`, `Nov 18, 2026` in `en-US`) — the style a table's date column writes, so a page writes one date style. With `style` one of `short`, `medium`, `long`, `full`: Intl's `dateStyle` of that name (`18/11/2026`, `18 Nov 2026`, `18 November 2026`, `Wednesday 18 November 2026`). Another style is no style. |
| `time(v, style?)` | the time of `v`: hours and minutes (`14:30`) without a style; Intl's `timeStyle` of that name with one |
| `datetime(v, style?)` | both: `18 Nov 2026, 14:30` without a style; `dateStyle` and `timeStyle` both `style` with one |
| `currency(n, code = 'USD', locale = <app locale, else the visitor's>)` | `n` as money, `Intl.NumberFormat` currency style |
| `number(n, decimals?)` | `n` with the app locale's grouping and decimal mark; exactly `decimals` fraction digits when given; `""` when `n` is not a number |
| `percent(n, d = 0)` | `n × 100` with `d` decimals and `%` |
| `daysBetween(a, b)` | whole calendar days from `a` to `b` — positive when `b` is later: `{{daysBetween(today(), exam.date)}}` days to an exam; `null` when either is no date |
| `addDays(d, n)` | the calendar day `n` whole days after `d` (before it for a negative `n`), as `YYYY-MM-DD`; `""` when `d` is no date |
| `weekday(d, style?)` | the day of the week of `d`: without a style a number, `0` Sunday to `6` Saturday (`{{weekday(slot.date) == 6}}` is a Saturday); with `long`, `short` or `narrow` its name in the app's locale (`Cumartesi`, `Cmt`); `null` or `""` when `d` is no date |
| `startOfWeek(d, firstDay = 1)` | the first day of the week holding `d`, as `YYYY-MM-DD`: the latest day on or before `d` whose weekday is `firstDay` (`1` Monday, as ISO 8601 and most of Europe; `0` Sunday). "This week" is `filter(chores, 'date', 'gte', startOfWeek(today()))`; `""` when `d` is no date |
| `isoWeek(d)` | the ISO 8601 week number of `d`, `1`–`53` (weeks start on Monday; week 1 holds the year's first Thursday); `null` when `d` is no date |
| `formatDate(d, format?, locale?)` | `d` written by `format`: a style (`short`, `medium`, `long`, `full`) as `date()` writes it, or a pattern of `yyyy` `yy` (year; `YYYY` `YY` too, 5.3), `MMMM` `MMM` (month name, short name), `MM` `M` (month number, two digits or one), `dd` `d` (day; `DD` `D` too, 5.3), `EEEE` `EEE` (weekday name, short name), `HH` `H` (hour 00–23, 0–23), `hh` `h` (hour 01–12, 1–12), `mm` (minute 00–59), `ss` (second 00–59), `a` (the day period as the locale writes it: `PM`, `ÖS`) (5.3), any other character as written (a single `m` or `s` too) and text in `'…'` as written: `formatDate(d, 'd MMMM EEEE')` is `18 Kasım Çarşamba` in `tr-TR`. Names are in `locale`, else the app's locale; without a format, as `date(d)`; `""` when `d` is no date |
| `map(list, f, vars?)` | a new list, one value per element. `f` is a field name or dotted path (`map(rows, 'price')`, like `pluck`), or an expression in quotes read with `item` and `index` bound to the element and its position and the helpers of this table, as the page's other expressions have them (dates and numbers in the app's locale, `t('…')` with the app's words) — and nothing else of the page: `map(rows, 'item.price * item.qty')`. An expression that fails fails the call; `[]` for a non-list `f` MUST be written in the page (a string literal in the call, 5.3): a second argument computed at run time — read from state or data, or built with `concat` — is not used, and a validator reports it as an error (the reference CLI's `MAP_EXPRESSION_COMPUTED`); a computed field name goes through `pluck`. `vars`, an object, gives the expression named read-only values beside `item` and `index`: `map(rows, 'item.price * rate', { rate: state.rate })`; a variable's value is a value, never parsed. |
| `filter(list, field, op, value)` | the elements whose `field` (a name or dotted path) passes `op` against `value`, with the operators and comparisons of a source's query ([data-protocol §3](data-protocol.md#3-query-language)): `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `contains`, `startsWith`. A `value` that is `undefined` or `""` is no constraint: the list is returned whole, as an empty search box widens a list. An explicit `null` (5.3) with `eq` keeps the elements whose `field` is `null`, absent or `""`, and with `neq` the others; with any other operator `null` is no constraint. (A source's `query` differs: there a single expression that resolves to `null` drops its key, data-protocol §1.1.) `[]` for a non-list |
| `sortBy(list, field, direction)` | the list ordered by `field` (a name or dotted path), `direction` `'asc'` (default) or `'desc'`, compared as a source's query sorts ([data-protocol §3](data-protocol.md#3-query-language)): stable, numbers and dates as such. No `field`: the list as it is; `[]` for a non-list |
| `search(list, text, ...fields)` | the elements whose `fields` (every text and number field when none is named) hold every word of `text`, compared as a source's `search` (case, Turkish letters and accents folded). No `text`: the list whole, as an empty search box widens a list; `[]` for a non-list |
| `groupSum(list, groupField, sumField)` | an object: each value of `groupField` → the sum of `sumField` over the elements carrying it (values that are not numbers are skipped); a missing or empty group counts as `"unknown"`, as in `groupCount`. A budget's total per category is `groupSum(expenses, 'category', 'amount')` |
| `entries(o)` | an object's members as a list of `{ key, value }`, in the object's order — what a chart or a `repeat` takes: `entries(groupSum(expenses, 'category', 'amount'))`; `[]` for a non-object |

**Dates are calendar days.** The date helpers above, `today()` among them,
work on calendar days: a date-only value (`2026-11-18`) is that day wherever
the page runs, and a date-time is the day it falls on in the visitor's time
zone. So `daysBetween('2026-03-28', '2026-03-30')` is `2` across a clock
change, and no helper is a day off west of Greenwich.

For these three, a date-only value (`2026-11-18`) is that calendar day
wherever the page runs, and a value that is no date — absent, empty,
unparseable — is written as `""`. The exact text is Intl's for the locale.

**The app's locale** is `project.json` `locale`
([envelope §2](envelope.md#2-projectjson)), written from `app/plan.json`
`locale` (a BCP 47 tag such as `en-GB`). `date()`, `time()`, `datetime()`,
`currency()`, `number()` and a number's `toLocaleString()` called without
arguments write in it, whatever the visitor's browser says, so an en-GB app
shows `17 Nov 2026` and `1,234.5` to every visitor. Without one, or with a tag
the runtime does not know, they write in the visitor's locale — never in a
locale the engine picked (`en-US`).

A host MAY add helpers. A name that is neither one of these nor a helper the
host added fails the expression.

## 7. Methods

A method may be called only when the value is of the right kind and the name
is in its list; any other method call fails the expression.

| Value | Methods |
|---|---|
| string | `toLowerCase`, `toUpperCase`, `trim`, `trimStart`, `trimEnd`, `includes`, `startsWith`, `endsWith`, `indexOf`, `lastIndexOf`, `slice`, `substring`, `padStart`, `padEnd`, `split`, `replace`, `replaceAll`, `charAt`, `at`, `concat`, `repeat`, `toString`, `localeCompare` |
| list | `includes`, `indexOf`, `lastIndexOf`, `join`, `slice`, `at`, `concat` |
| number | `toFixed`, `toPrecision`, `toString`, `toLocaleString` |

They behave as the JavaScript methods of the same name. `repeat`, `padStart`
and `padEnd` fail with a count above 10 000. Objects and booleans have no
methods. There are no functions as values, so list methods that take one
(`map`, `filter`, `find`) do not exist; the helpers of the same names (§6)
take a field, an operator or an expression in quotes instead. Filtering and
sorting what a page fetches belong to the source's `query` (see
[data-protocol §3](data-protocol.md#3-query-language)), so the server sends
only the rows the page shows; the helpers work on what is already bound —
a basket in `state`, one list split into columns, a fold for a chart.

## Conformance

- A table of expression cases — expression, scope, expected value or failure —
  is reserved for `fixtures/expressions/`. The cases of §3, §4 and §5 are its
  first rows.
