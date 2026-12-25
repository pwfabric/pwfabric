/**
 * Block props — the manifest is the single source of what a block takes.
 *
 * A block's `manifest.json` declares each prop in `definition.props`: its
 * name, its default, whether it takes a binding, whether it is visitor copy,
 * and its SHAPE (`jsonSchema`), written in the JSON-Schema subset below. There
 * is no second definition: a block module carries no schema, and nothing on a
 * visitor's page loads a validation library.
 *
 * This module is the one reading of a declaration, shared by every reader:
 *
 * - the runtime applies it before a block renders ({@link applyBlockProps}):
 *   a missing prop gets its default, a value of the wrong JSON type is coerced
 *   where the coercion is lossless (`"24"` → `24`, `"true"` → `true`,
 *   `24` → `"24"`), and a value that still does not fit is KEPT as coerced
 *   (bound data is the app's), never replaced by the default — so a block
 *   reads a declared default, but must not assume a bound value's type. It
 *   never throws: a bad prop is a developer warning, not a crash;
 * - `pwf validate` and `pwf build` check every receipt against it
 *   ({@link checkPropValue}), so a receipt is judged before it ships, not in
 *   the visitor's browser;
 * - the migration from zod-schema blocks compares a schema with it.
 *
 * Zod-free on purpose, and small: it ships to every visitor.
 *
 * @module @pwfabric/contracts/fabric/block-prop
 */

// ============================================================
// THE DECLARATION
// ============================================================

/** A JSON type a prop shape names. `integer` is a number with no fraction. */
export type PropShapeType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'

/** The string formats a shape may name. Another format is ignored by the check. */
export const PROP_FORMATS = ['email', 'uri', 'url', 'uuid', 'date', 'date-time', 'color'] as const
export type PropFormat = (typeof PROP_FORMATS)[number]

/**
 * A prop's shape: the JSON-Schema subset a block manifest writes in
 * `jsonSchema`. Every keyword below is read; any other keyword is reported by
 * {@link propShapeProblems} and ignored by the runtime.
 *
 * - `type` — one JSON type or several (a union of primitives);
 * - `enum` / `const` — the allowed values;
 * - `default` — the value a missing prop (or a missing member of an object
 *   prop, or of an array item) takes;
 * - numbers: `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`;
 * - strings: `minLength`, `maxLength`, `pattern` (a `u`-flag RegExp), `format`;
 * - arrays: `items` (the shape of every item), `minItems`, `maxItems`;
 * - objects: `properties`, `required`, `additionalProperties` (`false`, or
 *   the shape of every other member — a record);
 * - `anyOf` / `oneOf` — a union of shapes (a value fits when one branch fits);
 * - `description`, `title`, `examples` — for people and tools, not checked.
 */
export interface PropShape {
  readonly type?: PropShapeType | readonly PropShapeType[]
  readonly enum?: readonly unknown[]
  readonly const?: unknown
  readonly default?: unknown
  readonly minimum?: number
  readonly maximum?: number
  readonly exclusiveMinimum?: number
  readonly exclusiveMaximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly pattern?: string
  readonly format?: string
  readonly items?: PropShape
  readonly minItems?: number
  readonly maxItems?: number
  readonly properties?: Readonly<Record<string, PropShape>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean | PropShape
  readonly anyOf?: readonly PropShape[]
  readonly oneOf?: readonly PropShape[]
  readonly description?: string
  readonly title?: string
  readonly examples?: readonly unknown[]
}

/** Every keyword {@link PropShape} reads. */
export const PROP_SHAPE_KEYWORDS: readonly string[] = [
  'type', 'enum', 'const', 'default', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'minLength', 'maxLength', 'pattern', 'format', 'items', 'minItems', 'maxItems', 'properties', 'required',
  'additionalProperties', 'anyOf', 'oneOf', 'description', 'title', 'examples',
]

/**
 * One prop as a block manifest declares it (`definition.props[]`;
 * block-manifest, "Prop descriptor").
 */
export interface BlockPropDescriptor {
  readonly name: string
  /** For people: the prop's type as TypeScript would write it (`"sm" | "md"`). Not read by any check. */
  readonly type?: string
  /** `true`: a placed block must set it (there is no default to fall back on). */
  readonly required?: boolean
  /** The value a block gets when the receipt does not set the prop. Wins over `jsonSchema.default`. */
  readonly default?: unknown
  /** The prop's shape. Absent: any value, unchecked. */
  readonly jsonSchema?: PropShape
  /** `false`: the prop takes a literal only — a `{{…}}` in it renders as written. Absent means bindable. */
  readonly bindable?: boolean
  /**
   * The roots a binding in this prop may read (`["state"]`): every name an
   * expression in it reads that is not a helper call must be one of these.
   * `[]`: helpers and literals only (the app's words, `t('…')`), never data.
   * Absent: any root. For a prop whose value the block may act on (a toast's
   * posts, a table's row actions): data read from a source must not reach it.
   * A binding that reads another root is refused by a validator
   * (BLOCK_PROP_BINDING_SOURCE) and resolves to nothing at runtime.
   */
  readonly bindableFrom?: readonly string[]
  /** `true`: the prop is words a visitor reads — the app's to write, in its language. */
  readonly copy?: boolean
  /** `false`: the block reads the prop only when it has no children; set beside children it draws nothing. */
  readonly withChildren?: boolean
  /** `true` (or narrowing keywords, `{ "maximum": 8 }`): an administrator may change this prop in the app's files kept in a library (edit-policy). */
  readonly siteEditable?: boolean | PropShape
  readonly description?: string
}

/** The default a descriptor states: its own `default`, else its shape's. `undefined`: none. */
export function propDefault(descriptor: BlockPropDescriptor): unknown {
  if (descriptor.default !== undefined) return descriptor.default
  return descriptor.jsonSchema?.default
}

// ============================================================
// CHECKING A VALUE
// ============================================================

export type PropIssueCode =
  | 'required'
  | 'type'
  | 'enum'
  | 'const'
  | 'minimum'
  | 'maximum'
  | 'minLength'
  | 'maxLength'
  | 'pattern'
  | 'format'
  | 'minItems'
  | 'maxItems'
  | 'unknownMember'

/** One way a value does not fit its shape. `path` starts at the prop's name (`items[2].label`). */
export interface PropIssue {
  readonly path: string
  readonly code: PropIssueCode
  readonly message: string
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** The JSON type of a value (`integer` is reported as `number`; `undefined` as `undefined`). */
export function jsonTypeOf(value: unknown): PropShapeType | 'undefined' {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  const t = typeof value
  if (t === 'string' || t === 'number' || t === 'boolean') return t
  if (t === 'undefined') return 'undefined'
  return 'object'
}

// A shape is a manifest's JSON, whatever its type says: a keyword of another
// JSON type is not read (propShapeProblems reports it), and a member is only
// ever an object's own.
const listOf = <T>(v: readonly T[] | undefined): readonly T[] | undefined => (Array.isArray(v) ? v : undefined)
const branchesOf = (shape: PropShape): readonly PropShape[] | undefined => listOf(shape.anyOf) ?? listOf(shape.oneOf)
const membersOf = (shape: PropShape): Readonly<Record<string, PropShape>> => (isRecord(shape.properties) ? shape.properties : {})
const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined)

const typesOf = (shape: PropShape): readonly PropShapeType[] | undefined =>
  typeof shape.type === 'string' ? [shape.type as PropShapeType] : listOf(shape.type as readonly PropShapeType[] | undefined)

function fitsType(value: unknown, type: PropShapeType): boolean {
  const actual = jsonTypeOf(value)
  if (type === 'integer') return actual === 'number' && Number.isInteger(value)
  if (type === 'number') return actual === 'number' && Number.isFinite(value as number)
  return actual === type
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

const FORMAT_TESTS: Readonly<Record<string, (s: string) => boolean>> = {
  email: (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
  uri: (s) => /^[A-Za-z][A-Za-z0-9+.-]*:\S*$/.test(s),
  url: (s) => /^[A-Za-z][A-Za-z0-9+.-]*:\S*$/.test(s),
  uuid: (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  date: (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)),
  'date-time': (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !Number.isNaN(Date.parse(s)),
  color: (s) => /^(#[0-9a-f]{3,8}|(rgb|hsl|oklch|oklab|lab|lch|color)a?\(.*\)|var\(--.*\)|[a-z]+)$/i.test(s.trim()),
}

const show = (v: unknown): string => {
  const s = JSON.stringify(v)
  return s === undefined ? String(v) : s.length > 60 ? `${s.slice(0, 57)}...` : s
}

/**
 * Every way `value` does not fit `shape`, deepest first. An empty list: it
 * fits. `path` names the value in the messages (the prop's name at the top).
 * `undefined` fits any shape (absence is the descriptor's `required`).
 */
export function checkPropValue(value: unknown, shape: PropShape | undefined, path: string): PropIssue[] {
  const issues: PropIssue[] = []
  if (!shape || value === undefined) return issues
  const add = (code: PropIssueCode, message: string): void => {
    issues.push({ path, code, message: `${path}: ${message}` })
  }

  const branches = branchesOf(shape)
  if (branches && branches.length > 0) {
    if (!branches.some((b) => checkPropValue(value, b, path).length === 0)) {
      add('type', `${show(value)} fits none of the ${branches.length} shapes it may take`)
      return issues
    }
  }

  const types = typesOf(shape)
  if (types && !types.some((t) => fitsType(value, t))) {
    add('type', `expected ${types.join(' or ')}, got ${jsonTypeOf(value)} ${show(value)}`)
    return issues
  }
  if (shape.const !== undefined && !sameValue(value, shape.const)) {
    add('const', `must be ${show(shape.const)}, got ${show(value)}`)
  }
  const allowed = listOf(shape.enum)
  if (allowed && !allowed.some((e) => sameValue(e, value))) {
    add('enum', `${show(value)} is not one of ${allowed.map(show).join(', ')}`)
  }

  if (typeof value === 'number') {
    if (shape.minimum !== undefined && value < shape.minimum) add('minimum', `${value} is below the minimum ${shape.minimum}`)
    if (shape.maximum !== undefined && value > shape.maximum) add('maximum', `${value} is above the maximum ${shape.maximum}`)
    if (shape.exclusiveMinimum !== undefined && value <= shape.exclusiveMinimum)
      add('minimum', `${value} must be above ${shape.exclusiveMinimum}`)
    if (shape.exclusiveMaximum !== undefined && value >= shape.exclusiveMaximum)
      add('maximum', `${value} must be below ${shape.exclusiveMaximum}`)
  } else if (typeof value === 'string') {
    const length = [...value].length
    if (shape.minLength !== undefined && length < shape.minLength) add('minLength', `is shorter than ${shape.minLength} characters`)
    if (shape.maxLength !== undefined && length > shape.maxLength) add('maxLength', `is longer than ${shape.maxLength} characters`)
    if (typeof shape.pattern === 'string') {
      let re: RegExp | null = null
      try {
        re = new RegExp(shape.pattern, 'u')
      } catch {
        re = null
      }
      if (re && !re.test(value)) add('pattern', `${show(value)} does not match ${shape.pattern}`)
    }
    const test = shape.format !== undefined ? own(FORMAT_TESTS, shape.format) : undefined
    if (test && !test(value)) add('format', `${show(value)} is not a valid ${shape.format}`)
  } else if (Array.isArray(value)) {
    if (shape.minItems !== undefined && value.length < shape.minItems) add('minItems', `has fewer than ${shape.minItems} items`)
    if (shape.maxItems !== undefined && value.length > shape.maxItems) add('maxItems', `has more than ${shape.maxItems} items`)
    if (isRecord(shape.items)) value.forEach((item, i) => issues.push(...checkPropValue(item, shape.items, `${path}[${i}]`)))
  } else if (isRecord(value)) {
    const props = membersOf(shape)
    for (const key of listOf(shape.required) ?? []) {
      if (own(value, key) === undefined && own(props, key)?.default === undefined) {
        issues.push({ path: `${path}.${key}`, code: 'required', message: `${path}.${key}: is required` })
      }
    }
    for (const [key, member] of Object.entries(value)) {
      const declared = own(props, key)
      if (declared) issues.push(...checkPropValue(member, declared, `${path}.${key}`))
      else if (shape.additionalProperties === false) {
        issues.push({ path: `${path}.${key}`, code: 'unknownMember', message: `${path}.${key}: is not a member this prop takes` })
      } else if (isRecord(shape.additionalProperties)) {
        issues.push(...checkPropValue(member, shape.additionalProperties, `${path}.${key}`))
      }
    }
  }
  return issues
}

// ============================================================
// COERCING A VALUE
// ============================================================

function coerceTo(value: unknown, type: PropShapeType): unknown {
  if (fitsType(value, type)) return value
  if ((type === 'number' || type === 'integer') && typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim())
    if (Number.isFinite(n) && (type === 'number' || Number.isInteger(n))) return n
  }
  if (type === 'boolean' && typeof value === 'string') {
    if (value === 'true') return true
    if (value === 'false') return false
  }
  if (type === 'string' && (typeof value === 'number' || typeof value === 'boolean')) return String(value)
  return undefined
}

/**
 * `value` brought to its shape where that loses nothing — a numeric string to
 * a number, `"true"`/`"false"` to a boolean, a number or boolean to a string —
 * with the defaults of missing object members and array-item members filled
 * in. A value that cannot be brought to its shape is returned as it is (the
 * check then reports it). The same reference comes back when nothing changed.
 */
export function coercePropValue(value: unknown, shape: PropShape | undefined): unknown {
  if (!shape || value === undefined) return value
  const branches = branchesOf(shape)
  if (branches && branches.length > 0) {
    if (branches.some((b) => checkPropValue(value, b, '').length === 0)) return value
    for (const b of branches) {
      const c = coercePropValue(value, b)
      if (c !== value && checkPropValue(c, b, '').length === 0) return c
    }
    return value
  }
  let out = value
  const types = typesOf(shape)
  if (types && !types.some((t) => fitsType(value, t))) {
    for (const t of types) {
      const c = coerceTo(value, t)
      if (c !== undefined) {
        out = c
        break
      }
    }
  }
  if (Array.isArray(out) && isRecord(shape.items)) {
    const items = shape.items
    let changed = false
    const next = out.map((item: unknown) => {
      const c = coercePropValue(item, items)
      if (c !== item) changed = true
      return c
    })
    if (changed) out = next
  } else if (isRecord(out) && (isRecord(shape.properties) || isRecord(shape.additionalProperties))) {
    const record = out
    const props = membersOf(shape)
    let next: Record<string, unknown> | null = null
    const set = (key: string, v: unknown): void => {
      next ??= { ...record }
      next[key] = v
    }
    for (const [key, member] of Object.entries(props)) {
      const current = own(record, key)
      if (current === undefined) {
        if (member.default !== undefined) set(key, member.default)
        continue
      }
      const c = coercePropValue(current, member)
      if (c !== current) set(key, c)
    }
    if (isRecord(shape.additionalProperties)) {
      const rest = shape.additionalProperties
      for (const [key, current] of Object.entries(record)) {
        if (Object.hasOwn(props, key)) continue
        const c = coercePropValue(current, rest)
        if (c !== current) set(key, c)
      }
    }
    if (next) out = next
  }
  return out
}

// ============================================================
// THE RUNTIME'S READING
// ============================================================

/** Whether a shape accepts `null` (so a `null` value is a value, not an absence). */
function acceptsNull(shape: PropShape | undefined): boolean {
  if (!shape) return true
  const types = typesOf(shape)
  if (types) return types.includes('null')
  const branches = branchesOf(shape)
  if (branches) return branches.some(acceptsNull)
  return listOf(shape.enum)?.includes(null) ?? true
}

/**
 * The props a block renders with: `props` with every declared prop's default
 * filled in where it is missing, values coerced to their shapes. A value
 * that still does not fit is kept as coerced and reported, never replaced by
 * the default. A `null` where the shape takes no `null` counts as missing. Props
 * the manifest does not declare pass through untouched.
 *
 * Never throws. Each problem goes to `onIssue` (the runtime reports it as a
 * developer warning in `pwf dev`). The same object comes back when nothing
 * changed, so a renderer can memoise on it.
 */
export function applyBlockProps(
  props: Readonly<Record<string, unknown>>,
  descriptors: readonly BlockPropDescriptor[] | undefined,
  onIssue?: (issue: PropIssue) => void
): Readonly<Record<string, unknown>> {
  if (!descriptors || descriptors.length === 0) return props
  let out: Record<string, unknown> | null = null
  const set = (key: string, v: unknown): void => {
    out ??= { ...props }
    out[key] = v
  }
  for (const d of descriptors) {
    const shape = d.jsonSchema
    const fallback = propDefault(d)
    let value = props[d.name]
    if (value === null && !acceptsNull(shape)) value = undefined
    if (value === undefined) {
      if (fallback !== undefined) set(d.name, fallback)
      else {
        if (props[d.name] === null) set(d.name, undefined)
        if (d.required) onIssue?.({ path: d.name, code: 'required', message: `${d.name}: is required` })
      }
      continue
    }
    const coerced = coercePropValue(value, shape)
    const issues = checkPropValue(coerced, shape, d.name)
    if (issues.length > 0) {
      // A value that does not fit is KEPT (coerced as far as it goes) and
      // reported, never swapped for the default: bound data (rows read
      // through a field mapping, an item missing a member) is the app's, and
      // replacing it would silently draw something the app did not write.
      for (const issue of issues) onIssue?.(issue)
    }
    if (coerced !== value) {
      set(d.name, coerced)
    }
  }
  return out ?? props
}

// ============================================================
// CHECKING A DECLARATION
// ============================================================

/**
 * What in a declared shape this module cannot read: a keyword outside
 * {@link PROP_SHAPE_KEYWORDS}, a `type` that is not a JSON type, a `pattern`
 * that is not a RegExp, a `default` that does not fit the shape. Messages
 * name the path (`items.label`). `pwf validate` reports them on a manifest.
 */
export function propShapeProblems(shape: unknown, path: string): string[] {
  const out: string[] = []
  if (!isRecord(shape)) return [`${path}: a shape is an object`]
  for (const key of Object.keys(shape)) {
    if (!PROP_SHAPE_KEYWORDS.includes(key) && key !== '$schema') out.push(`${path}: "${key}" is not a keyword a prop shape reads`)
  }
  const types = shape['type'] === undefined ? [] : Array.isArray(shape['type']) ? shape['type'] : [shape['type']]
  for (const t of types) {
    if (!['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'].includes(t as string)) {
      out.push(`${path}: type ${show(t)} is not a JSON type`)
    }
  }
  const wrong = (keys: readonly string[], fits: (v: unknown) => boolean, type: string): void => {
    for (const key of keys) if (shape[key] !== undefined && !fits(shape[key])) out.push(`${path}: ${key} is not ${type}`)
  }
  wrong(['items', 'properties'], isRecord, 'an object')
  wrong(['enum', 'required', 'anyOf', 'oneOf'], Array.isArray, 'a list')
  wrong(['pattern'], (v) => typeof v === 'string', 'a string')
  if (typeof shape['pattern'] === 'string') {
    try {
      new RegExp(shape['pattern'], 'u')
    } catch {
      out.push(`${path}: pattern ${show(shape['pattern'])} is not a valid RegExp`)
    }
  }
  if (isRecord(shape['items'])) out.push(...propShapeProblems(shape['items'], `${path}[]`))
  if (isRecord(shape['properties'])) {
    for (const [k, v] of Object.entries(shape['properties'])) out.push(...propShapeProblems(v, `${path}.${k}`))
  }
  if (isRecord(shape['additionalProperties'])) out.push(...propShapeProblems(shape['additionalProperties'], `${path}.*`))
  for (const key of ['anyOf', 'oneOf'] as const) {
    const list = shape[key]
    if (Array.isArray(list)) list.forEach((b, i) => out.push(...propShapeProblems(b, `${path}|${i}`)))
  }
  if (out.length === 0 && shape['default'] !== undefined) {
    for (const issue of checkPropValue(shape['default'], shape as PropShape, `${path} default`)) out.push(issue.message)
  }
  return out
}

const EXPRESSION = /\{\{([\s\S]*?)\}\}/g
const NOT_ROOTS: ReadonlySet<string> = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity', 'and', 'or', 'not', 'in', 'typeof', 'instanceof', 'new', 'void'])

/**
 * The roots the `{{…}}` expressions of a string read: each name that is not a
 * member (`.x`), an object key, a string's text or a helper call (`t(`).
 * `"{{state.toasts}}"` reads `state`; `"{{t('a.b')}}"` reads nothing;
 * `"{{first(rows).x}}"` reads `rows`.
 */
export function expressionRoots(text: string): string[] {
  const roots = new Set<string>()
  for (const m of text.matchAll(EXPRESSION)) {
    // Strings and template text out first: their words are not names.
    const code = (m[1] ?? '').replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
    const name = /[A-Za-z_$][\w$]*/g
    for (let n = name.exec(code); n; n = name.exec(code)) {
      const word = n[0]
      const before = code.slice(0, n.index).trimEnd()
      const after = code.slice(n.index + word.length).trimStart()
      if (before.endsWith('.') && !before.endsWith('..')) continue // a member
      if (after.startsWith('(')) continue // a helper call
      if (after.startsWith(':') && /[{,]$/.test(before)) continue // an object key
      if (NOT_ROOTS.has(word) || /^\d/.test(word)) continue
      roots.add(word)
    }
  }
  return [...roots]
}

/** The roots of `value`'s expressions (at any depth) that `allowed` does not name; `[]` when it reads only those. */
export function rootsOutside(value: unknown, allowed: readonly string[]): string[] {
  const out = new Set<string>()
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      for (const r of expressionRoots(v)) if (!allowed.includes(r)) out.add(r)
    } else if (Array.isArray(v)) v.forEach(walk)
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(value)
  return [...out]
}
