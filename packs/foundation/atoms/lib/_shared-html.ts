/**
 * THE HTML SANITIZER every block that draws an author's HTML shares: prose,
 * an accordion item's body, the headings a table of contents reads. One
 * string walk, the same on the server and in the browser (see sanitizeHtml).
 */

/** How a heading's anchor name is written (prose `anchors`). */
export type AnchorStyle = 'compact' | 'github'

/** The kinds of token a code block marks; each is coloured from the theme. */
export const CODE_TOKENS = ['keyword', 'string', 'comment', 'number', 'function', 'parameter'] as const

// ============================================================
// SANITIZER (conservative allowlist — no external deps)
// ============================================================

// Block-level + inline tags we allow in rendered prose. Everything else is
// stripped. We never allow <script>, <style>, <iframe>, <object>, <embed>,
// event-handler attributes, or javascript:/data: URLs.
const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li',
  'blockquote', 'pre', 'code',
  'strong', 'em', 'b', 'i', 'u', 's', 'del', 'mark', 'small', 'sub', 'sup',
  'a', 'span',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'img', 'figure', 'figcaption',
])

// Per-tag attribute allowlist. href/src are sanitized for protocol separately.
// A heading keeps an `id` (an in-page anchor: `#getting-started`) when it is a
// plain name, see HEADING_ID.
const HEADING_ATTRS: ReadonlySet<string> = new Set(['id'])
const ALLOWED_ATTRS: Record<string, ReadonlySet<string>> = {
  h1: HEADING_ATTRS,
  h2: HEADING_ATTRS,
  h3: HEADING_ATTRS,
  h4: HEADING_ATTRS,
  h5: HEADING_ATTRS,
  h6: HEADING_ATTRS,
  a: new Set(['href', 'title', 'rel', 'target']),
  img: new Set(['src', 'alt', 'title', 'width', 'height']),
  td: new Set(['colspan', 'rowspan', 'data-align']),
  th: new Set(['colspan', 'rowspan', 'scope', 'data-align']),
  pre: new Set(['data-lang']),
  span: new Set(['data-tok']),
}

/**
 * The values a data attribute the sanitizer keeps may hold: a cell's
 * alignment, a code token's kind, a code block's language (a plain name).
 */
const DATA_VALUES: Record<string, (v: string) => boolean> = {
  'data-align': (v) => v === 'left' || v === 'center' || v === 'right',
  'data-tok': (v) => (CODE_TOKENS as readonly string[]).includes(v),
  'data-lang': (v) => /^[a-z0-9][a-z0-9+#-]{0,19}$/i.test(v),
}

/**
 * The character a numeric reference names, or U+FFFD for one no character has
 * (zero, a surrogate, past U+10FFFF), as a browser reads it. `String.fromCodePoint`
 * throws a RangeError on those: one stored `&#99999999;` broke every page
 * that drew it.
 */
export function codePointText(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD'
}

/**
 * Decode the character references a browser would decode inside an attribute
 * before it reads the scheme: `jav&#x61;script:` and `javascript&colon;` are
 * `javascript:` to the browser, so they must be to this check too.
 */
function decodeRefs(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) => codePointText(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_m, d: string) => codePointText(Number(d)))
    .replace(/&colon;/gi, ':')
    .replace(/&(tab|newline);/gi, '')
    .replace(/&amp;/gi, '&')
}

/**
 * A heading id the sanitizer keeps: letters, digits, `-` and `_`, starting
 * with a letter or digit, at most 100 characters. Nothing that could be a
 * selector, a URL or markup, and never empty.
 */
const HEADING_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

/**
 * The anchor name of a heading's text. Both styles lower-case it and drop
 * accents (`ş` → `s`, the dotless `ı` → `i`; "Kurulum ve İlk Adım" is
 * `kurulum-ve-ilk-adim`). compact: every other run of characters is one `-`
 * ("Track A — run it" → `track-a-run-it`). github: as github-slugger writes it,
 * so a link made for GitHub or a docs tool still lands — characters that are not a
 * letter, digit, space, `-` or `_` dropped, each space one `-`, runs kept
 * ("Track A — run it" → `track-a--run-it`, "Apache License 2.0" →
 * `apache-license-20`); unlike GitHub, a non-ASCII letter is spelled in ASCII (an
 * anchor is a plain name here, HEADING_ID). Text with no letter or digit is `section`.
 */
export function headingSlug(text: string, style: AnchorStyle = 'compact'): string {
  const ascii = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
  const slug =
    style === 'github'
      ? ascii
          .replace(/[^a-z0-9 _-]/g, '')
          .trim()
          .replace(/ /g, '-')
          .replace(/^[-_]+/, '')
          .slice(0, 100)
      : ascii
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 80)
          .replace(/-+$/, '')
  return slug || 'section'
}

/** Escape a value for a double-quoted HTML attribute. */
export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * The URL a link or image may carry: http(s), mailto, tel, an anchor, a query
 * or a relative path. Every other scheme (javascript:, data:, vbscript:,
 * file:…) is refused — including one hidden behind character references or
 * control characters, which browsers strip before reading the scheme.
 */
export function safeUrl(value: string): string | null {
  // eslint-disable-next-line no-control-regex
  const v = decodeRefs(value).replace(/[\u0000-\u001F\u007F]/g, '').trim()
  // A named reference this decoder does not know could still hide a scheme
  // character — refuse rather than guess.
  if (/&[a-z][a-z0-9]*;/i.test(v)) return null
  if (/^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/|\?)/i.test(v)) return v
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) return v // schemeless (relative path)
  return null
}

/** Elements whose content is raw text: everything up to their end tag goes with them. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext'])

/** Elements with no content and no end tag. */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

/** One attribute of a start tag: a name, then optionally `=` and a quoted or bare value. */
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

/** A start tag, an end tag, a comment or a declaration at the head of the input. */
const TAG = /^<(?:!--[\s\S]*?(?:-->|$)|![^>]*>?|\?[^>]*>?|\/\s*([a-zA-Z][a-zA-Z0-9-]*)[^>]*>?|([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>)/

/**
 * An attribute value as the browser reads it: the references HTML itself
 * writes for markup characters (`&quot;` from an escaped value) decoded, then
 * the scheme-hiding ones `decodeRefs` knows. `&amp;` last, so `&amp;quot;`
 * stays the text `&quot;`.
 */
function decodeAttr(value: string): string {
  return decodeRefs(value.replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>'))
}

/** The attributes of a start tag's attribute text, in order. */
function parseAttrs(text: string): [string, string][] {
  const out: [string, string][] = []
  ATTR.lastIndex = 0
  for (let m = ATTR.exec(text); m; m = ATTR.exec(text)) {
    out.push([(m[1] ?? '').toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ''])
  }
  return out
}

/**
 * THE ONE SANITIZER — the same string walk on the server and in the browser.
 *
 * It used to parse with `DOMParser` where a DOM existed and fall back to a
 * regex strip on the server: two readings of one input, so a page painted at
 * build time did not match what the browser drew on hydration. This walk is
 * pure and is what both run, with the allowlist the DOM path had:
 *
 * - a tag outside ALLOWED_TAGS goes with everything inside it (a raw-text
 *   element — script, style, textarea… — up to its end tag); comments and
 *   declarations go;
 * - an allowed tag keeps only the attributes ALLOWED_ATTRS names for it
 *   (never an `on*` handler), each re-quoted and escaped; href/src keep only
 *   a URL `safeUrl` accepts; a link opening a new tab gets `rel="noopener noreferrer"`;
 * - end tags close what is open (stray ones are dropped), and whatever is still
 *   open at the end is closed;
 * - text passes through, with a `<` that opens no tag escaped;
 * - a link's href, once safe, is written by `appHref` when one is given: the
 *   block's `context.appHref`, so `[Webhooks](/webhooks)` is the router's
 *   `#/webhooks` and works opened in a new tab. Absolute URLs, fragments and
 *   media links come back from it as given.
 */
export function sanitizeHtml(html: string, appHref?: (path: string) => string): string {
  const out: string[] = []
  const open: string[] = []
  let rest = html
  while (rest.length > 0) {
    const lt = rest.indexOf('<')
    if (lt < 0) {
      out.push(rest)
      break
    }
    if (lt > 0) out.push(rest.slice(0, lt))
    rest = rest.slice(lt)
    const m = TAG.exec(rest)
    if (!m) {
      out.push('&lt;')
      rest = rest.slice(1)
      continue
    }
    rest = rest.slice(m[0].length)
    const endName = m[1]?.toLowerCase()
    const startName = m[2]?.toLowerCase()
    if (endName) {
      const at = open.lastIndexOf(endName)
      if (at >= 0) {
        while (open.length > at) out.push(`</${open.pop()}>`)
      }
      continue
    }
    if (!startName) continue // a comment or a declaration
    const attrText = m[3] ?? ''
    const selfClosing = /\/\s*$/.test(attrText)
    if (!ALLOWED_TAGS.has(startName)) {
      if (VOID.has(startName) || selfClosing) continue
      // Drop the element and its content: up to its end tag, counting nested
      // elements of the same name (raw-text content holds no elements).
      const lower = rest.toLowerCase()
      const close = new RegExp(String.raw`<\/\s*${startName}\b[^>]*>?`, 'g')
      if (RAW_TEXT.has(startName)) {
        const c = close.exec(lower)
        rest = c ? rest.slice(c.index + c[0].length) : ''
        continue
      }
      const any = new RegExp(String.raw`<(\/?)\s*${startName}\b((?:[^>"']|"[^"]*"|'[^']*')*)>?`, 'g')
      let depth = 1
      let end = rest.length
      for (let t = any.exec(lower); t; t = any.exec(lower)) {
        if (t[1]) depth--
        else if (!/\/\s*>?$/.test(t[0])) depth++
        if (depth === 0) {
          end = t.index + t[0].length
          break
        }
      }
      rest = rest.slice(end)
      continue
    }
    const allowed = ALLOWED_ATTRS[startName] ?? new Set<string>()
    const kept: string[] = []
    let blank = false
    for (const [name, value] of parseAttrs(attrText.replace(/\/\s*$/, ''))) {
      if (name.startsWith('on') || !allowed.has(name) || kept.some((k) => k.startsWith(`${name}=`))) continue
      let v: string | null = decodeAttr(value)
      if (name === 'href' || name === 'src') v = safeUrl(v)
      if (name === 'id' && v !== null && !HEADING_ID.test(v)) v = null
      if (v !== null && DATA_VALUES[name] && !DATA_VALUES[name](v)) v = null
      if (v == null) continue
      if (name === 'href' && startName === 'a' && appHref) v = appHref(v)
      if (name === 'target' && v === '_blank') blank = true
      if (name === 'rel' && startName === 'a') continue
      kept.push(`${name}="${escapeAttr(v)}"`)
    }
    if (startName === 'a' && blank) kept.push('rel="noopener noreferrer"')
    else if (startName === 'a') {
      const rel = parseAttrs(attrText).find(([n]) => n === 'rel')
      if (rel) kept.push(`rel="${escapeAttr(decodeAttr(rel[1]))}"`)
    }
    out.push(`<${startName}${kept.length ? ' ' + kept.join(' ') : ''}>`)
    if (!VOID.has(startName) && !selfClosing) open.push(startName)
  }
  while (open.length > 0) out.push(`</${open.pop()}>`)
  return out.join('')
}

/**
 * The server-side strip's old name. There is one sanitizer now
 * ({@link sanitizeHtml}); the name stays for callers that import it.
 */
export const regexStrip = sanitizeHtml

// ============================================================
// HEADINGS — the anchors prose writes, read the same way by table-of-contents
// ============================================================

// HTML is a fragment that starts with a tag, or that closes one (`</b>`) outside
// code, or holds a void one (`<br>`, `<img …>`, which never close) and no Markdown
// structure; anything else is Markdown. Searching the whole string for any tag read
// Markdown that names one — `pwf <command>` in a code span, "a <page> folder" — as
// HTML, and none of it was converted; and one `<br>` inside a Markdown table must
// not turn the whole document into raw HTML.

/** Whether a text is HTML rather than Markdown (prose and table-of-contents read it the same way). */
export function looksLikeHtml(s: string): boolean {
  if (/^\s*<[a-z!]/i.test(s)) return true
  // Fences, including indented ones, and code spans are code, not markup.
  const outsideCode = s.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, '').replace(/`[^`\n]*`/g, '')
  if (/<\/[a-z][a-z0-9-]*\s*>/i.test(outsideCode)) return true
  const markdown = /^[ \t]*(?:#{1,6}\s|\||[-*+]\s|>\s?|\d+[.)]\s|```)/m.test(s)
  return !markdown && /<(?:br|hr|img|wbr)(?:\s[^<>]*)?\/?>/i.test(outsideCode)
}

/**
 * The anchor ids of one body's headings, in order, each unique within it: a
 * second "Options" is `options-2` (compact) or `options-1` (github, as GitHub
 * numbers them). `taken` are ids already in the body, never given again.
 */
export function headingIdWriter(anchors: AnchorStyle, taken: Iterable<string> = []): (plain: string) => string {
  const used = new Set<string>(taken)
  return (plain) => {
    const base = headingSlug(plain, anchors)
    let id = base
    for (let n = anchors === 'github' ? 1 : 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    return id
  }
}

/** A Markdown heading's text as its anchor reads it: images and links by their words, no code or emphasis marks. */
export function markdownHeadingText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
}

/** One heading of a body: its level (1–6), its text and its anchor id. */
export interface ContentHeading {
  readonly level: number
  readonly text: string
  readonly id: string
}

const HTML_HEADING = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1\s*>/gi

/** The text of a piece of HTML: tags dropped, the common references decoded, spaces folded. */
function plainOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => codePointText(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => codePointText(Number(d)))
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Sanitised HTML with every heading given an anchor: one that has an id keeps
 * it, one without gets one from its text (unique within the body), so a
 * table of contents can link to the headings of HTML kept elsewhere (an
 * article, a policy). Also returns the headings, in order.
 */
export function anchorHtmlHeadings(html: string, anchors: AnchorStyle = 'compact'): { html: string; headings: ContentHeading[] } {
  const taken: string[] = []
  for (const m of html.matchAll(HTML_HEADING)) {
    const id = /\bid="([^"]*)"/.exec(m[2] ?? '')?.[1]
    if (id) taken.push(id)
  }
  const next = headingIdWriter(anchors, taken)
  const headings: ContentHeading[] = []
  const out = html.replace(HTML_HEADING, (whole, level: string, attrs: string, inner: string) => {
    const text = plainOf(inner)
    const own = /\bid="([^"]*)"/.exec(attrs)?.[1]
    const id = own || next(text)
    headings.push({ level: Number(level), text, id })
    return own ? whole : `<h${level} id="${id}"${attrs}>${inner}</h${level}>`
  })
  return { html: out, headings }
}

/** The headings of a Markdown body, with the ids prose writes for them (fenced code skipped). */
export function markdownHeadings(md: string, anchors: AnchorStyle = 'compact'): ContentHeading[] {
  const next = headingIdWriter(anchors)
  const out: ContentHeading[] = []
  let fenced = false
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const t = line.trim()
    if (/^```/.test(t)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const h = /^(#{1,6})\s+(.*)$/.exec(t)
    if (!h) continue
    const plain = markdownHeadingText(h[2] ?? '')
    out.push({ level: (h[1] ?? '#').length, text: plain.trim(), id: next(plain) })
  }
  return out
}

/** The headings of a body as prose draws it, HTML or Markdown, with their anchor ids. */
export function contentHeadings(content: string, anchors: AnchorStyle = 'compact'): ContentHeading[] {
  return looksLikeHtml(content) ? anchorHtmlHeadings(sanitizeHtml(content), anchors).headings : markdownHeadings(content, anchors)
}
