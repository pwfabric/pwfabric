/**
 * Expression Evaluator for Data Binding
 *
 * Enhanced expression evaluation for data binding in surfaces
 *
 * This module extends the base expression evaluator with:
 * - Arithmetic operations (+, -, *, /, %)
 * - Data/state/params context separation
 * - Dependency extraction for reactive updates
 * - Safe null-coalescing operators
 *
 * @module @pwfabric/runtime/binding/expression
 */

import { hasOwnData, ownName, ownProperty } from './own-property.js'
import { applyEntityQuery, matchesEntityFilter, matchesSearch, searchWordsOf } from '../entity/apply-query.js'
import type { EntityFilter } from '../entity/types.js'
import { CALENDAR_HELPERS, namedDateHelpers } from './date-helpers.js'
import { PAGE_CAPABILITIES, type CapabilityScope } from '../capability-modules.js'

// ============================================================
// EXPRESSION CONTEXT
// ============================================================

/**
 * Context for expression evaluation in data binding
 */
export interface BindingExpressionContext {
  /** Data from data sources */
  readonly data: Record<string, unknown>
  /** State from state stores */
  readonly state: Record<string, unknown>
  /** URL/route parameters */
  readonly params: Record<string, unknown>
  /** Custom helper functions */
  readonly helpers?: Record<string, (...args: unknown[]) => unknown>
}

/**
 * Result of expression evaluation
 */
export type ExpressionEvalResult<T = unknown> =
  | { readonly success: true; readonly value: T }
  | { readonly success: false; readonly error: string }

// ============================================================
// EXPRESSION EVALUATOR INTERFACE
// ============================================================

/**
 * Expression evaluator interface for data binding
 */
export interface ExpressionEvaluator {
  /**
   * Evaluate an expression in the given context
   */
  evaluate(expression: string, context: BindingExpressionContext): unknown

  /**
   * Check if a value is an expression (contains {{...}})
   */
  isExpression(value: unknown): boolean

  /**
   * Extract dependencies from an expression for reactive updates
   */
  extractDependencies(expression: string): ExpressionDependency[]

  /**
   * Interpolate expressions in a template string
   */
  interpolate(template: string, context: BindingExpressionContext): string
}

/**
 * Dependency extracted from an expression
 */
export interface ExpressionDependency {
  /** The source of the dependency */
  readonly source: 'data' | 'state' | 'params'
  /** The path within the source */
  readonly path: string
}

// ============================================================
// PATH RESOLUTION
// ============================================================

/**
 * Read one named property off a value, stepping into a list of one record.
 *
 * A LIST SOURCE ALWAYS BINDS AS A LIST (DataBoundSurfaceRenderer): a `rest`,
 * `entity` or `graphql` source answering with ONE object is bound as `[obj]`,
 * so `{{src[0].field}}` and `{{src.length}}` behave the same whatever the
 * endpoint returned. But a detail page is authored as `{{product.title}}`, and
 * a property read on an array finds nothing — such a page would render blank
 * (`{{rows.name}}` → empty while `{{rows[0].name}}` → "banana").
 *
 * So: when the value is an array of EXACTLY ONE element and the array itself
 * does not carry the key as its own (not `length`, not an index), the read
 * continues into that one element. A list of two or more is a list — its
 * `.title` stays undefined, as it always was. Both evaluators (this one and
 * surface/expression) read properties through here, so a path means the same
 * thing in a binding and in a block prop.
 *
 * OWN DATA ONLY ({@link ownProperty}). A field named like a method of a list
 * (`entries`, `keys`, `map`) used to find that method on the list of one
 * (`length(x.entries)` was 0), and `x.constructor` reached a function.
 */
export function readProperty(target: unknown, key: string): unknown {
  if (target === null || target === undefined || typeof target !== 'object') return undefined
  if (Array.isArray(target) && target.length === 1 && !hasOwnData(target, key)) return ownProperty(target[0], key)
  return ownProperty(target, key)
}


/**
 * Resolve a dotted path in an object, handling nested properties and array indices
 *
 * @example
 * resolvePath({ user: { name: 'John' } }, 'user.name') // 'John'
 * resolvePath({ items: ['a', 'b'] }, 'items[0]') // 'a'
 * resolvePath({ users: [{ name: 'John' }] }, 'users[0].name') // 'John'
 */
export function resolvePath(obj: unknown, path: string): unknown {
  if (!path || typeof obj !== 'object' || obj === null) {
    return undefined
  }

  const parts = parsePath(path)
  let current: unknown = obj

  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined
    }

    if (part.type === 'property') {
      if (typeof current === 'object') {
        current = readProperty(current, part.key)
      } else {
        return undefined
      }
    } else if (part.type === 'index') {
      if (Array.isArray(current)) {
        current = current[part.index]
      } else {
        return undefined
      }
    }
  }

  return current
}

/**
 * Parsed path segment
 */
type PathSegment = { type: 'property'; key: string } | { type: 'index'; index: number }

/**
 * Parse a path string into segments
 */
function parsePath(path: string): PathSegment[] {
  const segments: PathSegment[] = []
  // Match property names and array indices: foo, [0], foo[0], foo.bar[1].baz
  //
  // A HYPHEN is a name CHARACTER. With `\w+` it would be a boundary, and since
  // source ids are hyphenated, `hero-stats.0.text` would split into FOUR
  // segments (`hero`,`stats`,`0`,`text`) instead of three and never resolve.
  // The sibling resolver (surface/expression.ts) accepts hyphenated ids too:
  // its path regex is `/^[\w\-.[\]]+$/`.
  const regex = /([\w-]+)|\[(\d+)\]/g
  let match: RegExpExecArray | null

  while ((match = regex.exec(path)) !== null) {
    if (match[1] !== undefined) {
      // Property name
      segments.push({ type: 'property', key: match[1] })
    } else if (match[2] !== undefined) {
      // Array index
      segments.push({ type: 'index', index: parseInt(match[2], 10) })
    }
  }

  return segments
}

// ============================================================
// EXPRESSION PARSER — ONE GRAMMAR FOR BOTH EVALUATORS
// ============================================================
//
// This token parser (bindings, computed values) also serves
// surface/expression.ts (every block prop and every `visibleWhen`). A separate
// regex/`split` evaluator there would drift in the ways that matter most to
// generated apps:
//
//   - the surface one had no parentheses, no arithmetic, no method calls — an
//     expression it could not read came back as the raw `{{…}}` string, which
//     a `visibleWhen` then counted as TRUE, so the block always showed;
//   - it split helper arguments on every comma, so `join(xs, ', ')` joined
//     with `""`.
//
// Now there is one tokenizer, one parser producing an AST, and one evaluator.
// What differs between the two callers is only how a NAME resolves (see
// `NameResolver`) and two lexical options kept for backward compatibility.
//
// STRICT BY DESIGN. An unknown character, an unterminated string, a trailing
// token or a call to something that is not a helper is an ERROR, not a partial
// value. The previous parser skipped unknown characters and ignored whatever
// followed the first complete expression (`5-3` evaluated to 5) — a silent
// wrong answer is the failure class this exists to end. Callers decide what an
// error means: a block prop keeps its raw template, a `visibleWhen` hides.
//
// `&&`, `||`, `??` and `?:` SHORT-CIRCUIT, because evaluation walks the AST:
// `isEmpty(x) || x.length > 3` never evaluates the right side when the left
// already decided.

type TokenType =
  | 'number'
  | 'string'
  | 'literal'
  | 'identifier'
  | 'operator'
  | 'paren'
  | 'bracket'
  | 'brace'
  | 'dot'
  | 'comma'
  | 'question'
  | 'colon'

interface Token {
  type: TokenType
  value: unknown
  raw: string
}

/** Lexical options — the only grammar differences between the two callers. */
export interface ExpressionSyntaxOptions {
  /**
   * `hero-stats-data.0.text` is ONE name. Surface data-source ids are
   * hyphenated, and the surface evaluator always read them as paths, so in
   * that mode a `-` between two name characters with no space around it is
   * part of the name. Subtraction needs spaces there: `a - b`.
   */
  readonly hyphenNames?: boolean
  /** The binding evaluator has always read the literal `undefined` as `null`. */
  readonly undefinedAsNull?: boolean
}

const MULTI_OPS = ['===', '!==', '>=', '<=', '==', '!=', '&&', '||', '??'] as const
const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '>', '<', '!'])

/** A token after which a `-` is binary minus, not the sign of a number. */
function endsValue(t: Token | undefined): boolean {
  if (!t) return false
  if (t.type === 'number' || t.type === 'string' || t.type === 'literal' || t.type === 'identifier') return true
  return (t.type === 'paren' && t.value === ')') || (t.type === 'bracket' && t.value === ']')
}

function tokenize(expr: string, opts: ExpressionSyntaxOptions): Token[] {
  const tokens: Token[] = []
  let i = 0
  const nameChar = /[\w$]/

  const readName = (allowLeadingDigit: boolean): string => {
    let name = ''
    while (i < expr.length) {
      const c = expr.charAt(i)
      if (nameChar.test(c)) {
        name += c
        i++
        continue
      }
      // a hyphen joins two name characters (`hero-stats`) in hyphenNames mode
      if (
        opts.hyphenNames &&
        c === '-' &&
        name.length > 0 &&
        /[\w$]/.test(expr.charAt(i + 1))
      ) {
        name += c
        i++
        continue
      }
      break
    }
    if (!allowLeadingDigit && /^\d/.test(name)) throw new Error(`Unexpected number in name '${name}'`)
    return name
  }

  while (i < expr.length) {
    const ch = expr.charAt(i)
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const prev = tokens[tokens.length - 1]

    // A property name after a dot: digits (`items.0`) and keywords
    // (`item.default`, `row.null`) are names here, never literals.
    if (prev?.type === 'dot' && /[\w$]/.test(ch)) {
      const name = readName(true)
      tokens.push({ type: 'identifier', value: name, raw: name })
      continue
    }

    if (ch === "'" || ch === '"') {
      const quote = ch
      let value = ''
      i++
      let closed = false
      while (i < expr.length) {
        const c = expr.charAt(i)
        if (c === quote) {
          closed = true
          break
        }
        if (c === '\\' && i + 1 < expr.length) {
          i++
          const e = expr.charAt(i)
          value += e === 'n' ? '\n' : e === 't' ? '\t' : e
        } else {
          value += c
        }
        i++
      }
      if (!closed) throw new Error('Unterminated string literal')
      i++
      tokens.push({ type: 'string', value, raw: `${quote}${value}${quote}` })
      continue
    }

    // Numbers. A leading `-` is a sign only where a value cannot end —
    // `5-3` is subtraction, `-3` and `a * -3` are negative literals.
    if (/\d/.test(ch) || (ch === '-' && /\d/.test(expr.charAt(i + 1)) && !endsValue(prev))) {
      let num = ''
      if (ch === '-') {
        num = '-'
        i++
      }
      while (i < expr.length && /\d/.test(expr.charAt(i))) num += expr.charAt(i++)
      if (expr.charAt(i) === '.' && /\d/.test(expr.charAt(i + 1))) {
        num += expr.charAt(i++)
        while (i < expr.length && /\d/.test(expr.charAt(i))) num += expr.charAt(i++)
      }
      tokens.push({ type: 'number', value: parseFloat(num), raw: num })
      continue
    }

    if (/[a-zA-Z_$]/.test(ch)) {
      const name = readName(false)
      if (name === 'true') tokens.push({ type: 'literal', value: true, raw: name })
      else if (name === 'false') tokens.push({ type: 'literal', value: false, raw: name })
      else if (name === 'null') tokens.push({ type: 'literal', value: null, raw: name })
      else if (name === 'undefined')
        tokens.push({ type: 'literal', value: opts.undefinedAsNull ? null : undefined, raw: name })
      else tokens.push({ type: 'identifier', value: name, raw: name })
      continue
    }

    const multi = MULTI_OPS.find((op) => expr.startsWith(op, i))
    if (multi) {
      tokens.push({ type: 'operator', value: multi, raw: multi })
      i += multi.length
      continue
    }

    if (SINGLE_OPS.has(ch)) tokens.push({ type: 'operator', value: ch, raw: ch })
    else if (ch === '(' || ch === ')') tokens.push({ type: 'paren', value: ch, raw: ch })
    else if (ch === '[' || ch === ']') tokens.push({ type: 'bracket', value: ch, raw: ch })
    else if (ch === '{' || ch === '}') tokens.push({ type: 'brace', value: ch, raw: ch })
    else if (ch === '.') tokens.push({ type: 'dot', value: ch, raw: ch })
    else if (ch === ',') tokens.push({ type: 'comma', value: ch, raw: ch })
    else if (ch === '?') tokens.push({ type: 'question', value: ch, raw: ch })
    else if (ch === ':') tokens.push({ type: 'colon', value: ch, raw: ch })
    else throw new Error(`Unexpected character '${ch}' at ${i}`)
    i++
  }

  return tokens
}

// ---- AST ----------------------------------------------------------------

type Node =
  | { readonly k: 'lit'; readonly v: unknown }
  | { readonly k: 'name'; readonly name: string }
  | { readonly k: 'member'; readonly obj: Node; readonly prop: string }
  | { readonly k: 'index'; readonly obj: Node; readonly index: Node }
  | { readonly k: 'call'; readonly name: string; readonly args: readonly Node[] }
  | { readonly k: 'method'; readonly obj: Node; readonly name: string; readonly args: readonly Node[] }
  | { readonly k: 'unary'; readonly op: string; readonly arg: Node }
  | { readonly k: 'binary'; readonly op: string; readonly l: Node; readonly r: Node }
  | { readonly k: 'cond'; readonly test: Node; readonly then: Node; readonly else: Node }
  | { readonly k: 'array'; readonly items: readonly Node[] }
  | { readonly k: 'object'; readonly entries: readonly (readonly [string, Node])[] }

const BINARY_LEVELS: readonly (readonly string[])[] = [
  ['||'],
  ['&&'],
  ['??'],
  ['===', '!==', '==', '!='],
  ['>', '<', '>=', '<='],
  ['+', '-'],
  ['*', '/', '%'],
]

function parse(tokens: readonly Token[]): Node {
  let pos = 0
  const peek = (): Token | undefined => tokens[pos]
  const is = (type: TokenType, value?: unknown): boolean => {
    const t = tokens[pos]
    return t !== undefined && t.type === type && (value === undefined || t.value === value)
  }
  const expect = (type: TokenType, value: unknown, what: string): void => {
    if (!is(type, value)) throw new Error(`Expected ${what}`)
    pos++
  }

  const parseArgs = (close: string, closeType: TokenType): Node[] => {
    const args: Node[] = []
    if (is(closeType, close)) {
      pos++
      return args
    }
    for (;;) {
      args.push(parseTernary())
      if (is('comma')) {
        pos++
        continue
      }
      expect(closeType, close, `'${close}'`)
      return args
    }
  }

  function parseTernary(): Node {
    const test = parseBinary(0)
    if (!is('question')) return test
    pos++
    const then = parseTernary()
    expect('colon', ':', "':' in ternary expression")
    return { k: 'cond', test, then, else: parseTernary() }
  }

  function parseBinary(level: number): Node {
    const ops = BINARY_LEVELS[level]
    if (!ops) return parseUnary()
    let left = parseBinary(level + 1)
    for (;;) {
      const t = peek()
      if (!t || t.type !== 'operator' || !ops.includes(t.value as string)) return left
      pos++
      left = { k: 'binary', op: t.value as string, l: left, r: parseBinary(level + 1) }
    }
  }

  function parseUnary(): Node {
    if (is('operator', '!') || is('operator', '-') || is('operator', '+')) {
      const op = (tokens[pos++] as Token).value as string
      return { k: 'unary', op, arg: parseUnary() }
    }
    return parsePostfix()
  }

  function parsePostfix(): Node {
    let node = parsePrimary()
    for (;;) {
      if (is('dot')) {
        pos++
        const t = peek()
        if (!t || t.type !== 'identifier') throw new Error('Expected property name after .')
        pos++
        const name = t.value as string
        if (is('paren', '(')) {
          pos++
          node = { k: 'method', obj: node, name, args: parseArgs(')', 'paren') }
        } else {
          node = { k: 'member', obj: node, prop: name }
        }
      } else if (is('bracket', '[')) {
        pos++
        const index = parseTernary()
        expect('bracket', ']', "']'")
        node = { k: 'index', obj: node, index }
      } else if (is('paren', '(')) {
        throw new Error('Only helpers and safe methods can be called')
      } else {
        return node
      }
    }
  }

  function parsePrimary(): Node {
    const t = peek()
    if (!t) throw new Error('Unexpected end of expression')
    if (t.type === 'number' || t.type === 'string' || t.type === 'literal') {
      pos++
      return { k: 'lit', v: t.value }
    }
    if (t.type === 'identifier') {
      pos++
      const name = t.value as string
      if (is('paren', '(')) {
        pos++
        return { k: 'call', name, args: parseArgs(')', 'paren') }
      }
      return { k: 'name', name }
    }
    if (is('paren', '(')) {
      pos++
      const inner = parseTernary()
      expect('paren', ')', "')'")
      return inner
    }
    if (is('bracket', '[')) {
      pos++
      return { k: 'array', items: parseArgs(']', 'bracket') }
    }
    if (is('brace', '{')) {
      // `{ name: expr, 'a key': expr }` — the values a message fills in,
      // `t('cart.count', { n: items.length })`.
      pos++
      const entries: [string, Node][] = []
      if (is('brace', '}')) {
        pos++
        return { k: 'object', entries }
      }
      for (;;) {
        const key = peek()
        if (!key || (key.type !== 'identifier' && key.type !== 'string')) throw new Error(`Expected a name in an object, got '${key?.raw ?? 'end'}'`)
        pos++
        expect('colon', ':', "':' after an object key")
        entries.push([String(key.value), parseTernary()])
        if (is('comma')) {
          pos++
          continue
        }
        expect('brace', '}', "'}'")
        return { k: 'object', entries }
      }
    }
    throw new Error(`Unexpected token '${t.raw}'`)
  }

  const root = parseTernary()
  if (pos < tokens.length) throw new Error(`Unexpected token '${(tokens[pos] as Token).raw}'`)
  return root
}

/**
 * Parse once, evaluate many times. Block props are re-resolved on every state
 * change, and the same few hundred template strings come through each time.
 */
const AST_CACHE_LIMIT = 2000
const astCache = new Map<string, Node | Error>()

function parseCached(expr: string, opts: ExpressionSyntaxOptions): Node {
  const key = `${opts.hyphenNames ? 'h' : '-'}${opts.undefinedAsNull ? 'n' : '-'}${expr}`
  let hit = astCache.get(key)
  if (hit === undefined) {
    try {
      hit = parse(tokenize(expr, opts))
    } catch (e) {
      hit = e instanceof Error ? e : new Error(String(e))
    }
    if (astCache.size >= AST_CACHE_LIMIT) astCache.clear()
    astCache.set(key, hit)
  }
  if (hit instanceof Error) throw hit
  return hit
}

// ---- what an expression reads -------------------------------------------

/**
 * One name an expression reads at its ROOT, as the evaluator looks it up
 * (`NameResolver.lookup`). `key` is the first step read on it: a member
 * (`__errors.orders` → `orders`) or a quoted index (`__errors['orders']`);
 * `null` for an index computed from data (`__errors[state.which]`, any key);
 * absent when the name is read whole or only called on.
 */
export interface RootRead {
  readonly name: string
  readonly key?: string | null
}

/**
 * How many `map(…)` calls in an expression take a second argument that is
 * not written in the page (a string literal): the condition `map` refuses at
 * run time, and pwf validate reports (MAP_EXPRESSION_COMPUTED). `null` when
 * the expression does not parse.
 */
export function computedMapArguments(expression: string): number | null {
  let tree: Node
  try {
    tree = parseCached(expression, { hyphenNames: true })
  } catch {
    return null
  }
  let n = 0
  const walk = (node: Node | undefined): void => {
    if (!node) return
    switch (node.k) {
      case 'call':
        if (node.name === 'map' && node.args.length >= 2 && node.args[1]!.k !== 'lit') n++
        node.args.forEach(walk)
        return
      case 'method':
        walk(node.obj)
        node.args.forEach(walk)
        return
      case 'member':
        walk(node.obj)
        return
      case 'index':
        walk(node.obj)
        walk(node.index)
        return
      case 'unary':
        walk(node.arg)
        return
      case 'binary':
        walk(node.l)
        walk(node.r)
        return
      case 'cond':
        walk(node.test)
        walk(node.then)
        walk(node.else)
        return
      case 'array':
        node.items.forEach(walk)
        return
      case 'object':
        node.entries.forEach(([, v]) => walk(v))
        return
      default:
        return
    }
  }
  walk(tree)
  return n
}

/**
 * The root names an expression (the text between `{{` and `}}`) reads, from
 * its parsed tree — never a word scan. A member after `.` (`order.returns`),
 * an object key (`{ lose: 1 }`), the text of a string (`'lose'`, the
 * expression `map` reads in quotes) and a helper's name (`length(`) are not
 * roots. `null` when the expression does not parse: a caller that must err
 * on one side decides which. Block props parse with hyphenated names
 * (`hero-stats`), as the surface evaluator reads them.
 */
export function expressionRootReads(expression: string, opts: ExpressionSyntaxOptions = { hyphenNames: true }): readonly RootRead[] | null {
  const trimmed = expression.trim()
  if (trimmed === '') return []
  let tree: Node
  try {
    tree = parseCached(trimmed, opts)
  } catch {
    return null
  }
  const out: RootRead[] = []
  const walk = (node: Node): void => {
    switch (node.k) {
      case 'lit':
        return
      case 'name':
        out.push({ name: node.name })
        return
      case 'member':
        if (node.obj.k === 'name') out.push({ name: node.obj.name, key: node.prop })
        else walk(node.obj)
        return
      case 'index':
        if (node.obj.k === 'name') {
          const i = node.index
          out.push({ name: node.obj.name, key: i.k === 'lit' && (typeof i.v === 'string' || typeof i.v === 'number') ? String(i.v) : null })
        } else walk(node.obj)
        walk(node.index)
        return
      case 'call':
        node.args.forEach(walk)
        return
      case 'method':
        // `ns.helper()` looks the name up first (evalNode), so it is a read.
        walk(node.obj)
        node.args.forEach(walk)
        return
      case 'unary':
        walk(node.arg)
        return
      case 'binary':
        walk(node.l)
        walk(node.r)
        return
      case 'cond':
        walk(node.test)
        walk(node.then)
        walk(node.else)
        return
      case 'array':
        node.items.forEach(walk)
        return
      case 'object':
        node.entries.forEach(([, value]) => walk(value))
        return
    }
  }
  walk(tree)
  return out
}

// ---- evaluation ---------------------------------------------------------

/**
 * How a bare name and a call resolve. The grammar is shared; the scope is the
 * caller's: bindings see `data` / `state` / `params`, block props see the
 * surface's expression data (`state`, source ids, `item`, `__errors`, …).
 */
export interface NameResolver {
  /** The value of a bare name. */
  lookup(name: string): unknown
  /** The helper a call names, or undefined when there is none. */
  helper(name: string): ((...args: unknown[]) => unknown) | undefined
  /**
   * The app's locale (BCP 47, `en-GB`): what `n.toLocaleString()` without
   * arguments writes in. Absent: the visitor's.
   */
  readonly locale?: string
  /** The capabilities `<namespace>.<helper>(…)` names: the app's own. Absent: the page's registry. */
  readonly capabilities?: CapabilityScope
}

/**
 * Methods that may be called on a value. Pure, allocation-bounded, and
 * nothing that reaches a constructor, a prototype or a function: a template
 * is authored by a model and rendered in a visitor's browser.
 */
const STRING_METHODS = new Set([
  'toLowerCase', 'toUpperCase', 'trim', 'trimStart', 'trimEnd', 'includes', 'startsWith', 'endsWith',
  'indexOf', 'lastIndexOf', 'slice', 'substring', 'padStart', 'padEnd', 'split', 'replace',
  'replaceAll', 'charAt', 'at', 'concat', 'repeat', 'toString', 'localeCompare',
])
const ARRAY_METHODS = new Set(['includes', 'indexOf', 'lastIndexOf', 'join', 'slice', 'at', 'concat'])
const NUMBER_METHODS = new Set(['toFixed', 'toPrecision', 'toString', 'toLocaleString'])

function callMethod(target: unknown, name: string, args: unknown[], locale?: string): unknown {
  if (target === null || target === undefined) return undefined
  // A number written for people is written in the APP's locale, not the
  // browser's: an en-GB shop shows `1,234.5` to a visitor whose browser says
  // de-DE, as its dates and prices do.
  if (name === 'toLocaleString' && typeof target === 'number' && args.length === 0 && locale) {
    return target.toLocaleString(safeLocale(locale))
  }
  let allowed = false
  if (typeof target === 'string') allowed = STRING_METHODS.has(name)
  else if (Array.isArray(target)) allowed = ARRAY_METHODS.has(name)
  else if (typeof target === 'number') allowed = NUMBER_METHODS.has(name)
  if (!allowed) throw new Error(`Method '${name}' is not supported`)
  // A `repeat`/`padStart` count from data must not allocate without bound.
  if ((name === 'repeat' || name === 'padStart' || name === 'padEnd') && Number(args[0]) > 10_000) {
    throw new Error(`Method '${name}' argument too large`)
  }
  const fn = (target as unknown as Record<string, unknown>)[name] as (...a: unknown[]) => unknown
  return fn.apply(target, args)
}

function readMember(target: unknown, prop: string): unknown {
  if (typeof target === 'string') return prop === 'length' ? target.length : undefined
  if (target !== null && target !== undefined && typeof target === 'object') return readProperty(target, prop)
  return undefined
}

function evalNode(node: Node, scope: NameResolver): unknown {
  switch (node.k) {
    case 'lit':
      return node.v
    case 'name':
      return scope.lookup(node.name)
    case 'member':
      return readMember(evalNode(node.obj, scope), node.prop)
    case 'index': {
      const target = evalNode(node.obj, scope)
      const index = evalNode(node.index, scope)
      // A key is a text or a whole number, read as a dot reads it (a list of
      // one is read through: `order[item.at]` on a `rest` source that answered
      // one object). Anything else (`true`, an object, `1.5`) is no key.
      const key = typeof index === 'string' ? index : Number.isSafeInteger(index) ? String(index) : undefined
      return key === undefined ? undefined : readProperty(target, key)
    }
    case 'call': {
      const fn = scope.helper(node.name)
      if (typeof fn !== 'function') throw new Error(`Unknown helper: ${node.name}`)
      const args = node.args.map((a) => evalNode(a, scope))
      // Its expression is read where it stands: with the page's helpers, in the app's locale.
      // Only an expression the AUTHOR wrote (a string literal in the call) is
      // code; a computed one (state, built text, a record's field) is a field
      // path or nothing (mapList), never evaluated.
      if (fn === DEFAULT_BINDING_HELPERS['map']) return mapList(args[0], args[1], scope, node.args[1]?.k === 'lit', args[2])
      return fn(...args)
    }
    case 'method': {
      // `<namespace>.<helper>(…)`: a capability's helper (5.0), when the
      // namespace is not one of the page's own names.
      if (node.obj.k === 'name') {
        const own = scope.lookup(node.obj.name)
        if (own === undefined) {
          const capabilities = scope.capabilities ?? PAGE_CAPABILITIES
          const fn = capabilities.helper(node.obj.name, node.name)
          if (fn) return fn(...node.args.map((a) => evalNode(a, scope)))
          if (capabilities.has(node.obj.name)) throw new Error(`Unknown helper: ${node.obj.name}.${node.name}`)
        }
        return callMethod(own, node.name, node.args.map((a) => evalNode(a, scope)), scope.locale)
      }
      return callMethod(
        evalNode(node.obj, scope),
        node.name,
        node.args.map((a) => evalNode(a, scope)),
        scope.locale
      )
    }
    case 'unary': {
      const v = evalNode(node.arg, scope)
      if (node.op === '!') return !v
      if (node.op === '-') return -(v as number)
      return +(v as number)
    }
    case 'cond':
      return evalNode(node.test, scope) ? evalNode(node.then, scope) : evalNode(node.else, scope)
    case 'array':
      return node.items.map((n) => evalNode(n, scope))
    case 'object':
      // fromEntries defines own properties: a `__proto__` key is a key, not the prototype.
      return Object.fromEntries(node.entries.map(([key, n]) => [key, evalNode(n, scope)]))
    case 'binary': {
      // short-circuiting operators first — the right side may never run
      if (node.op === '&&') {
        const l = evalNode(node.l, scope)
        return l ? evalNode(node.r, scope) : l
      }
      if (node.op === '||') {
        const l = evalNode(node.l, scope)
        return l ? l : evalNode(node.r, scope)
      }
      if (node.op === '??') {
        const l = evalNode(node.l, scope)
        return l ?? evalNode(node.r, scope)
      }
      const l = evalNode(node.l, scope)
      const r = evalNode(node.r, scope)
      switch (node.op) {
        case '===': return l === r
        case '!==': return l !== r
        case '==': return l == r
        case '!=': return l != r
        case '>': return (l as number) > (r as number)
        case '<': return (l as number) < (r as number)
        case '>=': return (l as number) >= (r as number)
        case '<=': return (l as number) <= (r as number)
        case '+':
          return typeof l === 'string' || typeof r === 'string'
            ? String(l) + String(r)
            : (l as number) + (r as number)
        case '-': return (l as number) - (r as number)
        case '*': return (l as number) * (r as number)
        case '/': return (l as number) / (r as number)
        case '%': return (l as number) % (r as number)
      }
      throw new Error(`Unknown operator ${node.op}`)
    }
  }
}

/**
 * Evaluate one expression (the text between `{{` and `}}`) against a scope.
 * Throws on a syntax error, an unknown helper or an unsupported method — the
 * two public evaluators turn that into `{ success: false }`.
 */
export function evaluateWithScope(
  expression: string,
  scope: NameResolver,
  opts: ExpressionSyntaxOptions = {}
): unknown {
  const trimmed = expression.trim()
  if (!trimmed) return undefined
  return evalNode(parseCached(trimmed, opts), scope)
}

// ============================================================
// EXPRESSION EVALUATOR IMPLEMENTATION
// ============================================================

/**
 * Evaluate an expression with full context support
 */
export function evaluateExpression(
  expression: string,
  context: BindingExpressionContext
): ExpressionEvalResult {
  try {
    const helpers = context.helpers
    const scope: NameResolver = {
      lookup(name) {
        if (name === 'data') return context.data
        if (name === 'state') return context.state
        if (name === 'params') return context.params
        // Shorthand access. Priority: params > state > data (most specific first)
        for (const scope of [context.params, context.state, context.data]) {
          if (Object.prototype.hasOwnProperty.call(scope, name)) return ownName(scope, name)
        }
        // A helper named bare (without a call) has always resolved to the
        // function itself here; kept, but after the page's own names: a
        // source or state key called `filter` or `map` is the value.
        if (helpers && Object.prototype.hasOwnProperty.call(helpers, name)) return helpers[name]
        return undefined
      },
      helper: (name) => (helpers && Object.prototype.hasOwnProperty.call(helpers, name) ? helpers[name] : undefined),
    }
    return { success: true, value: evaluateWithScope(expression, scope, { undefinedAsNull: true }) }
  } catch (e) {
    return { success: false, error: `Expression error: ${e}` }
  }
}

// ============================================================
// DEPENDENCY EXTRACTION
// ============================================================

/**
 * Extract dependencies from an expression for reactive updates
 */
export function extractDependencies(expression: string): ExpressionDependency[] {
  const dependencies: ExpressionDependency[] = []
  const seen = new Set<string>()

  // Match patterns like: data.foo.bar, state.count, params.id
  // Also match shorthand: foo.bar (when referring to data/state/params root)
  const patterns = [
    /\bdata\.(\w+(?:\.\w+|\[\d+\])*)/g,
    /\bstate\.(\w+(?:\.\w+|\[\d+\])*)/g,
    /\bparams\.(\w+(?:\.\w+|\[\d+\])*)/g,
  ]

  const sources: readonly ('data' | 'state' | 'params')[] = ['data', 'state', 'params']

  for (let i = 0; i < patterns.length; i++) {
    const pattern = patterns[i]
    const source = sources[i]
    if (!pattern || !source) continue

    let match: RegExpExecArray | null

    while ((match = pattern.exec(expression)) !== null) {
      const path = match[1]
      if (path === undefined) continue
      const key = `${source}.${path}`
      if (!seen.has(key)) {
        seen.add(key)
        dependencies.push({ source, path })
      }
    }
  }

  return dependencies
}

// ============================================================
// INTERPOLATION
// ============================================================

/**
 * Check if a value contains expression syntax
 */
export function isExpression(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return /\{\{.+?\}\}/.test(value)
}

/**
 * Interpolate expressions within a template string
 *
 * @example
 * interpolate('Hello, {{user.name}}!', context) // 'Hello, John!'
 * interpolate('Total: {{price * quantity}}', context) // 'Total: 100'
 */
export function interpolate(template: string, context: BindingExpressionContext): string {
  const pattern = /\{\{(.+?)\}\}/g
  return template.replace(pattern, (_, expr: string) => {
    const result = evaluateExpression(expr.trim(), context)
    if (result.success) {
      return String(result.value ?? '')
    }
    return ''
  })
}

// ============================================================
// DEFAULT HELPERS
// ============================================================

/**
 * A locale a formatter accepts: the tag as given when Intl knows it, else
 * none (the runtime's default) — a typo in `plan.json` must not throw out of
 * every date on the page.
 */
function safeLocale(locale: string | undefined): string | undefined {
  if (!locale) return undefined
  try {
    return Intl.getCanonicalLocales(locale)[0]
  } catch {
    return undefined
  }
}

/** The styles `date()`, `time()` and `datetime()` take (Intl's `dateStyle` / `timeStyle`). */
export const DATE_STYLES = ['short', 'medium', 'long', 'full'] as const
type DateStyle = (typeof DATE_STYLES)[number]

/**
 * ONE DATE STYLE PER APP (expressions §helpers).
 *
 * With no style, `date(v)` writes the day, the short month and the year in
 * the app's locale — `18 Nov 2026` in `en-GB` — the style a table's date
 * column writes, so a page's dates agree. It wrote the locale's numeric date
 * (`18/11/2026`) beside a table writing `18 Nov 2026`. `time(v)` writes hours
 * and minutes (`14:30`), `datetime(v)` both. A style (`'short'`, `'medium'`,
 * `'long'`, `'full'`) picks Intl's `dateStyle`/`timeStyle` of that name;
 * an unknown style is no style.
 *
 * A date-only value (`2026-11-18`) is that calendar day wherever the page
 * runs: read as UTC midnight, it was the day before west of Greenwich. A value
 * that is no date (absent, empty, unparseable) writes `''`, never
 * "Invalid Date".
 */
function dateHelpers(tag: string | undefined): Record<string, (...args: unknown[]) => unknown> {
  const styleOf = (s: unknown): DateStyle | undefined =>
    (DATE_STYLES as readonly unknown[]).includes(s) ? (s as DateStyle) : undefined
  const write = (v: unknown, options: Intl.DateTimeFormatOptions): string => {
    const d = dateValueOf(v)
    return d ? new Intl.DateTimeFormat(tag, options).format(d) : ''
  }
  const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
  const CLOCK: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  return {
    date: (v: unknown, style?: unknown) => {
      const s = styleOf(style)
      return write(v, s ? { dateStyle: s } : DAY)
    },
    time: (v: unknown, style?: unknown) => {
      const s = styleOf(style)
      return write(v, s ? { timeStyle: s } : CLOCK)
    },
    datetime: (v: unknown, style?: unknown) => {
      const s = styleOf(style)
      return write(v, s ? { dateStyle: s, timeStyle: s } : { ...DAY, ...CLOCK })
    },
  }
}

/** `v` as a Date, or null when it is none. A `YYYY-MM-DD` is that day, local. */
function dateValueOf(v: unknown): Date | null {
  const ok = (d: Date): Date | null => (Number.isNaN(d.getTime()) ? null : d)
  if (v instanceof Date) return ok(v)
  if (typeof v === 'number') return ok(new Date(v))
  if (typeof v !== 'string' || v.trim() === '') return null
  const s = v.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return ok(new Date(`${s}T00:00:00`))
  return ok(new Date(s))
}

/**
 * The helpers that write dates and numbers for people, in `locale` — the
 * app's declared locale (`app/plan.json` `locale`, carried to the runner as
 * `project.json` `locale`). Without one they write in the visitor's.
 *
 *  - `date(v, style?)`, `time(v, style?)`, `datetime(v, style?)` — `v` read
 *    as a date (see dateHelpers for the styles);
 *  - `currency(n, code = 'USD', locale = <app locale, else the visitor's>)`;
 *  - `number(n, decimals?)` — `n` with the locale's grouping and decimal
 *    mark; exactly `decimals` fraction digits when given.
 */
export function localeHelpers(locale: string | undefined): Record<string, (...args: unknown[]) => unknown> {
  const tag = safeLocale(locale)
  return {
    ...dateHelpers(tag),
    ...namedDateHelpers(tag),
    currency: (v: unknown, currency?: unknown, explicit?: unknown) => {
      const num = Number(v)
      return new Intl.NumberFormat(explicit !== undefined && explicit !== null ? String(explicit) : tag, {
        style: 'currency',
        currency: String(currency ?? 'USD'),
      }).format(num)
    },
    number: (v: unknown, decimals?: unknown) => {
      const num = Number(v)
      if (v === null || v === undefined || v === '' || !Number.isFinite(num)) return ''
      const d = Number(decimals)
      const digits = decimals !== undefined && Number.isFinite(d) ? Math.min(20, Math.max(0, Math.trunc(d))) : undefined
      return new Intl.NumberFormat(
        tag,
        digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }
      ).format(num)
    },
  }
}

/** Equal, or a number and its numeral; `undefined`/`null` match nothing. */
function sameKey(a: unknown, b: unknown): boolean {
  if (a === undefined || a === null || b === undefined || b === null) return false
  if (a === b) return true
  const scalar = (v: unknown): boolean => typeof v === 'string' || typeof v === 'number'
  return scalar(a) && scalar(b) && String(a) === String(b)
}

/** A field name or dotted path — `price`, `owner.name` — that does not read `item` or `index`. */
const FIELD_PATH = /^[A-Za-z_$][\w$-]*(\.[\w$-]+)*$/

function readPath(value: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((o, k) => ownProperty(o, k), value)
}

/**
 * `map(list, f)`: `f` a field path (each element's value there), or an
 * expression in quotes read with `item` and `index` — `'item.price * item.qty'`.
 * The expression is parsed by this module's own grammar, never by
 * JavaScript: it can reach the element, its position and the helpers, and
 * nothing else of the page. The helpers are those of `page`, the scope the
 * call stands in: a date is written in the app's locale and `t('…')` reads
 * the app's words.
 */
function mapList(
  list: unknown,
  f: unknown,
  page?: Pick<NameResolver, 'helper' | 'locale' | 'capabilities'>,
  written = true,
  vars?: unknown
): unknown[] {
  if (!Array.isArray(list)) return []
  const text = typeof f === 'string' ? f.trim() : ''
  if (text === '') return [...list]
  // The SAME condition pwf validate uses (MAP_EXPRESSION_COMPUTED): the
  // second argument is written in the page, or the call does nothing. A
  // computed field name goes through pluck(list, field).
  if (!written) {
    console.warn('[pwfabric] map: its second argument must be written in the page; a computed one is not used (pluck(list, field) reads a computed field; pass values to an expression as a third argument, { name: value })')
    return []
  }
  const named = vars !== null && typeof vars === 'object' && !Array.isArray(vars) ? (vars as Record<string, unknown>) : undefined
  const head = text.split('.')[0] ?? ''
  const isVar = named !== undefined && ownProperty(named, head) !== undefined
  if (FIELD_PATH.test(text) && head !== 'item' && head !== 'index' && !isVar) return list.map((el) => readPath(el, text))
  // Named, read-only values for the expression (`map(rows, 'item.x * rate',
  // { rate: state.rate })`): looked up by name, never parsed; `item` and
  // `index` cannot be shadowed.
  return list.map((item, index) =>
    evaluateWithScope(text, {
      lookup: (name) => (name === 'item' ? item : name === 'index' ? index : named ? ownProperty(named, name) : undefined),
      helper:
        page?.helper ??
        ((name) => (Object.prototype.hasOwnProperty.call(DEFAULT_BINDING_HELPERS, name) ? DEFAULT_BINDING_HELPERS[name] : undefined)),
      ...(page?.locale ? { locale: page.locale } : {}),
      ...(page?.capabilities ? { capabilities: page.capabilities } : {}),
    })
  )
}

const FILTER_OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'startsWith'])

/**
 * `filter(list, field, op, value)` — a source query's filter node, applied to
 * a list already bound. `undefined` or `''` is no constraint: the list comes
 * back whole, as an emptied search box widens a list. An explicit `null`
 * with `eq` asks for the rows that have NO value — the field `null`, absent
 * or `''` — and with `neq` for the others; with any other operator it is no
 * constraint, as before. (It used to be no constraint with every operator,
 * so `filter(rows, 'owner', 'eq', null)` returned every row.) An operator
 * the query language does not have keeps nothing.
 */
function filterList(list: unknown, field: unknown, op: unknown, value: unknown): unknown[] {
  if (!Array.isArray(list)) return []
  const asksForEmpty = value === null && (op === 'eq' || op === 'neq')
  if (!asksForEmpty && (value === undefined || value === null || value === '')) return [...list]
  if (typeof field !== 'string' || field === '' || typeof op !== 'string' || !FILTER_OPERATORS.has(op)) return []
  const isRow = (el: unknown): el is Record<string, unknown> => el !== null && typeof el === 'object' && !Array.isArray(el)
  if (asksForEmpty) {
    // Empty is the query's own `eq null` (null or absent) or `eq ''`; `neq` keeps the rest.
    const empty = (row: Record<string, unknown>): boolean =>
      matchesEntityFilter(row, { field, operator: 'eq', value: null }) || matchesEntityFilter(row, { field, operator: 'eq', value: '' })
    return list.filter((el) => isRow(el) && empty(el) === (op === 'eq'))
  }
  const node = { field, operator: op as EntityFilter['operator'], value }
  return list.filter((el) => isRow(el) && matchesEntityFilter(el, node))
}

/**
 * `sortBy(list, field, direction = 'asc')` — the list ordered by one field,
 * as a source query sorts (stable; numbers, dates and text compared as
 * such). No field: the list as it is. A table's sort control writes the
 * field and direction to state; the page sorts with this (5.0).
 */
function sortByList(list: unknown, field: unknown, direction: unknown): unknown[] {
  if (!Array.isArray(list)) return []
  if (typeof field !== 'string' || field === '') return [...list]
  const rows = list.filter((el) => el !== null && typeof el === 'object' && !Array.isArray(el)) as Record<string, unknown>[]
  return [...applyEntityQuery(rows, { sort: [{ field, direction: direction === 'desc' ? 'desc' : 'asc' }] }).items]
}

/**
 * `search(list, text, ...fields)` — the rows whose fields hold every word of
 * `text`, compared as a source query's search does (Turkish letters and
 * accents folded). No fields: every text and number field. No text: the
 * list whole, as an emptied search box widens a list.
 */
function searchList(list: unknown, text: unknown, ...fields: unknown[]): unknown[] {
  if (!Array.isArray(list)) return []
  const words = searchWordsOf(text)
  if (words.length === 0) return [...list]
  const only = fields.filter((f): f is string => typeof f === 'string' && f !== '')
  return list.filter((el) => {
    if (el === null || typeof el !== 'object' || Array.isArray(el)) return false
    const row = el as Record<string, unknown>
    return matchesSearch(only.length ? Object.fromEntries(only.map((f) => [f, ownProperty(row, f)])) : row, words)
  })
}

/**
 * Default helper functions for expressions
 */
/** `today()` at the instant `at` (ms), in the local time zone. */
function todayAt(at: number, offsetDays?: unknown): string {
  const d = new Date(at)
  const shift = Number(offsetDays ?? 0)
  if (Number.isFinite(shift) && shift !== 0) d.setDate(d.getDate() + Math.trunc(shift))
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/** `now()` at the instant `at` (ms), in the local time zone. */
function nowAt(at: number, offsetMinutes?: unknown): string {
  const d = new Date(at)
  const shift = Number(offsetMinutes ?? 0)
  if (Number.isFinite(shift) && shift !== 0) d.setMinutes(d.getMinutes() + Math.trunc(shift))
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

/**
 * `today()` and `now()` read at a fixed instant: the clock a page is drawn
 * with when it must match a frame drawn then (hydrating the build's HTML).
 */
export function clockHelpers(at: number): Record<string, (...args: unknown[]) => unknown> {
  // `0`: no clock (a build's first frame): both are empty.
  if (at === 0) return { today: () => '', now: () => '' }
  return { today: (o?: unknown) => todayAt(at, o), now: (o?: unknown) => nowAt(at, o) }
}

export const DEFAULT_BINDING_HELPERS: Record<string, (...args: unknown[]) => unknown> = {
  // String helpers
  upper: (s: unknown) => String(s).toUpperCase(),
  lower: (s: unknown) => String(s).toLowerCase(),
  trim: (s: unknown) => String(s).trim(),
  capitalize: (s: unknown) => {
    const str = String(s)
    return str.charAt(0).toUpperCase() + str.slice(1)
  },
  concat: (...args: unknown[]) => args.map(String).join(''),
  /**
   * One value of an address, percent-encoded (UTF-8), so that `&`, `#`, `=`
   * or a space a visitor typed stays in the value. A missing value is empty;
   * half a surrogate pair, which has no UTF-8 form, is U+FFFD.
   */
  urlEncode: (v: unknown) =>
    v === undefined || v === null ? '' : encodeURIComponent(String(v).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')),

  // Number helpers
  round: (n: unknown, decimals?: unknown) => {
    const num = Number(n)
    const d = Number(decimals ?? 0)
    return Math.round(num * Math.pow(10, d)) / Math.pow(10, d)
  },
  floor: (n: unknown) => Math.floor(Number(n)),
  ceil: (n: unknown) => Math.ceil(Number(n)),
  abs: (n: unknown) => Math.abs(Number(n)),
  min: (...args: unknown[]) => Math.min(...args.map(Number)),
  max: (...args: unknown[]) => Math.max(...args.map(Number)),
  /**
   * How many pages `total` rows fill at `size` per page — `ceil(total / size)`,
   * but SAFE: a missing, non-numeric, zero or negative total or size gives 0,
   * never `NaN` or `Infinity` (the envelope is absent until the first fetch
   * lands). Pair with `__meta.<source>.total` on a `returns` source:
   * `{{pages(__meta.products.total, 20)}}`. Wrap in `max(1, …)` for a pager
   * that should read "1 / 1" on an empty list.
   */
  pages: (total: unknown, size: unknown) => {
    const t = Number(total)
    const s = Number(size)
    if (!Number.isFinite(t) || !Number.isFinite(s) || t <= 0 || s <= 0) return 0
    return Math.ceil(t / s)
  },

  // Aggregate helpers — one data source, several KPI figures. Without these a
  // KPI strip needed one source (one fetch) per number. Filtering stays the
  // data layer's job (EntityQuery.filter); these only fold what is already
  // fetched.
  // With a match (`whereField`, `whereValue`) only the elements whose field
  // equals the value count — a basket's units of one variant,
  // `sumBy(state.cart, 'qty', 'variant', state.variant)`, so a stock cap can
  // count what the basket already holds. Equality is find's (a number and its
  // numeral match); no value to match (`undefined`, `null`, "") matches nothing.
  sumBy: (items: unknown, field?: unknown, whereField?: unknown, whereValue?: unknown) => {
    if (!Array.isArray(items)) return 0
    const f = field === undefined ? undefined : String(field)
    let list: unknown[] = items
    if (whereField !== undefined) {
      if (whereValue === undefined || whereValue === null || whereValue === '') return 0
      const w = String(whereField)
      list = items.filter((it) => sameKey(ownProperty(it, w), whereValue))
    }
    return list.reduce<number>((acc, it) => {
      const v = f === undefined ? it : ownProperty(it, f)
      const n = Number(v)
      return Number.isFinite(n) ? acc + n : acc
    }, 0)
  },
  groupCount: (items: unknown, field: unknown) => {
    // No prototype: a group named `__proto__` or `constructor` is a group like any other.
    const out: Record<string, number> = Object.create(null) as Record<string, number>
    if (!Array.isArray(items)) return out
    const f = String(field)
    for (const it of items) {
      const v = ownProperty(it, f)
      const key = v === null || v === undefined || v === '' ? 'unknown' : String(v)
      out[key] = (out[key] ?? 0) + 1
    }
    return out
  },

  /**
   * Each value of `groupField` → the sum of `sumField` over the elements
   * carrying it: a budget's total per category, for a chart. Values that are
   * not numbers are skipped; a missing group is `"unknown"`, as groupCount.
   */
  groupSum: (items: unknown, groupField: unknown, sumField: unknown) => {
    // No prototype: a group named `__proto__` or `constructor` is a group like any other.
    const out: Record<string, number> = Object.create(null) as Record<string, number>
    if (!Array.isArray(items)) return out
    const g = String(groupField)
    const f = String(sumField)
    for (const it of items) {
      const v = ownProperty(it, g)
      const key = v === null || v === undefined || v === '' ? 'unknown' : String(v)
      const raw = ownProperty(it, f)
      const n = Number(raw)
      out[key] = (out[key] ?? 0) + (raw !== null && raw !== '' && Number.isFinite(n) ? n : 0)
    }
    return out
  },
  map: (list: unknown, f: unknown) => mapList(list, f),
  filter: filterList,
  sortBy: sortByList,
  search: searchList,

  /**
   * The `field` of every element, in order — `join(pluck(state.cart, 'label'), '; ')`
   * writes a basket's lines as one text. An element without the field gives
   * `undefined` (which `join` writes as nothing); `[]` for a non-list.
   */
  pluck: (items: unknown, field: unknown) => {
    if (!Array.isArray(items)) return []
    const f = String(field)
    return items.map((it) => ownProperty(it, f))
  },

  /**
   * The distinct values of a list, in order of first appearance, without the empty ones
   * (`undefined`, `null`, `''`) — `unique(pluck(posts, 'CategoryRefId'))` is the ids a query
   * must ask for, once each. `[]` for a non-list.
   */
  unique: (items: unknown) => {
    if (!Array.isArray(items)) return []
    const seen = new Set<unknown>()
    const out: unknown[] = []
    for (const v of items) {
      if (v === undefined || v === null || v === '' || seen.has(v)) continue
      seen.add(v)
      out.push(v)
    }
    return out
  },

  // Array helpers
  // A list or a string has a length; anything else — a source that has not
  // answered (`undefined`), `null`, a number — has none, and `String(v).length`
  // counted the letters of "undefined" (9) or "null" (4) instead.
  length: (v: unknown) => (Array.isArray(v) || typeof v === 'string' ? v.length : 0),
  /**
   * The first item of `list` whose `field` is `value` — `find(members,
   * 'email', me.email)` is the caller's own row — or `undefined` when none
   * is (or `list` is no list). A number and its numeral match (`7` and `"7"`:
   * an id read from the address is a string). `field` may be a dotted path.
   */
  find: (list: unknown, field: unknown, value: unknown) => {
    if (!Array.isArray(list) || typeof field !== 'string' || field === '') return undefined
    const path = field.split('.')
    return list.find((item) => sameKey(path.reduce<unknown>((o, k) => ownProperty(o, k), item), value))
  },
  first: (arr: unknown) => (Array.isArray(arr) ? arr[0] : undefined),
  last: (arr: unknown) => (Array.isArray(arr) ? arr[arr.length - 1] : undefined),
  join: (arr: unknown, sep?: unknown) =>
    Array.isArray(arr) ? arr.join(String(sep ?? ',')) : String(arr),
  includes: (arr: unknown, item: unknown) =>
    Array.isArray(arr) ? arr.includes(item) : String(arr).includes(String(item)),
  slice: (arr: unknown, start?: unknown, end?: unknown) => {
    if (Array.isArray(arr)) {
      return arr.slice(
        start !== undefined ? Number(start) : undefined,
        end !== undefined ? Number(end) : undefined
      )
    }
    return String(arr).slice(
      start !== undefined ? Number(start) : undefined,
      end !== undefined ? Number(end) : undefined
    )
  },

  // Type checks
  isEmpty: (v: unknown) =>
    v === null ||
    v === undefined ||
    v === '' ||
    (Array.isArray(v) && v.length === 0) ||
    (typeof v === 'object' && Object.keys(v).length === 0),
  isNotEmpty: (v: unknown) =>
    v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0),
  isArray: (v: unknown) => Array.isArray(v),
  isString: (v: unknown) => typeof v === 'string',
  isNumber: (v: unknown) => typeof v === 'number' && !isNaN(v),
  isBoolean: (v: unknown) => typeof v === 'boolean',
  isNull: (v: unknown) => v === null || v === undefined,

  // Object helpers
  keys: (obj: unknown) => (typeof obj === 'object' && obj !== null ? Object.keys(obj) : []),
  values: (obj: unknown) => (typeof obj === 'object' && obj !== null ? Object.values(obj) : []),
  /** `[{ key, value }]` — an object (a groupSum, a groupCount) as the list a chart or a repeat takes. */
  entries: (obj: unknown) =>
    typeof obj === 'object' && obj !== null && !Array.isArray(obj)
      ? Object.entries(obj as Record<string, unknown>).map(([key, value]) => ({ key, value }))
      : [],

  // Formatting helpers
  json: (v: unknown) => JSON.stringify(v),
  /**
   * Today's date in the visitor's time zone, as `YYYY-MM-DD`.
   * The shape date fields are stored in, so it compares as a string:
   * `{{event.date >= today()}}` for "upcoming", `today(-7)` for a week ago.
   * The optional argument shifts by whole days. Before this an "upcoming"
   * filter had nothing to compare against and a page hard-coded a date.
   */
  today: (offsetDays?: unknown) => todayAt(Date.now(), offsetDays),
  /**
   * A new random, URL-safe id (22 characters, 128 bits) on every call: a
   * client-made key (`{ "type": "setState", "key": "draftId", "value": "{{newId()}}" }`).
   */
  newId: () => {
    const bytes = new Uint8Array(16)
    globalThis.crypto.getRandomValues(bytes)
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  },
  /**
   * The visitor's local date and time to the minute, as `YYYY-MM-DDTHH:mm`:
   * the form a `datetime-local` field stores, so it compares as text with a
   * stored local date-time or a slot's start (`filter(slots, 'start', 'gte',
   * now())` keeps the times of today still ahead). The optional argument
   * shifts by whole minutes. `today()` gives the date only.
   */
  now: (offsetMinutes?: unknown) => nowAt(Date.now(), offsetMinutes),
  ...CALENDAR_HELPERS,
  ...localeHelpers(undefined),
  percent: (v: unknown, decimals?: unknown) => {
    const num = Number(v)
    const d = Number(decimals ?? 0)
    return `${(num * 100).toFixed(d)}%`
  },
}

// ============================================================
// EXPRESSION EVALUATOR FACTORY
// ============================================================

/**
 * Create an expression evaluator with context and helpers
 */
export function createExpressionEvaluator(
  additionalHelpers?: Record<string, (...args: unknown[]) => unknown>
): ExpressionEvaluator {
  const helpers = { ...DEFAULT_BINDING_HELPERS, ...additionalHelpers }

  return {
    evaluate(expression: string, context: BindingExpressionContext): unknown {
      const result = evaluateExpression(expression, {
        ...context,
        helpers: { ...helpers, ...context.helpers },
      })
      if (result.success) {
        return result.value
      }
      throw new Error(result.error)
    },

    isExpression,

    extractDependencies,

    interpolate(template: string, context: BindingExpressionContext): string {
      return interpolate(template, {
        ...context,
        helpers: { ...helpers, ...context.helpers },
      })
    },
  }
}
