/**
 * A container query never applies to the container itself: `@container (…)`
 * is evaluated against the nearest ANCESTOR that declares a container, so a
 * rule inside it that selects the very element declaring `container-type`
 * matches nothing, at any width. The fix is an inner element (the rule goes
 * on a child of the container) or a wrapper (the container moves up one level).
 *
 * This reads the CSS in a block's source (a style sheet in a template string,
 * a `.css` file) as plain text, no parser: it finds the rules that declare a
 * container, the `@container` blocks, and a rule inside one whose selector is
 * exactly a declaring selector (or that element with a pseudo-class or an
 * attribute). A selector it cannot settle by sight is left alone: it reports
 * only what it is sure of.
 */

/** A rule or an at-rule block: what is before its `{`, the declarations written directly in it, and where it starts. */
interface Block {
  prelude: string
  start: number
  declarations: string
  /** Whether it stands inside an `@container` block, at any depth. */
  readonly queried: boolean
}

const AT_CONTAINER = /@container\b/i

/** Every `prelude { … }` of the text, nested ones too, in the order they start. */
function blocksOf(text: string): Block[] {
  const out: Block[] = []
  const open: Block[] = []
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{') {
      // After the last `;` or `}`: a selector or an at-rule's condition.
      let raw = text.slice(from, i)
      // A style sheet inside a string: the JavaScript before its opening quote is not the selector.
      const quote = Math.max(raw.lastIndexOf('`'), raw.lastIndexOf("'"), raw.lastIndexOf('"'))
      if (quote >= 0 && /^\s*[.#:@*&a-z]/i.test(raw.slice(quote + 1))) {
        from += quote + 1
        raw = raw.slice(quote + 1)
      }
      const parent = open[open.length - 1]
      const queried = parent !== undefined && (parent.queried || (parent.prelude.startsWith('@') && AT_CONTAINER.test(parent.prelude)))
      const block: Block = { prelude: raw.trim(), start: from + (raw.length - raw.trimStart().length), declarations: '', queried }
      open.push(block)
      out.push(block)
      from = i + 1
    } else if (c === '}') {
      const block = open.pop()
      if (block) block.declarations += ` ${text.slice(from, i)}`
      from = i + 1
    } else if (c === ';') {
      const block = open[open.length - 1]
      if (block) block.declarations += ` ${text.slice(from, i + 1)}`
      from = i + 1
    }
  }
  return out
}

/**
 * The text with its block comments blanked, every newline kept. An opener
 * that nothing closes is matched to the end and left as it is, so the text
 * after it is read once, not again from every later opener.
 */
export function blankComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?(\*\/|$)/g, (c, close: string) => (close ? c.replace(/[^\n]/g, ' ') : c))
}

/** Blanks comments and template interpolations so their braces and text do not count; keeps every newline. */
function masked(source: string): string {
  return blankComments(source)
    .replace(/\$\{[^}`]*(\}?)/g, (c, close: string) => (close ? 'x'.repeat(c.length) : c))
}

const DECLARES_CONTAINER = /(?:^|[\s;])container(?:-type)?\s*:\s*(?!none\b)[^;]/i

/** Splits a selector list on its top-level commas. */
const selectorsOf = (prelude: string): string[] => prelude.split(',').map((s) => s.trim()).filter(Boolean)

/** The longest selector read: more than anyone writes for one element. A longer one is left alone. */
const MAX_SELECTOR = 256

/** Whether a combinator stands in the selector from `from` on, outside every `(…)` and `[…]`; also when one of those is left open. */
function combinesFrom(selector: string, from: number): boolean {
  let depth = 0
  for (let i = from; i < selector.length; i++) {
    const c = selector[i] as string
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (depth === 0 && /[\s>+~]/.test(c)) return true
  }
  return depth !== 0
}

/** The declaring selector that names the same element as `part`: `part` itself, or `part` without a pseudo-class or an attribute it adds. */
function containerNamed(part: string, containers: ReadonlySet<string>): string | undefined {
  if (containers.has(part)) return part
  for (let i = 1; i < part.length; i++) {
    if (part[i] !== '[' && (part[i] !== ':' || part[i + 1] === ':')) continue
    const base = part.slice(0, i)
    if (containers.has(base) && !combinesFrom(part, i)) return base
  }
  return undefined
}

/**
 * The 1-based line of the first rule inside an `@container` block that styles
 * the element declaring the container, with that selector; `undefined` when
 * there is none.
 */
export function containerQueryOnSelf(source: string): { line: number; selector: string } | undefined {
  if (!AT_CONTAINER.test(source)) return undefined
  const text = masked(source)
  const blocks = blocksOf(text)
  const containers = new Set<string>()
  for (const b of blocks) {
    if (b.prelude.startsWith('@') || !DECLARES_CONTAINER.test(b.declarations)) continue
    for (const s of selectorsOf(b.prelude)) if (s.length <= MAX_SELECTOR && !/[\s>+~]/.test(s)) containers.add(s)
  }
  if (containers.size === 0) return undefined
  // The blocks are in the order they start in.
  for (const b of blocks) {
    if (!b.queried || b.prelude.startsWith('@')) continue
    for (const part of selectorsOf(b.prelude)) {
      const selector = part.length <= MAX_SELECTOR ? containerNamed(part, containers) : undefined
      if (selector !== undefined) return { line: text.slice(0, b.start).split('\n').length, selector }
    }
  }
  return undefined
}
