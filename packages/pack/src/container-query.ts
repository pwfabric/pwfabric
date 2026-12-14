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
  readonly parent: Block | undefined
}

/** Every `prelude { … }` of the text, nested ones too, each knowing its parent. */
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
      const block: Block = { prelude: raw.trim(), start: from + (raw.length - raw.trimStart().length), declarations: '', parent: open[open.length - 1] }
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

/** Blanks comments and template interpolations so their braces and text do not count; keeps every newline. */
function masked(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/\$\{[^}`]*\}/g, (c) => 'x'.padEnd(c.length, 'x'))
}

const DECLARES_CONTAINER = /(?:^|[\s;])container(?:-type)?\s*:\s*(?!none\b)[^;]/i

/** Splits a selector list on its top-level commas. */
const selectorsOf = (prelude: string): string[] => prelude.split(',').map((s) => s.trim()).filter(Boolean)

/** Whether `part` is `selector` itself, with only a pseudo-class or an attribute added (the same element). */
function sameElement(part: string, selector: string): boolean {
  return part === selector || (part.startsWith(selector) && /^(?::(?!:)|\[)/.test(part.slice(selector.length)) && !/[\s>+~]/.test(part.slice(selector.length).replace(/\([^)]*\)|\[[^\]]*\]/g, '')))
}

/**
 * The 1-based line of the first rule inside an `@container` block that styles
 * the element declaring the container, with that selector; `undefined` when
 * there is none.
 */
export function containerQueryOnSelf(source: string): { line: number; selector: string } | undefined {
  const text = masked(source)
  const blocks = blocksOf(text)
  const containers = new Set<string>()
  for (const b of blocks) {
    if (b.prelude.startsWith('@') || !DECLARES_CONTAINER.test(b.declarations)) continue
    for (const s of selectorsOf(b.prelude)) if (!/[\s>+~]/.test(s)) containers.add(s)
  }
  if (containers.size === 0) return undefined
  let found: { start: number; selector: string } | undefined
  for (const b of blocks) {
    if (b.prelude.startsWith('@')) continue
    let inside = false
    for (let p = b.parent; p; p = p.parent) if (/^@container\b/i.test(p.prelude)) inside = true
    if (!inside) continue
    for (const part of selectorsOf(b.prelude)) {
      for (const sel of containers) {
        if (sameElement(part, sel) && (found === undefined || b.start < found.start)) found = { start: b.start, selector: sel }
      }
    }
  }
  return found ? { line: text.slice(0, found.start).split('\n').length, selector: found.selector } : undefined
}
