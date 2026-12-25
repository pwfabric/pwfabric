/**
 * CSS TEXT AT THE STYLESHEET SINK.
 *
 * Every value, property name, selector and keyframe body the engine writes into
 * a generated stylesheet goes through this module, so none of them can end its
 * own declaration or rule, start another, or close the `<style>` element. What
 * is valid comes out as it was written (`calc()`, `var()`, gradients, a
 * `url(data:…;base64,…)`, quoted names, escapes). The one rewriting is `<` inside
 * a string or an address, written as the escape `\3c `: the same character to CSS,
 * and the same text whether a server or a browser writes the element.
 *
 * Text is read token by token as CSS Syntax does, never by searching for a
 * character: a `}` in a string is text, a `"` after a backslash is not a quote.
 * Where browsers may disagree about a token (`u\72l(`), the text is refused.
 *
 * Pure, dependency-free and linear in the text: it ships to every visitor.
 *
 * @module @pwfabric/contracts/fabric/css-text
 */

const NEWLINE = /[\n\r\f]/
const SPACE = /[ \t\n\r\f]/
const HEX = /[0-9a-f]/i
const NAME_CHAR = /[\w\u0080-\uffff-]/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/

/** The end of the escape whose backslash is at `at`; -1 when it escapes nothing (a newline or the end of the text). */
function escapeEnd(text: string, at: number): number {
  let i = at + 1
  if (i >= text.length || NEWLINE.test(text[i] as string)) return -1
  if (!HEX.test(text[i] as string)) return i + 1
  while (i < text.length && i < at + 7 && HEX.test(text[i] as string)) i++
  // One white space after a hex escape belongs to it.
  if (text[i] === '\r' && text[i + 1] === '\n') return i + 2
  return i < text.length && SPACE.test(text[i] as string) ? i + 1 : i
}

function stringEnd(text: string, at: number): number {
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i] as string
    if (c === text[at]) return i + 1
    if (c === '\\') {
      i++
      if (text[i] === '\r' && text[i + 1] === '\n') i++
    } else if (NEWLINE.test(c)) return -1
  }
  return -1
}

/** The end of an unquoted address, from just after `url(`; -1 when a browser would not read it as one. */
function addressEnd(text: string, from: number): number {
  let ended = false
  for (let i = from; i < text.length; ) {
    const c = text[i] as string
    if (c === ')') return i + 1
    if (SPACE.test(c)) {
      ended = true
      i++
      continue
    }
    if (ended || c === '"' || c === "'" || c === '(' || CONTROL.test(c)) return -1
    i = c === '\\' ? escapeEnd(text, i) : i + 1
    if (i < 0) return -1
  }
  return -1
}

function nameEnd(text: string, at: number): number {
  let i = at
  while (i < text.length) {
    if (NAME_CHAR.test(text[i] as string)) i++
    else if (text[i] === '\\') {
      const end = escapeEnd(text, i)
      if (end < 0) break
      i = end
    } else break
  }
  return i
}

/**
 * The end of the CSS token that starts at `at`: a whole string, comment, name
 * (with its escapes) or unquoted `url(…)`, else one character. -1 when the token
 * never ends, or is one browsers may read differently.
 */
export function cssTokenEnd(text: string, at: number): number {
  const c = text[at] as string
  if (c === '"' || c === "'") return stringEnd(text, at)
  if (c === '/' && text[at + 1] === '*') {
    const end = text.indexOf('*/', at + 2)
    return end < 0 ? -1 : end + 2
  }
  const marked = c === '#' || c === '@'
  const start = marked ? at + 1 : at
  const end = nameEnd(text, start)
  if (end === start) return c === '\\' ? -1 : at + 1
  if (text[end] !== '(') return end
  const name = text.slice(start, end)
  if (marked || name.includes('\\')) return -1
  if (!/url$/i.test(name)) return end
  if (name.length > 3) return /[\u0080-\uffff]/.test(name) ? -1 : end
  let i = end + 1
  while (i < text.length && SPACE.test(text[i] as string)) i++
  // A quoted address is an ordinary function around a string.
  return text[i] === '"' || text[i] === "'" ? end : addressEnd(text, i)
}

const CLOSER: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }

/** `<` as its escape, in a string or an address (an already escaped one too). */
function withoutLessThan(token: string): string {
  return token.includes('<') ? token.replace(/\\[^]|</g, (m) => (m === '<' || m === '\\<' ? '\\3c ' : m)) : token
}

/**
 * `text` cut at each top-level `separator`, or `undefined` when it does not stay
 * inside what is written around it: a bracket, string or comment left open or
 * closed twice, a brace (unless `braces`), a `<` or a control character.
 */
function containedParts(text: string, separator: string, braces = false): string[] | undefined {
  const open: string[] = []
  const parts: string[] = []
  let part = ''
  for (let i = 0; i < text.length; ) {
    const end = cssTokenEnd(text, i)
    if (end < 0) return undefined
    const token = text.slice(i, end)
    i = end
    if (token.length > 1) {
      part += withoutLessThan(token)
      continue
    }
    if (token === '<' || CONTROL.test(token) || (!braces && (token === '{' || token === '}'))) return undefined
    const closer = CLOSER[token]
    if (closer !== undefined) open.push(closer)
    else if ((token === ')' || token === ']' || token === '}') && open.pop() !== token) return undefined
    if (token === separator && open.length === 0) {
      parts.push(part)
      part = ''
    } else part += token
  }
  if (open.length > 0) return undefined
  parts.push(part)
  return parts
}

/**
 * `value` as it may be written after `property:` in a rule, or `undefined` when it
 * could leave its declaration. A finite number is its digits.
 */
export function cssValueText(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value !== 'string') return undefined
  const parts = containedParts(value, ';')
  return parts?.length === 1 ? parts[0] : undefined
}

/** Whether `name` is a CSS property name in kebab-case (`margin-top`, `-webkit-line-clamp`) or a custom property (`--brand`). */
export function isCssPropertyName(name: string): boolean {
  return /^(?:--[\w\u0080-\uffff-]+|-?[a-z][a-z0-9-]*)$/i.test(name)
}

/** `name:value` (then `suffix`, such as ` !important`), or `undefined` when the name or the value cannot be written safely. */
export function cssDeclaration(name: string, value: unknown, suffix = ''): string | undefined {
  const text = isCssPropertyName(name) ? cssValueText(value) : undefined
  return text === undefined ? undefined : `${name}:${text}${suffix}`
}

/** The selectors of a comma-separated list, or `undefined` when the text could leave the rule's selector. */
export function cssSelectors(list: string): string[] | undefined {
  return containedParts(list, ',')
}

/** Rules as they may be written inside another rule's braces (a `@keyframes` body), or `undefined` when they could leave them. */
export function cssBlockText(rules: string): string | undefined {
  return containedParts(rules, '', true)?.[0]
}

/** `text` as the inside of a quoted CSS string, such as an attribute selector's value. */
export function cssStringText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/["\\<\u0000-\u001f\u007f]/g, (c) => (c === '"' || c === '\\' ? `\\${c}` : `\\${c.charCodeAt(0).toString(16)} `))
}
