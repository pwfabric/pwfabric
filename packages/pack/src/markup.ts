/**
 * Screening of static markup (HTML, XHTML, XML): whether a file holds script,
 * found by reading its tags as a browser reads them. Unlike an SVG (./svg.ts)
 * a document is not held to an allowlist: a static page may use any element
 * that carries no script.
 *
 * How a tag is read depends only on the text from its `<` on, so every `<`
 * that can start a tag is read, wherever it stands (a comment, an attribute
 * value, a `<title>`). What a browser takes for a tag is always among them.
 *
 * @module @pwfabric/pack/markup
 */

/** Control characters no markup needs. ESC switches character sets in ISO-2022-JP, NUL marks UTF-16. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\0-\x08\x0b\x0e-\x1f]/
/** What starts a tag's name, in HTML or (with a prefix of any script) in XML. */
const NAME_START = /[a-z_:\x80-\uffff]/
/** The runs a tag is made of, each read from where the last ended. */
const RUN = {
  name: /[^\t\n\f\r >/]*/y,
  attribute: /[^\t\n\f\r >/=]*/y,
  value: /[^\t\n\f\r >]*/y,
  space: /[\t\n\f\r ]*/y,
  between: /[\t\n\f\r /]*/y,
}
/** The index at which the run of `kind` from `at` ends. */
function endOf(kind: RegExp, text: string, at: number): number {
  kind.lastIndex = at
  kind.test(text)
  return kind.lastIndex
}

/** The references that spell a character of `javascript:` or one a browser drops from a URL, decoded; `value` is in lower case. */
function decode(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+);?|#([0-9]+);?|(colon|tab|newline);)/g, (_, hex?: string, dec?: string, name?: string) => {
    if (name) return name === 'colon' ? ':' : ' '
    const code = hex ? parseInt(hex, 16) : Number(dec)
    return code < 0x80 ? String.fromCharCode(code).toLowerCase() : '?'
  })
}

/** Why an attribute carries script. Names and values are in lower case. */
function attributeReason(name: string, value: string): string | undefined {
  const local = name.slice(name.lastIndexOf(':') + 1)
  if (local.startsWith('on')) return 'holds an on… event attribute'
  if (local === 'srcdoc') return 'holds a srcdoc attribute, a document of its own'
  const plain = decode(value).replace(/[\0-\x20]/g, '')
  if (plain.includes('javascript:')) return 'holds a javascript: URL'
  if (local === 'attributename' && plain.startsWith('on')) return 'animates an on… event attribute'
  return undefined
}

/** Reads the tag whose name starts at `at`: where it ends, and why it is script. A tag the text ends in is no tag. */
function readTag(text: string, at: number): { end: number; reason?: string } {
  const n = text.length
  let i = endOf(RUN.name, text, at)
  const name = text.slice(at, i)
  let reason = name.slice(name.lastIndexOf(':') + 1) === 'script' ? 'holds a <script> element' : undefined
  for (;;) {
    i = endOf(RUN.between, text, i)
    if (i >= n) return { end: n }
    if (text[i] === '>') return reason === undefined ? { end: i } : { end: i, reason }
    // A name may start with "=": it is then part of the name.
    const from = i
    i = endOf(RUN.attribute, text, i + 1)
    const attribute = text.slice(from, i)
    i = endOf(RUN.space, text, i)
    if (text[i] !== '=') continue
    i = endOf(RUN.space, text, i + 1)
    const quote = text[i]
    let value: string
    if (quote === '"' || quote === "'") {
      const close = text.indexOf(quote, i + 1)
      if (close < 0) return { end: n }
      value = text.slice(i + 1, close)
      i = close + 1
    } else {
      const end = endOf(RUN.value, text, i)
      value = text.slice(i, end)
      i = end
    }
    reason ??= attributeReason(attribute, value)
  }
}

/** Why a markup file is script, as a phrase that follows its name, or `undefined`. */
export function markupScriptReason(bytes: Uint8Array): string | undefined {
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0xff && bytes[1] === 0xfe)) return 'is UTF-16 text, which is not read for script: save it as UTF-8'
  // One character per byte: with UTF-16 and ESC refused, an ASCII byte is that
  // character in every encoding a browser reads, or part of a letter.
  const text = new TextDecoder('latin1').decode(bytes).toLowerCase()
  if (CONTROL.test(text)) return 'holds a control character'
  if (text.includes('<script')) return 'holds a <script> element'
  if (/javascript\s*:/.test(text)) return 'holds a javascript: URL'
  // In XML a declaration can write any element or attribute into the document, and an XSL style sheet the whole of it.
  if (text.includes('<!entity') || text.includes('<!attlist')) return 'declares an entity or an attribute default'
  if (text.includes('<?xml-stylesheet')) return 'names an XML style sheet, which can write script'
  // Tags are read one after another; only a "<" inside a tag is read twice.
  let budget = 2 * text.length + 1_000_000
  for (let lt = text.indexOf('<'); lt >= 0; lt = text.indexOf('<', lt + 1)) {
    if (!NAME_START.test(text[lt + 1] ?? '')) continue
    const tag = readTag(text, lt + 1)
    if (tag.reason) return tag.reason
    budget -= tag.end - lt
    if (budget < 0) return 'has too many "<" inside its tags to be read for script'
  }
  return undefined
}
