/**
 * Expression Resolution for Block Props
 *
 * Resolves {{expression}} placeholders in block prop values.
 * Uses the existing expression engine (evaluate/interpolate) from surface/expression.
 *
 * Key behavior:
 * - Whole-value: "{{items}}" returns raw value (array, object, etc.)
 * - String interpolation: "Total: {{count}}" returns interpolated string
 * - Recursively walks block tree and nested objects/arrays in props
 * - A prop the block's manifest declares `bindable: false` is a literal: it is
 *   left exactly as written, nested values included (block-manifest, "Prop
 *   descriptor"). A prop with no declaration is bindable.
 *
 * @module @pwfabric/runtime/render/resolve-expressions
 */

import type { Block } from '@pwfabric/core'
import { rootsOutside, type DynamicBlockDescriptor } from '@pwfabric/contracts'
import { BREAKPOINT_ORDER } from '@pwfabric/core'
import { evaluate, interpolate, createExpressionContext } from '../surface/expression.js'
import type { ExpressionContext } from '../surface/expression.js'
import type { CapabilityScope } from '../capability-modules.js'
import { isExpressionLink, isLinkMember, linkPageIsExpression, safeDataLink, safeTemplateLink, type LinkHref } from './links.js'

/**
 * The expression scope plus how this page writes an in-app link. Carried in
 * the context so a repeat's per-row context (`{ ...context, data }`) keeps it.
 */
type ResolveContext = ExpressionContext & {
  readonly linkHref?: LinkHref
  readonly literalProps?: LiteralProps
  readonly boundFrom?: BoundFrom
  /** Boolean props: one that reads an unanswered source is `false`, as a `visibleWhen` is. */
  readonly booleanProps?: BooleanProps
  readonly stateSeeds?: StateSeeds
  /** Inside a `repeat`: the innermost row and its index (see rowScopeOf). */
  readonly row?: RowScope
  /**
   * Which strings this pass resolves (see AFTER THE WRITE below): `before`
   * leaves those that read `result` as written, `after` resolves only those.
   */
  readonly resultPass?: 'before' | 'after'
  /**
   * The sources that have not answered yet (see UNKNOWN below). Empty or
   * absent: every read is known, as for a host that gives no loading flags.
   */
  readonly pending?: ReadonlySet<string>
  /**
   * Resolving a block's props with these sources unanswered: a string that
   * reads one is unknown, so it resolves to nothing (see UNKNOWN below).
   */
  readonly blank?: ReadonlySet<string>
}

/**
 * A string with an expression that reads `result` — the record a write
 * returned — as a name of its own (`{{result.id}}`, not `{{state.result}}`).
 */
const READS_RESULT = /\{\{(?:(?!\}\}).)*?(?<![\w$.-])result(?![\w$-])(?:(?!\}\}).)*?\}\}/s

export function readsResult(value: string): boolean {
  return READS_RESULT.test(value)
}

/**
 * A string of a write's `onSuccess` that reads `result`, kept as the author
 * wrote it until the write has succeeded (AFTER THE WRITE). The after pass
 * resolves these and nothing else: a string the first pass produced — from a
 * record, from state, from what a visitor typed — is never read as an
 * expression again, braces and `result` or not. Data cannot make one: it is
 * an instance, not a JSON shape.
 */
export class AfterWriteTemplate {
  /** `row`: the repeat row it was held in (`item`, `index`), read with it after the write. */
  constructor(readonly template: string, readonly row?: Readonly<Record<string, unknown>>) {}
}

/** A string with an expression that reads `state` as a name of its own (`{{state.reason}}`). */
const READS_STATE = /\{\{(?:(?!\}\}).)*?(?<![\w$.-])state(?![\w$-])(?:(?!\}\}).)*?\}\}/s

/** The row a block inside a `repeat` was drawn for: `item` and `index`, the names its props read. */
export interface RowScope {
  readonly item: unknown
  readonly index: number
}

/** Block type → the names of its props that take a literal only (`bindable: false`). */
export type LiteralProps = ReadonlyMap<string, ReadonlySet<string>>

/**
 * The literal props of each block type, read from the descriptors the host
 * hands the renderer (`blocks/manifest.json` entries): every prop whose
 * `definition.props` entry says `bindable: false`. A type with none is left
 * out, so its props all resolve.
 */
export function literalPropsOf(descriptors: Iterable<DynamicBlockDescriptor>): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>()
  for (const d of descriptors) {
    const names = (d.definition.props ?? []).filter((p) => p.bindable === false).map((p) => p.name)
    if (names.length > 0) out.set(d.blockType, new Set(names))
  }
  return out
}

/** Block type → its props that may bind only some roots (`bindableFrom`) → those roots. */
export type BoundFrom = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>

/** The props of each block type that declare `bindableFrom`, read from the descriptors. */
export function boundFromOf(descriptors: Iterable<DynamicBlockDescriptor>): Map<string, ReadonlyMap<string, readonly string[]>> {
  const out = new Map<string, ReadonlyMap<string, readonly string[]>>()
  for (const d of descriptors) {
    const props = (d.definition.props ?? []).filter((p) => Array.isArray(p.bindableFrom))
    if (props.length > 0) out.set(d.blockType, new Map(props.map((p) => [p.name, p.bindableFrom as readonly string[]])))
  }
  return out
}

/** Block type → its props whose value is a boolean (manifest `type` or `jsonSchema.type`). */
export type BooleanProps = ReadonlyMap<string, ReadonlySet<string>>

/** The boolean props of each block type, read from the descriptors (see BooleanProps). */
export function booleanPropsOf(descriptors: Iterable<DynamicBlockDescriptor>): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>()
  for (const d of descriptors) {
    const names = new Set<string>()
    for (const p of d.definition.props ?? []) {
      const t = (p as { jsonSchema?: { type?: unknown } }).jsonSchema?.type
      const types = Array.isArray(t) ? t : [t]
      if (p.type === 'boolean' || types.includes('boolean')) names.add(p.name)
    }
    if (names.size > 0) out.set(d.blockType, names)
  }
  return out
}

/** The block types a `stateKey` seeds, with the prop each is seeded through (stateSeedsOf). */
export type StateSeeds = ReadonlyMap<string, 'value' | 'defaultValue'>

/**
 * The block types a `stateKey` seeds: those whose manifest takes
 * `defaultValue` and `stateKey` (a select, a textarea, an input), and the
 * prop the seed goes to: `value` where the manifest takes it, because that is
 * the prop that follows state. A new `defaultValue` means another record, and
 * a text box draws its field anew for it: seeded there, each letter typed
 * replaced the field and the focus was lost. A block written with `value` or
 * `defaultValue` is not seeded (stateSeedOf): it follows what it was given.
 */
export function stateSeedsOf(descriptors: Iterable<DynamicBlockDescriptor>): Map<string, 'value' | 'defaultValue'> {
  const out = new Map<string, 'value' | 'defaultValue'>()
  for (const d of descriptors) {
    const names = new Set((d.definition.props ?? []).map((p) => p.name))
    if (names.has('stateKey') && names.has('defaultValue')) out.set(d.blockType, names.has('value') ? 'value' : 'defaultValue')
  }
  return out
}

// ============================================================
// WHOLE-VALUE PATTERN
// ============================================================

/**
 * Matches a string that is exactly one expression placeholder with no surrounding text.
 * e.g. "{{products}}" or "{{ state.x === 'a' ? 'primary' : 'outline' }}"
 * The inner capture uses a negative lookahead to prevent matching across }} boundaries,
 * so "{{a}} · {{b}}" is NOT treated as a whole-value expression.
 */
const WHOLE_VALUE_PATTERN = /^\{\{((?:(?!\}\}).)+)\}\}$/s

/**
 * Matches strings that contain at least one expression placeholder.
 *
 * These two patterns are the test for "a string that resolves". `pwf
 * validate` mirrors them (@pwfabric/pack, block-props.ts `isTemplate`) to warn
 * about a template on a `bindable: false` prop; change both together.
 */
const HAS_EXPRESSION_PATTERN = /\{\{.+?\}\}/

// ============================================================
// STRING RESOLUTION
// ============================================================

/**
 * Resolve a single string value.
 *
 * - If the string is exactly "{{expr}}", evaluate and return the raw value (preserving type).
 * - If the string contains embedded "{{expr}}", interpolate and return a string.
 * - Otherwise return as-is.
 */
export function resolveString(value: string, context: ExpressionContext): unknown {
  // Check for whole-value expression first
  const wholeMatch = WHOLE_VALUE_PATTERN.exec(value)
  if (wholeMatch) {
    const expr = (wholeMatch[1] ?? '').trim()
    const result = evaluate(expr, context)
    if (result.success) {
      return result.value
    }
    // On failure, return original string as fallback
    return value
  }

  // Check for embedded expressions
  if (HAS_EXPRESSION_PATTERN.test(value)) {
    const result = interpolate(value, context)
    if (result.success) {
      return result.value
    }
    // On failure, return original string as fallback
    return value
  }

  // No expressions, return as-is
  return value
}

// ============================================================
// PROP VALUE RESOLUTION
// ============================================================

/**
 * Recursively resolve expressions in a prop value.
 * - Strings are checked for expressions
 * - Arrays and plain objects are traversed
 * - Other types pass through unchanged
 */
function resolveValue(value: unknown, context: ResolveContext): unknown {
  if (value instanceof AfterWriteTemplate) {
    if (context.resultPass !== 'after') return value
    return resolveString(value.template, value.row ? { ...context, data: { ...context.data, ...value.row } } : context)
  }

  if (typeof value === 'string') {
    // AFTER THE WRITE: a string that reads `result`, or the page's `state`
    // (the write's statusKeys are set by then: `{{state.reason}}` in
    // `onError` is why THIS write failed), is resolved once the write ended.
    if (context.resultPass === 'before' && (readsResult(value) || READS_STATE.test(value))) {
      const row = 'item' in context.data || 'index' in context.data ? { item: context.data['item'], index: context.data['index'] } : undefined
      return new AfterWriteTemplate(value, row)
    }
    // Resolved already, in the first pass: never read a second time.
    if (context.resultPass === 'after') return value
    if (context.blank) return resolveUnknownAware(value, context, context.blank)
    return resolveString(value, context)
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveValue(item, context))
  }

  if (value !== null && typeof value === 'object') {
    const resolved: Record<string, unknown> = {}
    // AFTER THE WRITE. A `write` action's `onSuccess` runs once the write has
    // succeeded and may read `result`, the record it returned
    // (`{{result.id}}`). Resolved now, with the rest of the action, a string
    // that reads `result` is left as written; the write resolves it then
    // (resolveAfterWrite). Every other string is read now — at the click,
    // inside its row — like the action's own values.
    // The same for a `capability` action (5.0): `result` is its JSON result.
    const writeAction = (value as { type?: unknown }).type === 'write' || (value as { type?: unknown }).type === 'capability'
    // WHICH CAPABILITY AN ACTION CALLS IS THE AUTHOR'S: a capability action's
    // `capability` and `action` are kept as written, never resolved, so data
    // can never choose them. (A `{{…}}` there names nothing the runtime calls.)
    const capabilityAction = (value as { type?: unknown }).type === 'capability'
    for (const [key, val] of Object.entries(value)) {
      if (capabilityAction && (key === 'capability' || key === 'action')) {
        resolved[key] = val
        continue
      }
      resolved[key] = resolveValue(
        val,
        writeAction && (key === 'onSuccess' || (key === 'onError' && (value as { type?: unknown }).type === 'write')) && context.resultPass !== 'after' ? { ...context, resultPass: 'before' } : context
      )
      // A link whose page is an expression (`href: "{{item.url}}"`) was left
      // as written by the host; now that its value is known, it is written in
      // the active router's form. Its value came from DATA, so it must be a
      // link and nothing else: `javascript:alert(1)` in a row is dropped and
      // the link has no href (safeDataLink). FAIL CLOSED: a value that is not
      // a string (a list, an object, a number, undefined while loading) is
      // no link either. Only a link that did not resolve — the template
      // left as written — stays as it is.
      // A link that reads `result` is held now and made safe after the write.
      const href = resolved[key]
      const written = val instanceof AfterWriteTemplate ? val.template : val
      if (
        typeof written === 'string' &&
        !(href instanceof AfterWriteTemplate) &&
        href !== written &&
        isExpressionLink(written) &&
        isLinkMember(key, value as Record<string, unknown>)
      ) {
        const safe = typeof href === 'string' ? safeDataLink(href) : undefined
        resolved[key] = safe === undefined ? undefined : context.linkHref ? context.linkHref(safe) : safe
      }
      // A link with an expression INSIDE it (`/{{state.x}}`) keeps the form
      // the author wrote: data never makes it another site (`//evil.com`) or
      // gives it a scheme (safeTemplateLink). The host wrote it for its router.
      else if (
        typeof written === 'string' &&
        typeof href === 'string' &&
        href !== written &&
        written.includes('{{') &&
        isLinkMember(key, value as Record<string, unknown>)
      ) {
        const safe = safeTemplateLink(written, href)
        // A page that holds an expression (`/{{…}}`) was left as written by
        // the host: written for the router now that it is known.
        resolved[key] = safe !== undefined && context.linkHref && linkPageIsExpression(written) && safe.startsWith('/') ? context.linkHref(safe) : safe
      }
    }
    return resolved
  }

  return value
}

/**
 * Resolve a value outside the block tree — an action, a link — against `data`
 * (the page scope, plus whatever the caller adds: `result` after a write),
 * with the same rules as a block prop: whole values keep their type, a link
 * member whose page is an expression is checked (safeDataLink) and written in
 * the router's form.
 */
export function resolveValueIn(
  value: unknown,
  data: Record<string, unknown>,
  options: {
    readonly linkHref?: LinkHref
    readonly locale?: string
    /** More helpers: the app's words, `t(id, vars?)` (messageHelpers). */
    readonly helpers?: Record<string, (...args: unknown[]) => unknown>
    /** The app's own capabilities (capability-modules.ts). */
    readonly capabilityScope?: CapabilityScope
  } = {}
): unknown {
  const context: ResolveContext = {
    ...createExpressionContext(data, options.helpers, options.locale, options.capabilityScope),
    ...(options.linkHref ? { linkHref: options.linkHref } : {}),
  }
  return resolveValue(value, context)
}

/**
 * A write's `onSuccess` actions once the write has succeeded: the strings
 * that read `result` — held as an AfterWriteTemplate when the action was
 * resolved (see AFTER THE WRITE) — resolved against `data`, which holds
 * `result`. Every string is a value the first pass produced and is not read a
 * second time, so a value that came from data stays as it came even when it
 * has braces and `result` in it.
 */
export function resolveAfterWrite<T>(
  actions: T,
  data: Record<string, unknown>,
  options: {
    readonly linkHref?: LinkHref
    readonly locale?: string
    readonly helpers?: Record<string, (...args: unknown[]) => unknown>
    /** The app's own capabilities (capability-modules.ts). */
    readonly capabilityScope?: CapabilityScope
  } = {}
): T {
  const context: ResolveContext = {
    ...createExpressionContext(data, options.helpers, options.locale, options.capabilityScope),
    ...(options.linkHref ? { linkHref: options.linkHref } : {}),
    resultPass: 'after',
  }
  return resolveValue(actions, context) as T
}

/**
 * A link template (`/confirmation?id={{result.id}}`, `{{item.url}}`)
 * resolved against `data`. A template whose page is an expression must come
 * out as a safe link (safeDataLink), else `undefined`; one that names its
 * page is the author's and only its expressions are filled in.
 */
export function resolveLinkTemplate(
  template: string,
  data: Record<string, unknown>,
  linkHref?: LinkHref,
  capabilityScope?: CapabilityScope
): string | undefined {
  const resolved = resolveValueIn({ successRedirect: template }, data, { ...(linkHref ? { linkHref } : {}), ...(capabilityScope ? { capabilityScope } : {}) }) as {
    successRedirect?: unknown
  }
  const out = resolved.successRedirect
  if (typeof out !== 'string') return undefined
  // An unresolvable expression is left as written; a link with braces in it
  // goes nowhere useful.
  return /\{\{/.test(out) ? undefined : out
}

// ============================================================
// BLOCK EXPRESSION RESOLUTION
// ============================================================

/**
 * Resolve all {{expression}} placeholders in a block tree.
 *
 * Creates a deep copy of the blocks with all string prop values
 * containing expressions resolved against the provided data context.
 *
 * @param blocks - Block array to resolve
 * @param data - Data context (keyed by source ID, plus 'state')
 * @param helpers - Optional additional helper functions
 * @param options.linkHref - Writes a resolved in-app link in the host's router
 *   form; applied to links whose page is an expression (see links.ts)
 * @param options.literalProps - Per block type, the props left as written
 *   (`bindable: false`; see literalPropsOf)
 * @param options.locale - The app's locale (BCP 47) dates and numbers are
 *   written in; absent, the visitor's
 * @param options.capabilityScope - The app's own capabilities; absent, the
 *   page's registry
 * @returns New block array with resolved prop values
 */
export function resolveBlockExpressions(
  blocks: readonly Block[],
  data: Record<string, unknown>,
  helpers?: Record<string, (...args: unknown[]) => unknown>,
  options: { readonly linkHref?: LinkHref; readonly literalProps?: LiteralProps; readonly boundFrom?: BoundFrom; readonly booleanProps?: BooleanProps; readonly stateSeeds?: StateSeeds; readonly locale?: string; readonly capabilityScope?: CapabilityScope } = {}
): Block[] {
  const context: ResolveContext = {
    ...createExpressionContext(data, helpers, options.locale, options.capabilityScope),
    ...(options.linkHref ? { linkHref: options.linkHref } : {}),
    ...(options.literalProps && options.literalProps.size > 0 ? { literalProps: options.literalProps } : {}),
    ...(options.boundFrom && options.boundFrom.size > 0 ? { boundFrom: options.boundFrom } : {}),
    ...(options.booleanProps && options.booleanProps.size > 0 ? { booleanProps: options.booleanProps } : {}),
    ...(options.stateSeeds && options.stateSeeds.size > 0 ? { stateSeeds: options.stateSeeds } : {}),
  }
  const pending = pendingSourcesOf(data)
  return blocks
    .map((block) => resolveBlock(block, pending.size > 0 ? { ...context, pending } : context, false))
    .filter((b): b is Block => b !== null)
}

/**
 * A block may carry a conditional-visibility expression — `visibleWhen` (or the
 * shorthand `if`) — a template string evaluated against surface state/data. When
 * it resolves falsy the block (and its subtree) is omitted from the render
 * entirely. This drives state-driven UI in the blocks-array receipt path:
 * form↔success toggles, wizard steps, "show X only when {{state.y}}". The
 * companion is a `setState` action (e.g. a form's onSubmitAction) flipping state.
 *
 * Falsy = empty string, 'false', 'undefined', 'null', '0', NaN or a falsy primitive.
 */
function isFalsyCondition(value: unknown): boolean {
  if (value == null || value === false) return true
  if (typeof value === 'string') {
    const t = value.trim().toLowerCase()
    return t === '' || t === 'false' || t === 'undefined' || t === 'null' || t === '0'
  }
  if (typeof value === 'number') return value === 0 || Number.isNaN(value)
  return false
}

/**
 * Evaluate a `visibleWhen` / `if` condition. Unlike a prop, a condition that
 * cannot be evaluated has NO fallback value: a prop keeps its raw template so
 * the author can see it, but a raw template in a condition is a non-empty
 * string — truthy — and the block would show forever (a "no results" empty
 * state beside the results). FAIL CLOSED: not evaluable means hidden.
 */
function evaluateCondition(
  condition: string,
  context: ExpressionContext
): { ok: true; value: unknown } | { ok: false; error: string } {
  const whole = WHOLE_VALUE_PATTERN.exec(condition)
  if (whole) {
    const r = evaluate((whole[1] ?? '').trim(), context)
    return r.success ? { ok: true, value: r.value } : { ok: false, error: r.error }
  }
  if (HAS_EXPRESSION_PATTERN.test(condition)) {
    const r = interpolate(condition, context)
    return r.success ? { ok: true, value: r.value } : { ok: false, error: r.error }
  }
  return { ok: true, value: condition }
}

/** One warning per block + condition, not one per render. */
const warnedConditions = new Set<string>()

function warnUnevaluable(blockId: string, condition: string, error: string): void {
  const nodeEnv = typeof process !== 'undefined' ? process.env?.['NODE_ENV'] : undefined
  if (nodeEnv === 'production') return
  const key = `${blockId}|${condition}`
  if (warnedConditions.has(key)) return
  if (warnedConditions.size > 500) warnedConditions.clear()
  warnedConditions.add(key)
  console.warn(
    `[surface] block "${blockId}": visibleWhen ${JSON.stringify(condition)} could not be evaluated, so the block is HIDDEN. ${error}`
  )
}

/** The block that gathers its descendants' fields into one submission. */
function isFormBlock(block: Block): boolean {
  const type = String((block as { type?: unknown }).type ?? '')
  return type === 'form' || type.endsWith('/form')
}

/** `layout.hidden` is responsive; every breakpoint, so no authored one wins. */
const HIDDEN_AT_EVERY_BREAKPOINT: Readonly<Record<string, boolean>> = Object.freeze(
  Object.fromEntries(BREAKPOINT_ORDER.map((bp) => [bp, true]))
)

/**
 * Hidden but still mounted: the wrapper gets `display: none` through the
 * block's own layout (`layout.hidden`, the same switch the responsive layout
 * uses), so the renderer keeps the subtree — and its inputs — in the DOM.
 */
function hideInPlace(block: Block): Block {
  const layout = block.layout as unknown as Record<string, unknown> | undefined
  return { ...block, layout: { ...(layout ?? {}), hidden: HIDDEN_AT_EVERY_BREAKPOINT } } as Block
}

// ============================================================
// UNKNOWN: A SOURCE THAT HAS NOT ANSWERED
// ============================================================

/**
 * A BLOCK THAT DEPENDS ON A SOURCE THAT HAS NOT ANSWERED IS UNKNOWN.
 *
 * Until a source answers, the page has no rows and no record for it; read as
 * "nothing", every condition on it comes out as if the source had answered
 * with nothing: `!(find(projects, 'id', state.id))` is true and "No such
 * project" is drawn — in the static first frame (baked into `index.html`) and
 * in the live page while it loads — until the data lands and the text goes.
 *
 * So a block whose `visibleWhen`/`if` or `repeat` READS a pending source is
 * neither shown nor hidden: it is drawn as its wrapper — layout, so its place
 * in the page is kept — with no content and `data-pwf-pending` (PENDING;
 * renderer.tsx). When the source answers, the block resolves as it always
 * did: shown with its content, or not drawn at all. A source that answered
 * with zero rows has answered: the empty state shows.
 *
 * A TEXT (A PROP) THAT READS A PENDING SOURCE resolves to nothing, not to what
 * the source would say if it were empty: `{{length(items)}} items` is not
 * "0 items", and a whole-value `{{length(items)}}` is not 0. The block is drawn
 * with its other props — a navbar keeps its links when one of its figures
 * waits for a source, a select keeps its label — so the page keeps every
 * word that does not depend on the data.
 *
 * "Reads" is what the evaluation actually reached (ExpressionContext.onRead),
 * so `!__loading.s && length(s) == 0` reads no `s` while `s` loads: the
 * short-circuit never gets to it.
 *
 * AUTHORS' OWN GUARDS STAY AS THEY ARE. A block that reads a `__` name
 * (`__loading`, `__anyLoading`, `__idle`, `__errors`, `__notFound`, …) in any
 * of its expressions is guarding itself; it is resolved exactly as before.
 *
 * Content that reads no pending source — static text, a heading, a block bound
 * to state — is drawn as before, so a public page keeps its text for search
 * engines.
 */
const PENDING: unique symbol = Symbol.for('pwfabric.pending')

/** True for a block drawn as its wrapper only, because it reads a source that has not answered. */
export function isPendingBlock(block: Block | undefined): boolean {
  return (block as { [PENDING]?: unknown } | undefined)?.[PENDING] === true
}

const NO_SOURCES: ReadonlySet<string> = new Set()

/**
 * The sources that are loading and have not answered: no rows bound, no HTTP
 * status, no failure code. A source being refreshed still has the rows of its
 * last answer and is not pending (a filter change does not blank the list).
 * Read from the page scope's loading flags; a host that gives none has none.
 */
export function pendingSourcesOf(data: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const loading = data['__loading']
  if (!loading || typeof loading !== 'object') return NO_SOURCES
  const status = data['__status'] as Record<string, unknown> | undefined
  const codes = data['__errorCodes'] as Record<string, unknown> | undefined
  let out: Set<string> | undefined
  for (const [id, flag] of Object.entries(loading)) {
    if (flag !== true) continue
    if (data[id] != null || status?.[id] != null || codes?.[id] != null) continue
    ;(out ??= new Set()).add(id)
  }
  return out ?? NO_SOURCES
}

/** A read of a `__` name is the author looking at a source's state: a guard. */
function readsUnknown(reads: ReadonlySet<string>, pending: ReadonlySet<string> | undefined): boolean {
  if (!pending || pending.size === 0) return false
  let unanswered = false
  for (const name of reads) {
    if (name.startsWith('__')) return false
    if (pending.has(name)) unanswered = true
  }
  return unanswered
}

/** The names a string's expressions read. */
function readsOf(value: string, context: ResolveContext): ReadonlySet<string> {
  const out = new Set<string>()
  resolveString(value, { ...context, onRead: (name) => out.add(name) })
  return out
}

/**
 * A string resolved with the unanswered sources in `blank`: one that reads
 * any of them is unknown and comes out as nothing — `undefined` for a whole
 * value, an empty string for a template — never as the source's emptiness.
 */
function resolveUnknownAware(value: string, context: ResolveContext, blank: ReadonlySet<string>): unknown {
  const seen = new Set<string>()
  const out = resolveString(value, { ...context, onRead: (name) => seen.add(name) })
  for (const name of seen) if (blank.has(name)) return WHOLE_VALUE_PATTERN.test(value) ? undefined : ''
  return out
}

/** The block as its wrapper only: no content, no children, marked pending. */
function pendingBlock(block: Block, props: Record<string, unknown> | undefined): Block {
  const { repeat: _repeat, children: _children, ...rest } = block as Block & { repeat?: unknown }
  return { ...(rest as Block), ...(props ? { props } : {}), [PENDING]: true } as Block
}

/**
 * Resolve expressions in a single block and its children recursively.
 * Returns null when the block's `visibleWhen`/`if` condition resolves falsy
 * (or cannot be evaluated — see evaluateCondition).
 *
 * A reserved surface-state key `__show:<blockId>` (written by `showBlock`/
 * `hideBlock` actions) acts as a visibility OVERRIDE that is checked BEFORE
 * the `visibleWhen`/`if` template evaluation:
 *   - `true`  → block is forced VISIBLE (visibleWhen/if skipped)
 *   - `false` → block is forced HIDDEN
 *   - absent  → fall through to the visibleWhen/if logic
 *
 * The key is read directly from the context data (not via the template
 * evaluator) because the colon in `__show:<id>` breaks the path grammar.
 *
 * INSIDE A FORM, HIDDEN MEANS HIDDEN — NOT UNMOUNTED. A wizard is
 * one `form` whose steps are sections gated by `visibleWhen: {{state.step == N}}`.
 * The form block gathers its values from the DOM (`new FormData(form)`), so an
 * unmounted step contributed nothing: the RSVP wizard submitted an empty
 * record, and going "back" remounted step 1 with empty inputs. A block under a
 * form is therefore kept in the tree with `layout.hidden` (display:none) — its
 * inputs keep their values and stay part of the submission. The form itself,
 * and everything outside forms, still unmounts as before.
 */
function resolveBlock(block: Block, context: ResolveContext, insideForm: boolean): Block | null {
  const stateMap = context.data['state'] as Record<string, unknown> | undefined
  const override = stateMap?.[`__show:${block.id}`]
  let hidden = override === false
  // What this block's own expressions read (UNKNOWN); only watched while a
  // source is pending. Children get the plain context: they watch their own.
  const reads = context.pending && context.pending.size > 0 ? new Set<string>() : undefined
  const tracked: ResolveContext = reads ? { ...context, onRead: (name) => reads.add(name) } : context
  if (override !== true && override !== false) {
    const condition = (block as { visibleWhen?: unknown; if?: unknown }).visibleWhen
      ?? (block as { visibleWhen?: unknown; if?: unknown }).if
    if (typeof condition === 'string' && condition.trim()) {
      const r = evaluateCondition(condition, tracked)
      if (!r.ok) {
        warnUnevaluable(block.id, condition, r.error)
        hidden = true
      } else if (isFalsyCondition(r.value)) {
        hidden = true
      }
    }
  }
  if (reads && readsUnknown(reads, context.pending)) {
    // The condition reads a source that has not answered, so neither branch
    // is drawn — unless the block guards itself somewhere (a `__` read in a
    // prop or its `repeat`), which is collected here.
    const own = ownExpressionReads(block, tracked)
    if (readsUnknown(reads, context.pending)) return pendingBlock(block, own)
  }
  if (hidden && !insideForm) return null

  const resolved = resolveVisibleBlock(block, context, tracked, reads, insideForm || isFormBlock(block))
  return hidden ? hideInPlace(resolved) : resolved
}

/** Resolve a block's own props and `repeat` only to learn what they read (into `tracked`'s collector). */
function ownExpressionReads(block: Block, tracked: ResolveContext): Record<string, unknown> | undefined {
  const props = block.props ? resolveProps(block, block.props, tracked) : block.props
  const repeatExpr = (block as { repeat?: unknown }).repeat
  if (typeof repeatExpr === 'string' && repeatExpr.trim()) resolveValue(repeatExpr, tracked)
  return props
}

function resolveVisibleBlock(
  block: Block,
  context: ResolveContext,
  tracked: ResolveContext,
  reads: ReadonlySet<string> | undefined,
  insideForm: boolean
): Block {
  let resolvedProps = block.props ? resolveProps(block, block.props, tracked) : block.props
  const repeatExpr = (block as { repeat?: unknown }).repeat
  const repeats = typeof repeatExpr === 'string' && repeatExpr.trim() !== '' && !!block.children?.length
  const repeated = repeats ? resolveValue(repeatExpr, tracked) : undefined
  if (reads && context.pending && readsUnknown(reads, context.pending)) {
    // Over a source that has not answered a repeat is unknown, not empty.
    if (repeats && readsUnknown(readsOf(repeatExpr as string, tracked), context.pending)) return pendingBlock(block, resolvedProps)
    // A prop that reads one is unknown, not empty (UNKNOWN): those strings, to nothing.
    if (block.props) resolvedProps = resolveProps(block, block.props, { ...context, blank: context.pending })
  }

  // Item-template expansion (repeat + {{item.*}} scope): a block carrying a
  // block-level `repeat` expression treats its authored children as a PER-ITEM
  // TEMPLATE. The binding resolves to an array; for each element the template
  // subtree is cloned and re-resolved with `item` and `index` added to the
  // expression context — so `{{item.Title}}` / `{{index}}` resolve per row.
  // Cloned block ids get a `--<index>` suffix (unique React keys /
  // data-block-id). Without `repeat` nothing changes (children resolve
  // normally, byte-identical to the previous behavior); a non-array binding
  // (source still loading) expands to zero children rather than leaking the
  // raw template. First consumer: the repeater block family — but the
  // contract is deliberately block-agnostic (a plain container can repeat).
  if (repeats) {
    const items = Array.isArray(repeated) ? repeated : []
    const template = block.children
    const expanded: Block[] = []
    // While the list loads, its skeleton; when it is empty, its empty state
    // (5.0: `repeatLoading`, `repeatEmpty`). Each copy gets its own ids.
    const extra = block as Block & { repeatEmpty?: readonly Block[]; repeatLoading?: { when: string; count?: number; blocks: readonly Block[] } }
    const loadingWhen = extra.repeatLoading ? resolveValue(extra.repeatLoading.when, context) : undefined
    const stand = (blocks: readonly Block[], tag: string): void => {
      for (const child of blocks) {
        const one = resolveBlock(suffixTag(child, tag), context, insideForm)
        if (one) expanded.push(one)
      }
    }
    if (extra.repeatLoading && loadingWhen !== undefined && loadingWhen !== null && loadingWhen !== false && loadingWhen !== '' && loadingWhen !== 'false' && loadingWhen !== 0) {
      const count = Math.min(Math.max(extra.repeatLoading.count ?? 1, 1), 50)
      for (let i = 0; i < count; i++) stand(extra.repeatLoading.blocks, `loading-${i}`)
      const { repeat: _r, repeatEmpty: _e, repeatLoading: _l, ...rest } = extra
      return withRow(markRepeatExpanded({ ...(rest as Block), props: resolvedProps, children: expanded }), context.row)
    }
    if (items.length === 0 && extra.repeatEmpty?.length) {
      stand(extra.repeatEmpty, 'empty')
      const { repeat: _r, repeatEmpty: _e, repeatLoading: _l, ...rest } = extra
      return withRow(markRepeatExpanded({ ...(rest as Block), props: resolvedProps, children: expanded }), context.row)
    }
    for (let index = 0; index < items.length; index++) {
      const itemContext: ResolveContext = {
        ...context,
        data: { ...context.data, item: items[index], index },
        row: { item: items[index], index },
      }
      for (const child of template) {
        const clone = resolveBlock(suffixIds(child, index), itemContext, insideForm)
        if (clone) expanded.push(clone)
      }
    }
    const { repeat: _repeat, repeatEmpty: _empty, repeatLoading: _loading, ...rest } = block as Block & { repeat?: unknown; repeatEmpty?: unknown; repeatLoading?: unknown }
    return withRow(markRepeatExpanded({ ...(rest as Block), props: resolvedProps, children: expanded }), context.row)
  }

  if (block.children) {
    return withRow(
      {
        ...block,
        props: resolvedProps,
        children: block.children
          .map((child) => resolveBlock(child, context, insideForm))
          .filter((b): b is Block => b !== null),
      },
      context.row
    )
  }

  return withRow(
    {
      ...block,
      props: resolvedProps,
    },
    context.row
  )
}

/**
 * A BLOCK DRAWN FOR A ROW REMEMBERS THE ROW (envelope, behaviors).
 *
 * A block's props read `{{item.*}}` and `{{index}}` inside a `repeat`; a
 * behavior aimed at that block is resolved when its event fires, against the
 * page scope — which has no `item`, so a per-row write (delete this cart
 * line) could not be said. The resolved block carries its row under a symbol
 * key (it survives spread, never reaches JSON, like REPEAT_EXPANDED), and the
 * dispatcher adds `item` and `index` to a behavior's scope from the block
 * the event came from (`rowScopeOf`). In a nested repeat it is the innermost
 * row, the one the block's own props read.
 */
const ROW_SCOPE: unique symbol = Symbol.for('pwfabric.rowScope')

function withRow(block: Block, row: RowScope | undefined): Block {
  return row ? ({ ...block, [ROW_SCOPE]: row } as Block) : block
}

/** The row a resolved block was drawn for, or undefined outside a `repeat`. */
export function rowScopeOf(block: Block | undefined): RowScope | undefined {
  return (block as { [ROW_SCOPE]?: RowScope } | undefined)?.[ROW_SCOPE]
}

/**
 * A block's props, resolved — except those its manifest declares
 * `bindable: false`, which are copied as written: a code sample that shows
 * `{{state.x}}` must show those braces, not the value.
 */
function resolveProps(block: Block, given: Record<string, unknown>, context: ResolveContext): Record<string, unknown> {
  const resolved = withUnansweredFalse(block, given, resolveAuthorProps(block, given, context), context)
  // A control with only `stateKey` shows what state already holds (a select's
  // choice seeded from the address): its `value` (`defaultValue` for a block
  // that takes no `value`) is the key's value,
  // an own key of state only, when the author wrote neither value nor default.
  // Put on the RESULT, never resolved: state is the visitor's data, and a
  // `{{…}}` in it (an address `?q={{me.email}}`) is text, not an expression.
  const seeded = stateSeedOf(block, given, context)
  return seeded !== undefined ? { ...resolved, [context.stateSeeds!.get(block.type)!]: seeded } : resolved
}

/**
 * A BOOLEAN PROP THAT READS A SOURCE WITH NO ANSWER YET is `false`, as a
 * `visibleWhen` reading it is. It resolved to nothing, so the block's default
 * applied: a form's `showSubmit: "{{rows.length > 0}}"` drew the button during
 * the first load while the same expression in `visibleWhen` hid its block.
 * A prop that LOCKS (`disabledWhen`, `readOnly`, `submittingWhen`) is `true`
 * instead: while the answer is out, the control stays locked, never open.
 */
function withUnansweredFalse(block: Block, given: Record<string, unknown>, resolved: Record<string, unknown>, context: ResolveContext): Record<string, unknown> {
  const booleans = context.booleanProps?.get(block.type)
  const blank = context.blank
  if (!booleans || !blank || blank.size === 0) return resolved
  let out = resolved
  for (const key of booleans) {
    const written = given[key]
    if (typeof written !== 'string' || !written.includes('{{')) continue
    const seen = new Set<string>()
    const { blank: _blank, ...plain } = context
    resolveString(written, { ...plain, onRead: (name) => seen.add(name) })
    if (![...seen].some((name) => blank.has(name))) continue
    if (out === resolved) out = { ...resolved }
    out[key] = LOCKING_PROP.test(key)
  }
  return out
}

/** A boolean prop that locks (`disabled…`, `readOnly…`, `locked…`, `submittingWhen`): unanswered, it locks. */
const LOCKING_PROP = /^(?:disabled|readOnly|readonly|locked|submitting)/

/** The value a stateKey seeds (see resolveProps), or undefined: a copy, so nothing of it is resolved or shared. */
function stateSeedOf(block: Block, given: Record<string, unknown>, context: ResolveContext): unknown {
  if (!context.stateSeeds?.has(block.type)) return undefined
  if (typeof given['stateKey'] !== 'string' || given['stateKey'] === '' || given['value'] !== undefined || given['defaultValue'] !== undefined) return undefined
  const state = (context as { data?: Record<string, unknown> }).data?.['state']
  const key = given['stateKey'] as string
  if (state === null || typeof state !== 'object' || !Object.prototype.hasOwnProperty.call(state, key)) return undefined
  const v = (state as Record<string, unknown>)[key]
  if (typeof v === 'string' || typeof v === 'number') return v
  if (Array.isArray(v)) return v.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
  return undefined
}

/** The author's props, resolved: bounds, literal props, expressions. */
function resolveAuthorProps(block: Block, given: Record<string, unknown>, context: ResolveContext): Record<string, unknown> {
  // A prop that may bind only some roots (`bindableFrom`): a binding that reads
  // another is not resolved, and the prop is left out. Data read from a
  // source must not reach a prop the block acts on (a toast's posts, a
  // table's row actions). `pwf validate` refuses it (BLOCK_PROP_BINDING_SOURCE).
  const bounds = context.boundFrom?.get(block.type)
  let props = given
  if (bounds) {
    for (const [key, allowed] of bounds) {
      if (!(key in props)) continue
      const outside = rootsOutside(props[key], allowed)
      if (outside.length === 0) continue
      if (props === given) props = { ...given }
      delete props[key]
      console.warn(`[pwfabric] ${block.type} "${block.id}": ${key} may bind only ${allowed.length ? allowed.join(', ') : 'helpers'}, and reads ${outside.join(', ')}; it is left out`)
    }
  }
  const literal = context.literalProps?.get(block.type)
  if (!literal) return resolveValue(props, context) as Record<string, unknown>
  const bound: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(props)) if (!literal.has(key)) bound[key] = val
  const resolved = resolveValue(bound, context) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(props)) out[key] = literal.has(key) ? val : resolved[key]
  return out
}

/**
 * THE BLOCK THAT EXPANDED A REPEAT OWNS ITS CLONES' LAYOUT.
 *
 * `repeat` is stripped from the resolved block, so the renderer could no
 * longer tell a repeater from any other parent: every clone got the surface
 * default `gridColumn: span 12`, and inside the repeater's own grid
 * (`repeat(auto-fit, minmax(…))`) a 12-column span put each item on a row of
 * its own — every repeater wall rendered as one column. The mark survives
 * object spread (an own enumerable symbol key) and never reaches JSON, so the
 * surface document is unchanged; the renderer reads it through
 * `isRepeatExpanded` and leaves the clones to the parent's own grid.
 */
const REPEAT_EXPANDED: unique symbol = Symbol.for('pwfabric.repeatExpanded')

function markRepeatExpanded(block: Block): Block {
  return { ...block, [REPEAT_EXPANDED]: true } as Block
}

/** True when this resolved block expanded a `repeat` — its children are clones. */
export function isRepeatExpanded(block: Block | undefined): boolean {
  return (block as { [REPEAT_EXPANDED]?: unknown } | undefined)?.[REPEAT_EXPANDED] === true
}

/**
 * Deep-clone a template subtree, suffixing every block id with `--<index>` so
 * expanded clones stay unique across rows (React keys, data-block-id lookups,
 * label htmlFor targets).
 */
/** A stand-in copy's ids: `<id>--<tag>`, down the tree. */
function suffixTag(block: Block, tag: string): Block {
  return {
    ...block,
    id: `${block.id}--${tag}`,
    ...(block.children ? { children: block.children.map((c) => suffixTag(c, tag)) } : {}),
  }
}

function suffixIds(block: Block, index: number): Block {
  return {
    ...block,
    id: `${block.id}--${index}`,
    ...(block.children
      ? { children: block.children.map((c) => suffixIds(c, index)) }
      : {}),
  }
}
