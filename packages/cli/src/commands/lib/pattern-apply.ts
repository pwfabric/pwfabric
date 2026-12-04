/**
 * Applying a pattern atom to a new page, as pattern-format §4 says a host
 * does: the id prefix replaces `{{ID}}`, every required slot must have a
 * value (none is invented), a string that is exactly one slot takes the
 * value with its JSON type, a slot inside a longer string takes it as text,
 * an optional slot left out removes the member that is exactly it (and is
 * the empty string inside a longer one), no slot token may be left, and the
 * the caller's blocks (`MAIN` in a shell, `BANDS` in a weave) become the
 * children of the main-slot node (§3.4, §4 step 5), and the
 * wiring moves into the page's
 * `platform/persistence` (`dataSources`, `initialState`, `sessionState`, `behaviors`) and
 * `platform/entities` (`formBindings`) configuration.
 */
import { CommandFailure } from './failure.js'
import { isObject, type JsonObject } from './app-files.js'

const SLOT = /\{\{([A-Z0-9_]+)\}\}/g
const WHOLE_SLOT = /^\{\{([A-Z0-9_]+)\}\}$/
const MAIN_SLOTS = new Set(['MAIN', 'BANDS'])

/** A slot's description: the declaration string, or its `description`. */
export function slotDescription(declaration: unknown): string {
  if (typeof declaration === 'string') return declaration
  if (isObject(declaration) && typeof declaration['description'] === 'string') {
    const type = typeof declaration['type'] === 'string' ? ` (${declaration['type']})` : ''
    return `${declaration['description']}${type}`
  }
  return ''
}

/** A typed slot declared `optional: true` (pattern-format §3). */
export function isOptionalSlot(declaration: unknown): boolean {
  return isObject(declaration) && declaration['optional'] === true
}

/** The declared slots of a pattern, without `{{ID}}` and the main slots (which are filled with blocks, not values). */
export function declaredSlots(pattern: JsonObject): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const placeholders = isObject(pattern['placeholders']) ? pattern['placeholders'] : {}
  for (const [token, declaration] of Object.entries(placeholders)) {
    const name = WHOLE_SLOT.exec(token)?.[1]
    if (!name || name === 'ID' || MAIN_SLOTS.has(name)) continue
    out.set(name, declaration)
  }
  return out
}

/** What a string that is exactly an optional slot left out becomes: nothing, so its member is removed. */
const LEFT_OUT = Symbol('left out')

/**
 * Fills the slots of `value`. A string that is exactly a slot in `leftOut`
 * becomes LEFT_OUT and its object member or list item is dropped: the block
 * or the wiring then takes its own default, the one the slot's description
 * documents ("left out, the field shows"). Writing "" there instead is a
 * value neither the filler gave nor the pattern chose: an empty label, an
 * empty failure copy where the generic one was promised.
 */
function substitute(value: unknown, values: ReadonlyMap<string, unknown>, leftOut: ReadonlySet<string>): unknown {
  if (typeof value === 'string') {
    const whole = WHOLE_SLOT.exec(value)?.[1]
    if (whole !== undefined && leftOut.has(whole)) return LEFT_OUT
    if (whole !== undefined && values.has(whole)) return values.get(whole)
    return value.replace(SLOT, (token, name: string) => {
      // Inside a longer string the slot is text, and an optional one left out is no text.
      if (leftOut.has(name)) return ''
      if (!values.has(name)) return token
      const v = values.get(name)
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v)
      throw new CommandFailure('PATTERN_SLOT_INVALID', `the slot ${name} sits inside a longer string, so it takes text, a number or a boolean, not ${JSON.stringify(v)}`)
    })
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, values, leftOut)).filter((v) => v !== LEFT_OUT)
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .map(([k, v]) => [k, substitute(v, values, leftOut)] as const)
        .filter(([, v]) => v !== LEFT_OUT)
    )
  }
  return value
}

function leftover(value: unknown): string[] {
  const found = new Set<string>()
  const walk = (v: unknown): void => {
    if (typeof v === 'string') for (const m of v.matchAll(SLOT)) found.add(m[1] as string)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (isObject(v)) Object.values(v).forEach(walk)
  }
  walk(value)
  return [...found]
}

export interface AppliedPattern {
  readonly blocks: unknown[]
  readonly capabilities: JsonObject[]
}

/**
 * Expands `pattern` with the id prefix `id` and the slot `values`. A required
 * slot with no value, or a token left after substitution, is
 * PATTERN_SLOT_MISSING, listing each slot with its description.
 */
export function applyPattern(pattern: JsonObject, id: string, values: ReadonlyMap<string, unknown>): AppliedPattern {
  const slots = declaredSlots(pattern)
  // pattern-format §3.2: an optional slot the filler leaves out is no value, not "" (see substitute).
  const leftOut = new Set([...slots].filter(([name, declaration]) => !values.has(name) && isOptionalSlot(declaration)).map(([name]) => name))
  const missing = [...slots.keys()].filter((name) => !values.has(name) && !leftOut.has(name))
  if (missing.length > 0) {
    throw new CommandFailure('PATTERN_SLOT_MISSING', `the pattern needs a value for every required slot (pattern-format §4 step 2)`, {
      lines: [
        `pwf page add: the pattern "${String(pattern['name'])}" needs a value for ${missing.length === 1 ? 'its slot' : 'each of its slots'}; give each with --slot NAME=value (JSON for a list, an object, a number or a boolean):`,
        ...missing.map((name) => `  ${name}: ${slotDescription(slots.get(name))}`),
      ],
    })
  }
  // The main slot (MAIN in a shell, BANDS in a weave) takes blocks, not a value: §4 step 5.
  const mainName = mainSlotOf(pattern)
  const mainBlocks = mainName !== undefined && values.has(mainName) ? blocksOf(mainName, values.get(mainName)) : undefined
  const unknown = [...values.keys()].filter((name) => !slots.has(name) && name !== mainName)
  if (unknown.length > 0) {
    const main = unknown.filter((n) => MAIN_SLOTS.has(n))
    const why = main.length > 0 ? ` (${main.join(', ')} is the main slot of a shell or weave; this pattern declares none)` : ''
    throw new CommandFailure('PATTERN_SLOT_UNKNOWN', `the pattern "${String(pattern['name'])}" has no slot ${unknown.join(', ')}${why}`)
  }
  const all = new Map(values)
  if (mainName !== undefined) all.delete(mainName)
  all.set('ID', id)
  const expand = (member: string): unknown => {
    const out = pattern[member] === undefined ? undefined : substitute(pattern[member], all, leftOut)
    return out === LEFT_OUT ? undefined : out
  }
  const expanded = expand('snippet')
  const snippet = mainBlocks === undefined ? expanded : withMainBlocks(expanded, mainBlocks, String(pattern['name']))
  const wiring = { dataSources: expand('dataSources'), initialState: expand('initialState'), sessionState: expand('sessionState'), behaviors: expand('behaviors'), formBindings: expand('formBindings') }
  const left = leftover([snippet, wiring])
  if (left.length > 0) throw new CommandFailure('PATTERN_SLOT_MISSING', `the expanded pattern still holds ${left.map((n) => `{{${n}}}`).join(', ')}`)
  const blocks = Array.isArray(snippet) ? snippet : snippet === undefined ? [] : [snippet]
  const capabilities: JsonObject[] = []
  const persistence: JsonObject = {}
  for (const key of ['dataSources', 'initialState', 'sessionState', 'behaviors'] as const) if (wiring[key] !== undefined) persistence[key] = wiring[key]
  if (Object.keys(persistence).length > 0) capabilities.push({ capability: 'platform/persistence', config: persistence })
  if (wiring.formBindings !== undefined) capabilities.push({ capability: 'platform/entities', config: { formBindings: wiring.formBindings } })
  return { blocks, capabilities }
}

/** The main slot a shell (`{{MAIN}}`) or weave (`{{BANDS}}`) declares, if any. */
function mainSlotOf(pattern: JsonObject): string | undefined {
  const placeholders = isObject(pattern['placeholders']) ? pattern['placeholders'] : {}
  return ['MAIN', 'BANDS'].find((name) => `{{${name}}}` in placeholders)
}

/** The caller's blocks for the main slot: one block node, or a list of them. */
function blocksOf(name: string, value: unknown): unknown[] {
  const list = Array.isArray(value) ? value : [value]
  if (list.length === 0 || !list.every((b) => isObject(b) && typeof b['type'] === 'string')) {
    throw new CommandFailure('PATTERN_SLOT_INVALID', `--slot ${name}= takes the page's blocks: a block ({"type": …}) or a JSON list of them, placed as the children of the pattern's main node`)
  }
  return list
}

/**
 * The expanded snippet with `blocks` as the children of its main-slot node:
 * the FIRST node, depth first in document order, whose `children` is an
 * empty list (pattern-format §3.4) — the node a layout made from the same
 * shell holds its `{ "type": "pw:page" }` in.
 */
function withMainBlocks(snippet: unknown, blocks: unknown[], name: string): unknown {
  let placed = false
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!isObject(node) || placed) return node
    const children = node['children']
    if (Array.isArray(children) && children.length === 0) {
      placed = true
      return { ...node, children: blocks }
    }
    return Array.isArray(children) ? { ...node, children: children.map(walk) } : node
  }
  const out = walk(snippet)
  if (!placed) throw new CommandFailure('PATTERN_SLOT_INVALID', `the pattern "${name}" declares a main slot but has no node with empty children to hold it (pattern-format §3.4)`)
  return out
}

/** `NAME=value`: JSON when the value parses as a list, an object, a number, a boolean or null; text otherwise. */
export function parseSlotValue(raw: string): [string, unknown] {
  const eq = raw.indexOf('=')
  const name = eq > 0 ? raw.slice(0, eq) : ''
  if (!/^[A-Z0-9_]+$/.test(name)) throw new CommandFailure('PATTERN_SLOT_INVALID', `--slot "${raw}" is not NAME=value with an upper-case slot name`)
  const text = raw.slice(eq + 1)
  if (/^\s*(?:[[{]|-?\d|true\b|false\b|null\b)/.test(text)) {
    try {
      return [name, JSON.parse(text)]
    } catch {
      // text after all ("12 loaves")
    }
  }
  return [name, text]
}
