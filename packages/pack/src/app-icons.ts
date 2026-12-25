/**
 * The app's own icons: `app/icons/<name>.svg`, drawn like the bundled icon
 * set (a 24×24 viewBox, strokes in `currentColor`, round caps and joins) and
 * carried to the blocks as that set is: per icon, the markup of its drawing
 * elements (`["<path d=\"…\"/>", …]`), which a block puts inside its own
 * `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" …>`.
 *
 * The file is SANITISED, never trusted: it is parsed into elements, and only
 * the drawing elements (`path`, `circle`, `rect`, `line`, `polyline`,
 * `polygon`, `ellipse`, `g`) with their geometry and paint attributes are
 * kept, each value read by a strict pattern. Everything else is dropped:
 * `script`, `style`, `foreignObject`, `image`, `use`, `a`, gradients and
 * filters (with everything inside them), every `on…` attribute, `href` /
 * `xlink:href`, `style`, `class`, and any value that names something outside
 * the file (`url(…)`). What is written back is built from the kept parts
 * alone, so nothing the file spells can reach the page.
 *
 * Besides what was removed, the result says where the drawing leaves the
 * set's style: a viewBox that is not `0 0 24 24`, a drawing painted with
 * fills where the set is drawn with strokes, a hard colour where the set
 * takes `currentColor` (it would not follow dark mode).
 *
 * @module @pwfabric/pack/app-icons
 */

/** Where an app keeps its own icons: `app/icons/<name>.svg`. */
export const APP_ICONS_DIR = 'app/icons/'

/** An icon name as the icon sets spell them: lower-case words joined by hyphens (`qr-code`). */
export const ICON_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** The largest icon file read; an icon is a few hundred bytes. */
export const APP_ICON_MAX_BYTES = 32 * 1024

/** The drawing elements an icon may hold. */
export const APP_ICON_ELEMENTS: ReadonlySet<string> = new Set(['g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse'])

/** Elements dropped without a word: they hold text for people, not drawing or script. */
const QUIET_ELEMENTS = new Set(['title', 'desc', 'metadata'])

/** Attributes dropped without a word: harmless, and not part of the drawing. */
const QUIET_ATTRIBUTE = /^(?:id|class|version|xmlns|xmlns:xlink|xml:space|xml:lang|role|focusable|data-[a-z0-9-]*|aria-[a-z-]+)$/i

// One way to split a run of digits: `\d+\.?\d*` would try them all.
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?:px)?$/i
const LENGTH = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?:px|%)?$/i
const PATH_DATA = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\-\s]*$/
const POINTS = /^[0-9eE.,+\-\s]*$/
const PAINT = /^(?:none|currentcolor|#[0-9a-f]{3,8}|[a-z]+)$/i
const DASHES = /^(?:none|[0-9eE.,+\-\s%px]+)$/i
const TRANSFORM = /^\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\s*\([-+0-9eE.,\s]*\)\s*(?:,\s*)?)+$/

/** The attributes each element keeps, with the pattern its value must match. */
const PAINT_ATTRIBUTES: Readonly<Record<string, RegExp>> = {
  fill: PAINT,
  stroke: PAINT,
  'stroke-width': LENGTH,
  'stroke-linecap': /^(?:butt|round|square)$/,
  'stroke-linejoin': /^(?:miter|round|bevel|arcs|miter-clip)$/,
  'stroke-miterlimit': NUMBER,
  'stroke-dasharray': DASHES,
  'stroke-dashoffset': LENGTH,
  'fill-rule': /^(?:nonzero|evenodd)$/,
  'clip-rule': /^(?:nonzero|evenodd)$/,
  opacity: NUMBER,
  'fill-opacity': NUMBER,
  'stroke-opacity': NUMBER,
  transform: TRANSFORM,
}
const GEOMETRY: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  g: {},
  path: { d: PATH_DATA },
  circle: { cx: LENGTH, cy: LENGTH, r: LENGTH },
  ellipse: { cx: LENGTH, cy: LENGTH, rx: LENGTH, ry: LENGTH },
  rect: { x: LENGTH, y: LENGTH, width: LENGTH, height: LENGTH, rx: LENGTH, ry: LENGTH },
  line: { x1: LENGTH, y1: LENGTH, x2: LENGTH, y2: LENGTH },
  polyline: { points: POINTS },
  polygon: { points: POINTS },
}

interface Element {
  readonly name: string
  readonly attrs: readonly (readonly [string, string])[]
  readonly children: Element[]
  /** Written as `<x/>`: nothing inside it. */
  readonly empty: boolean
}

/** The five references XML names itself. */
const NAMED = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]])

class Unreadable extends Error {}

/** The text with the five XML references and numeric ones decoded; any other reference is unreadable. */
function decode(text: string): string {
  return text.replace(/&([^;&\s]*);?/g, (whole, ref: string) => {
    if (!whole.endsWith(';')) throw new Unreadable('a "&" that is not a reference')
    const named = NAMED.get(ref)
    if (named !== undefined) return named
    const num = /^#x([0-9a-f]{1,6})$/i.exec(ref) ?? /^#([0-9]{1,7})$/.exec(ref)
    if (num) {
      const code = parseInt(num[1] as string, ref[1] === 'x' || ref[1] === 'X' ? 16 : 10)
      if (code === 0 || code > 0x10ffff) throw new Unreadable(`the reference &${ref}; names no character`)
      return String.fromCodePoint(code)
    }
    throw new Unreadable(`the entity reference &${ref};`)
  })
}

/** The index of the `>` that ends the tag starting at `from`, skipping quoted values. */
function tagEnd(text: string, from: number): number {
  let quote: string | null = null
  for (let j = from + 1; j < text.length; j++) {
    const c = text[j]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") quote = c
    else if (c === '<') throw new Unreadable('a "<" inside a tag')
    else if (c === '>') return j
  }
  throw new Unreadable('an unclosed tag')
}

/**
 * The file's element tree. Comments, CDATA, text, processing instructions and
 * a DOCTYPE are not elements: they are skipped (a DOCTYPE and a processing
 * instruction are noted in `removed`). Markup that does not parse is
 * unreadable: nothing of it is kept.
 */
function parse(text: string, removed: string[]): Element {
  let i = 0
  const n = text.length
  const leading = /^\s*<\?xml\s[^?<>]*\?>/.exec(text)
  if (leading) i = leading[0].length
  const root: Element = { name: '#document', attrs: [], children: [], empty: false }
  const stack: Element[] = [root]
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break
    i = lt
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4)
      if (end < 0) throw new Unreadable('an unclosed comment')
      i = end + 3
      continue
    }
    if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9)
      if (end < 0) throw new Unreadable('an unclosed CDATA section')
      i = end + 3
      continue
    }
    if (text.startsWith('<!', i)) {
      // A DOCTYPE, with its internal subset of ENTITY declarations.
      const gt = text.indexOf('>', i)
      let end = gt
      const bracket = text.slice(i, gt < 0 ? i : gt).indexOf('[')
      if (bracket >= 0) {
        const close = text.indexOf(']>', i + bracket)
        if (close < 0) throw new Unreadable('an unclosed DOCTYPE')
        end = close + 1
      }
      if (end < 0) throw new Unreadable('an unclosed DOCTYPE')
      removed.push('a DOCTYPE')
      i = end + 1
      continue
    }
    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2)
      if (end < 0) throw new Unreadable('an unclosed processing instruction')
      removed.push('a processing instruction')
      i = end + 2
      continue
    }
    const closing = text.startsWith('</', i)
    const gt = tagEnd(text, i)
    const body = text.slice(i + (closing ? 2 : 1), gt)
    i = gt + 1
    if (closing) {
      const name = body.trim()
      const open = stack.pop()
      if (!open || open === root || open.name !== name) throw new Unreadable(`</${name}> closes ${open && open !== root ? `<${open.name}>` : 'nothing'}`)
      continue
    }
    const selfClosing = body.endsWith('/')
    const inner = selfClosing ? body.slice(0, -1) : body
    const name = /^([^\s/>]+)/.exec(inner)?.[1] ?? ''
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(name)) throw new Unreadable(`a tag that does not parse ("<${inner.slice(0, 20)}")`)
    const attrs: [string, string][] = []
    const seen = new Set<string>()
    let rest = inner.slice(name.length)
    for (;;) {
      const space = /^\s*/.exec(rest)?.[0] ?? ''
      rest = rest.slice(space.length)
      if (!rest) break
      if (!space) throw new Unreadable(`<${name}> has attributes that do not parse`)
      const a = /^([^\s=/>]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/.exec(rest)
      if (!a) throw new Unreadable(`<${name}> has attributes that do not parse`)
      const attr = a[1] as string
      if (seen.has(attr)) throw new Unreadable(`<${name}> has the attribute ${attr} twice`)
      seen.add(attr)
      attrs.push([attr, decode(a[2] ?? a[3] ?? '')])
      rest = rest.slice(a[0].length)
    }
    const element: Element = { name, attrs, children: [], empty: selfClosing }
    ;(stack[stack.length - 1] as Element).children.push(element)
    if (!selfClosing) stack.push(element)
  }
  if (stack.length > 1) throw new Unreadable(`<${(stack[stack.length - 1] as Element).name}> is not closed`)
  const svgs = root.children.filter((c) => c.name === 'svg')
  if (svgs.length !== 1 || root.children.length !== 1) throw new Unreadable(svgs.length === 0 ? 'no <svg> element' : 'more than one root element')
  return svgs[0] as Element
}

/** Why an attribute is dropped, when that is worth saying (undefined: dropped quietly, or kept). */
function unsafeAttribute(element: string, name: string, value: string): string | undefined {
  const lower = name.toLowerCase()
  if (lower.startsWith('on')) return `the event attribute ${name} on <${element}>`
  if (lower === 'href' || lower.endsWith(':href')) return `the link ${name} on <${element}>`
  if (lower === 'style') return `the style attribute on <${element}>`
  if (/url\s*\(/i.test(value)) return `the reference ${name}="${value.trim()}" on <${element}>`
  return undefined
}

/** The pattern a table itself holds for `name`: never an inherited member (`constructor`). */
const own = (table: Readonly<Record<string, RegExp>> | undefined, name: string): RegExp | undefined => (table && Object.hasOwn(table, name) ? table[name] : undefined)

/** One kept attribute, or why it is not kept. */
function keep(element: string, name: string, value: string): { kept: boolean; note?: string } {
  const pattern = own(GEOMETRY[element], name) ?? own(PAINT_ATTRIBUTES, name)
  const unsafe = unsafeAttribute(element, name, value)
  if (unsafe) return { kept: false, note: unsafe }
  if (pattern) return pattern.test(value.trim()) ? { kept: true } : { kept: false, note: `${name}="${value.trim().slice(0, 40)}" on <${element}>, which is not a value it takes` }
  if (QUIET_ATTRIBUTE.test(name)) return { kept: false }
  return { kept: false, note: `the attribute ${name} on <${element}>` }
}

const escapeAttr = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Paint as a drawing element ends up with it: its own, else its group's, else the root's, else the block's default. */
interface Paint {
  readonly fill: string
  readonly stroke: string
}

interface Walked {
  readonly markup: string[]
  /** Each leaf's paint, for the style judgement. */
  readonly leaves: Paint[]
  /** Hard colours used (not none / currentColor). */
  readonly colours: Set<string>
}

function walk(children: readonly Element[], inherited: Paint, removed: string[], out: Walked): string[] {
  const markup: string[] = []
  for (const child of children) {
    const name = child.name
    if (!APP_ICON_ELEMENTS.has(name)) {
      if (!QUIET_ELEMENTS.has(name.toLowerCase())) removed.push(`<${name}>${child.empty ? '' : ' and everything inside it'}`)
      continue
    }
    const attrs: string[] = []
    let fill = inherited.fill
    let stroke = inherited.stroke
    let shaped = false
    for (const [k, v] of child.attrs) {
      const verdict = keep(name, k, v)
      if (!verdict.kept) {
        if (verdict.note) removed.push(verdict.note)
        continue
      }
      const value = v.trim().replace(/\s+/g, ' ')
      if (GEOMETRY[name]?.[k] && value !== '') shaped = true
      if (k === 'fill') fill = value.toLowerCase()
      if (k === 'stroke') stroke = value.toLowerCase()
      if ((k === 'fill' || k === 'stroke') && !/^(?:none|currentcolor)$/i.test(value)) out.colours.add(value)
      attrs.push(` ${k}="${escapeAttr(value)}"`)
    }
    if (name === 'g') {
      const inner = walk(child.children, { fill, stroke }, removed, out)
      if (inner.length > 0) markup.push(`<g${attrs.join('')}>${inner.join('')}</g>`)
      continue
    }
    if (child.children.length > 0) {
      for (const c of child.children) if (!QUIET_ELEMENTS.has(c.name.toLowerCase())) removed.push(`<${c.name}> inside <${name}>`)
    }
    // A shape whose geometry was all dropped draws nothing: not kept.
    if (!shaped) continue
    out.leaves.push({ fill, stroke })
    markup.push(`<${name}${attrs.join('')}/>`)
  }
  return markup
}

/** What sanitising one icon file gives. */
export interface SanitizedIcon {
  /** The drawing, element by element, as the bundled set carries it; empty when nothing drawable is left. */
  readonly paths: readonly string[]
  /** What was taken out, one phrase each (`<script> and everything inside it`, `the event attribute onload on <svg>`). */
  readonly removed: readonly string[]
  /** Where the drawing leaves the set's style: the viewBox, fills where the set strokes, hard colours. */
  readonly style: readonly string[]
  /** Set when the file could not be read at all (nothing of it is kept). */
  readonly unreadable?: string
}

/** The root attributes that carry paint over to the drawing; the stroke width is the block's (its `strokeWidth`). */
const ROOT_PAINT = new Set(['fill', 'stroke', 'fill-rule', 'clip-rule'])
/** Root attributes read or dropped without a word. */
const ROOT_QUIET = new Set(['viewbox', 'width', 'height', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'preserveaspectratio'])

/**
 * Sanitises the text of one icon file: the kept drawing, what was removed, and
 * where it leaves the set's style. See the module header. A drawing over
 * {@link APP_ICON_MAX_BYTES} characters is not read, whoever it comes from.
 */
export function sanitizeIconSvg(text: string): SanitizedIcon {
  if (text.length > APP_ICON_MAX_BYTES) return { paths: [], removed: [], style: [], unreadable: `it is ${text.length} characters, over the ${APP_ICON_MAX_BYTES} an icon may be` }
  const removed: string[] = []
  let svg: Element
  try {
    svg = parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, removed)
  } catch (e) {
    if (e instanceof Unreadable) return { paths: [], removed: [], style: [], unreadable: e.message }
    throw e
  }
  const style: string[] = []
  const viewBox = svg.attrs.find(([k]) => k === 'viewBox' || k.toLowerCase() === 'viewbox')?.[1]
  if (viewBox === undefined) style.push('it has no viewBox (the set is drawn in 0 0 24 24)')
  else if (viewBox.trim().split(/[\s,]+/).map(Number).join(' ') !== '0 0 24 24') style.push(`its viewBox is "${viewBox.trim()}", not "0 0 24 24"`)

  // The root's own paint carries over, through a group, so a drawing painted
  // on its <svg> is drawn as it was (the block's svg says fill none, stroke currentColor).
  const rootPaint: string[] = []
  let fill = 'none'
  let stroke = 'currentcolor'
  const colours = new Set<string>()
  for (const [k, v] of svg.attrs) {
    const lower = k.toLowerCase()
    if (ROOT_PAINT.has(lower)) {
      const verdict = keep('svg', lower, v)
      if (!verdict.kept) {
        if (verdict.note) removed.push(verdict.note)
        continue
      }
      const value = v.trim()
      if (lower === 'fill') fill = value.toLowerCase()
      if (lower === 'stroke') stroke = value.toLowerCase()
      if ((lower === 'fill' || lower === 'stroke') && !/^(?:none|currentcolor)$/i.test(value)) colours.add(value)
      if ((lower === 'fill' && value.toLowerCase() === 'none') || (lower === 'stroke' && value.toLowerCase() === 'currentcolor')) continue
      rootPaint.push(` ${lower}="${escapeAttr(value)}"`)
      continue
    }
    if (ROOT_QUIET.has(lower)) continue
    const unsafe = unsafeAttribute('svg', k, v)
    if (unsafe) removed.push(unsafe)
    else if (!QUIET_ATTRIBUTE.test(k)) removed.push(`the attribute ${k} on <svg>`)
  }
  const walked: Walked = { markup: [], leaves: [], colours }
  const drawn = walk(svg.children, { fill, stroke }, removed, walked)
  const paths = drawn.length > 0 && rootPaint.length > 0 ? [`<g${rootPaint.join('')}>${drawn.join('')}</g>`] : drawn

  const leaves = walked.leaves
  const stroked = leaves.filter((l) => l.stroke !== 'none').length
  const filled = leaves.filter((l) => l.fill !== 'none').length
  if (leaves.length > 0 && (stroked === 0 || filled * 2 > leaves.length)) style.push('it is painted with fills where the set is drawn with strokes')
  if (colours.size > 0) style.push(`it paints with ${[...colours].map((c) => `"${c}"`).join(', ')} where the set takes currentColor (it would not follow the theme or dark mode)`)
  return { paths, removed: [...new Set(removed)], style }
}

/** One file under `app/icons/`, as read. */
export interface AppIconFile {
  /** The icon's name: the file name without `.svg`. */
  readonly name: string
  readonly path: string
  readonly paths: readonly string[]
  readonly removed: readonly string[]
  readonly style: readonly string[]
  /** Why the file gives no icon at all (a bad name, too large, unreadable, nothing drawable). */
  readonly skipped?: string
}

/** The app's icons, from its files: name → the drawing's elements, and every file as read. */
export interface AppIcons {
  readonly icons: Readonly<Record<string, readonly string[]>>
  readonly files: readonly AppIconFile[]
}

/**
 * The app's own icons from its folder's files (path → bytes): every
 * `app/icons/<name>.svg`, sanitised. Names in order; a file whose name is not
 * an icon name, that is too large, does not parse or draws nothing gives no
 * icon (it is listed with `skipped`). Files in sub-folders are not icons.
 */
export function appIconsOf(files: ReadonlyMap<string, Uint8Array>): AppIcons {
  const icons: Record<string, readonly string[]> = {}
  const read: AppIconFile[] = []
  const paths = [...files.keys()].filter((p) => p.startsWith(APP_ICONS_DIR) && !p.slice(APP_ICONS_DIR.length).includes('/') && p.toLowerCase().endsWith('.svg')).sort()
  for (const path of paths) {
    const name = path.slice(APP_ICONS_DIR.length, -'.svg'.length)
    const bytes = files.get(path) as Uint8Array
    const none = { name, path, paths: [], removed: [], style: [] }
    if (!ICON_NAME.test(name)) {
      read.push({ ...none, skipped: `"${name}" is not an icon name (lower-case words joined by hyphens, like qr-code)` })
      continue
    }
    if (bytes.byteLength > APP_ICON_MAX_BYTES) {
      read.push({ ...none, skipped: `it is ${bytes.byteLength} bytes, over the ${APP_ICON_MAX_BYTES} an icon may be` })
      continue
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      read.push({ ...none, skipped: 'it is not UTF-8 text' })
      continue
    }
    const icon = sanitizeIconSvg(text)
    if (icon.unreadable) {
      read.push({ ...none, skipped: `it does not parse: ${icon.unreadable}` })
      continue
    }
    if (icon.paths.length === 0) {
      read.push({ name, path, paths: [], removed: icon.removed, style: icon.style, skipped: 'nothing drawable is left in it' })
      continue
    }
    icons[name] = icon.paths
    read.push({ name, path, paths: icon.paths, removed: icon.removed, style: icon.style })
  }
  return { icons, files: read }
}
