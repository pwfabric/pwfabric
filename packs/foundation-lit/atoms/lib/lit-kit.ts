/**
 * THE LIT KIT: one view, two outputs.
 *
 * A foundation-lit block writes its view ONCE, as a function of a `Kit`:
 *
 *   const view = (k: Kit, p: Props, ctx: BlockMountContext) =>
 *     k.html`<p data-pwl="" id=${id} style=${css(style)}>${text}</p>`
 *
 * - `LIT` is Lit's own `html` / `nothing`: `mount` draws the view with
 *   `render()`, and Lit patches only what changed on `update`.
 * - `STR` is a string renderer with the same template syntax: `html()` (the
 *   block's first frame, drawn with no DOM) writes the same view as markup,
 *   every value escaped. Event (`@x`) and property (`.x`) bindings are left
 *   out of the markup; `?x` writes the attribute when the value is truthy.
 *
 * Rules a view keeps so both outputs agree:
 * - an attribute binding is the WHOLE value (`id=${x}` or `id="${x}"`, never
 *   `class="a ${b}"`); to leave an attribute out, bind `k.nothing` (as Lit:
 *   `undefined`/`null` write an empty attribute);
 * - a child binding is text, a template, `k.nothing`, or a list of those;
 * - CSS goes through `k.style(text)` (a `<style>` element), an icon's SVG
 *   drawing through `k.icon(...)`: they are trusted pack/app markup, never
 *   the app's words.
 *
 * Only `lit-html` and its allowed directives are imported (host-imports.ts):
 * no `lit`, no custom elements, no `unsafe-html`.
 */
import { html as litHtml, nothing as litNothing, render as litRender } from 'lit-html'
import { ref as litRef } from 'lit-html/directives/ref.js'
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import type { Style } from './_shared-utils.js'

export type { Style }
export type Props = Readonly<Record<string, unknown>>

/** The attributes of an icon's `<svg>`; the drawing goes inside. */
export interface IconAttrs {
  readonly size: number | string
  readonly viewBox?: string
  readonly fill?: string
  readonly stroke?: string
  readonly strokeWidth?: number | string
  readonly linecap?: string
  readonly linejoin?: string
  readonly style?: string
  /** Writes `focusable="false"` (an old Edge/IE rule foundation's link and badge icons keep). */
  readonly focusable?: false
}

export interface Kit {
  /** True when drawing with Lit (mount), false when writing markup (html()). */
  readonly live: boolean
  html(strings: TemplateStringsArray, ...values: unknown[]): unknown
  /** Leaves an attribute out, or draws nothing in a child position. */
  readonly nothing: unknown
  /** A `<style>` element holding `text`. */
  style(text: string): unknown
  /** An `<svg aria-hidden="true">` whose content is `inner` (the pack's or the app's icon drawing). */
  icon(inner: string, attrs: IconAttrs): unknown
  /** Calls `cb` with the drawn element (mount only; markup ignores it). Bind it in an element position: `<div ${k.ref(cb)}>`. */
  ref(cb: (el: Element | undefined) => void): unknown
}

// ── CSS from a style object (React's rules) ──────────────────────────

/** Properties React writes without `px` when given a number. */
const UNITLESS = new Set([
  'animationIterationCount', 'aspectRatio', 'borderImageOutset', 'borderImageSlice', 'borderImageWidth', 'boxFlex',
  'boxFlexGroup', 'boxOrdinalGroup', 'columnCount', 'columns', 'flex', 'flexGrow', 'flexPositive', 'flexShrink',
  'flexNegative', 'flexOrder', 'gridArea', 'gridRow', 'gridRowEnd', 'gridRowSpan', 'gridRowStart', 'gridColumn',
  'gridColumnEnd', 'gridColumnSpan', 'gridColumnStart', 'fontWeight', 'lineClamp', 'lineHeight', 'opacity', 'order',
  'orphans', 'scale', 'tabSize', 'widows', 'zIndex', 'zoom', 'fillOpacity', 'floodOpacity', 'stopOpacity',
  'strokeDasharray', 'strokeDashoffset', 'strokeMiterlimit', 'strokeOpacity', 'strokeWidth', 'WebkitLineClamp',
])

function kebab(name: string): string {
  if (name.startsWith('--')) return name
  return name.replace(/^(Webkit|Moz|O)(?=[A-Z])/, (m) => `-${m.toLowerCase()}`).replace(/^ms(?=[A-Z])/, '-ms').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

/**
 * An inline style object written as a `style` attribute value, the way React
 * writes it: camelCase keys in kebab case, a number in px unless the property
 * is unitless, `undefined` / `null` / `''` / `false` left out.
 */
export function css(...styles: readonly (Style | undefined | null | false)[]): string {
  const merged: Record<string, unknown> = {}
  for (const s of styles) if (s) Object.assign(merged, s)
  const out: string[] = []
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === null || v === '' || v === false || typeof v === 'object' || typeof v === 'function') continue
    const value = typeof v === 'number' && v !== 0 && !UNITLESS.has(k) && !k.startsWith('--') ? `${v}px` : String(v)
    out.push(`${kebab(k)}: ${value}`)
  }
  return out.join('; ')
}

// ── Escaping ──────────────────────────────────────────────────────────

/** Text for an element's content. */
export function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
/** Text for a quoted attribute value. */
export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ── The string renderer (first frame) ────────────────────────────────

class Markup {
  constructor(readonly text: string) {}
  toString(): string {
    return this.text
  }
}
const NOTHING: unique symbol = Symbol('nothing')
const DROPPED: unique symbol = Symbol('dropped')
/** `childSlot` in markup: the element it is bound on holds the children's place. */
const SLOT: unique symbol = Symbol('slot')
/**
 * Where a mount container's children go in the first frame: the engine fills
 * the block's first `<pw-children></pw-children>` with their markup (static
 * paint), and the live children replace that copy once the block mounts.
 */
export const CHILDREN_PLACE = '<pw-children></pw-children>'

function child(v: unknown): string {
  if (v === NOTHING || v === DROPPED || v === undefined || v === null) return ''
  if (v instanceof Markup) return v.text
  if (Array.isArray(v)) return v.map(child).join('')
  return escapeText(String(v))
}

// The tail of a static part that opens an attribute binding: ` name=` or ` name="`.
const ATTR_TAIL = /(\s)([.?@]?)([^\s"'>/=]+)=(["']?)$/

/** Where the open tag `text` goes on with ends: its first `>` outside a quoted value, or -1. */
function tagEnd(text: string): number {
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i
  }
  return -1
}

function markup(strings: TemplateStringsArray, ...values: unknown[]): Markup {
  let out = strings[0] ?? ''
  // A child slot was bound on the tag being written: its place goes after the
  // tag's end, whatever other bindings come before it.
  let slot = false
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    let next = strings[i + 1] ?? ''
    const inTag = /<[A-Za-z][^>]*$/.test(out)
    const m = inTag ? ATTR_TAIL.exec(out) : null
    if (m) {
      const [whole, ws, prefix, name, quote] = m as unknown as [string, string, string, string, string]
      out = out.slice(0, out.length - whole.length)
      if (quote && next.startsWith(quote)) next = next.slice(1)
      if (prefix === '?') {
        if (v && v !== NOTHING) out += `${ws}${name}`
      } else if (prefix === '' && v !== NOTHING && v !== DROPPED) {
        out += `${ws}${name}="${escapeAttr(v === undefined || v === null ? '' : String(v))}"`
      }
      // `@event` and `.property` bindings have no markup.
    } else if (inTag) {
      // An element-position binding (a ref): no markup. A child slot puts the
      // children's place right inside the element.
      if (v === SLOT) slot = true
    } else {
      out += child(v)
    }
    const end = slot ? tagEnd(next) : -1
    if (end !== -1) {
      next = next.slice(0, end + 1) + CHILDREN_PLACE + next.slice(end + 1)
      slot = false
    }
    out += next
  }
  return new Markup(out)
}

/** Writes a view as markup (a block's `html()`). */
export const STR: Kit = {
  live: false,
  html: markup,
  nothing: NOTHING,
  style: (text) => new Markup(`<style>${text.replace(/<\/style/gi, '<\\/style')}</style>`),
  icon: (inner, a) =>
    new Markup(
      `<svg width="${escapeAttr(String(a.size))}" height="${escapeAttr(String(a.size))}" viewBox="${escapeAttr(a.viewBox ?? '0 0 24 24')}" fill="${escapeAttr(a.fill ?? 'none')}" stroke="${escapeAttr(a.stroke ?? 'currentColor')}" stroke-width="${escapeAttr(String(a.strokeWidth ?? 2))}"` +
        (a.linecap ? ` stroke-linecap="${escapeAttr(a.linecap)}"` : '') +
        (a.linejoin ? ` stroke-linejoin="${escapeAttr(a.linejoin)}"` : '') +
        (a.style ? ` style="${escapeAttr(a.style)}"` : '') +
        (a.focusable === false ? ' focusable="false"' : '') +
        ` aria-hidden="true">${inner}</svg>`
    ),
  ref: () => DROPPED,
}

/**
 * One ref callback per drawing, so Lit calls it only when the `<svg>` element
 * changes (a new callback on every draw would be called each time). The
 * drawing is the pack's own icon set or the app's icons (sanitised by the
 * build), never the app's words.
 */
const drawings = new Map<string, (el: Element | undefined) => void>()
function drawingOf(inner: string): (el: Element | undefined) => void {
  let cb = drawings.get(inner)
  if (!cb) {
    cb = (el) => {
      if (el && el.innerHTML !== inner) el.innerHTML = inner
    }
    drawings.set(inner, cb)
  }
  return cb
}

/** Draws a view with Lit (a block's `mount`). */
export const LIT: Kit = {
  live: true,
  html: litHtml,
  nothing: litNothing,
  style: (text) => litHtml`<style>${text}</style>`,
  icon: (inner, a) =>
    litHtml`<svg width=${a.size} height=${a.size} viewBox=${a.viewBox ?? '0 0 24 24'} fill=${a.fill ?? 'none'} stroke=${a.stroke ?? 'currentColor'} stroke-width=${a.strokeWidth ?? 2} stroke-linecap=${a.linecap ?? litNothing} stroke-linejoin=${a.linejoin ?? litNothing} style=${a.style ?? litNothing} focusable=${a.focusable === false ? 'false' : litNothing} aria-hidden="true" ${litRef(drawingOf(inner))}></svg>`,
  ref: (cb) => litRef(cb),
}

// ── The host element ──────────────────────────────────────────────────

/**
 * CSS every foundation-lit block relies on, about the element the engine
 * hands it (`<div data-pw-mount>`, between the block wrapper and the block):
 * - the host draws no box of its own (`display: contents`), so the block's
 *   root is laid out as the wrapper's child, as a React block's root is;
 * - a block that draws nothing hides its wrapper, as an empty wrapper is
 *   hidden for a React block that returns null;
 * - a wrapper that fills (`data-pw-fill`) lets the block's root fill it;
 * - `<pw-children>` (the first frame's children) draws no box.
 * Engine gap: the engine's own rules (`[data-pw-fill] > :not(style)`,
 * `[data-block-wrapper]:empty`) reach the host, not the block.
 */
export const HOST_CSS =
  '[data-pw-mount]:has(>[data-pwl]){display:contents}' +
  '[data-block-wrapper]:has(>[data-pw-mount]:empty){display:none}' +
  ':where([data-pw-surface] [data-pw-fill]>[data-pw-mount]>:not(style)){flex:1 1 auto}' +
  // The first frame's place for a container's children draws no box: they lay
  // out as the container's own children, as they do once it mounts.
  'pw-children,[data-pw-for]{display:contents}'

/** Puts a stylesheet in the document once (by key). Inline `<style>` is allowed by the app's policy (style-src 'unsafe-inline'). */
export function ensureCss(key: string, text: string): void {
  if (typeof document === 'undefined' || !text) return
  const head = document.head ?? document.documentElement
  if (head.querySelector(`style[data-pwl-css="${key}"]`)) return
  const s = document.createElement('style')
  s.setAttribute('data-pwl-css', key)
  s.textContent = text
  head.appendChild(s)
}

/** The first frame: the block's CSS (and the host's) inline, then its markup. */
export function firstFrame(blockCss: string, view: unknown): string {
  return `<style>${(HOST_CSS + blockCss).replace(/<\/style/gi, '<\\/style')}</style>${child(view)}`
}

/** The element the engine hands a block, made the block's: no box of its own, the first frame cleared, the CSS in the document. */
export function takeHost(el: HTMLElement, key: string, blockCss: string): void {
  el.style.display = 'contents'
  el.replaceChildren()
  ensureCss('host', HOST_CSS)
  ensureCss(key, blockCss)
}

/**
 * What one placed block keeps between draws (the open tab, the slot it gave
 * its children…). `redraw()` draws the view again with the latest props.
 */
export interface State {
  redraw(): void
  [key: string]: unknown
}

/** A state for a view drawn once, as markup (`html()`): nothing to redraw. */
export function frameState(): State {
  return { redraw: () => {} }
}

/**
 * Bound in an element position (`<div ${childSlot(k, ctx, st)}>`), names that
 * element as where the engine draws the block's child blocks
 * (`ctx.placeChildren`), again whenever Lit draws a new element there. The
 * template must not bind that element's content: the children are the engine's.
 * In markup (the first frame) the element holds `<pw-children></pw-children>`,
 * where the engine's static paint puts the children's markup.
 */
export function childSlot(k: Kit, ctx: BlockMountContext, st: State, key = 'slot'): unknown {
  if (!k.live) return SLOT
  const cb = (st[`${key}:cb`] ??= (el: Element | undefined) => {
    if (!el || st[key] === el) return
    st[key] = el
    ctx.placeChildren(el as HTMLElement)
  }) as (el: Element | undefined) => void
  return k.ref(cb)
}

/**
 * The usual `mount`: takes the host, draws the view with Lit, draws again on
 * every `update` (Lit patches what changed) and clears the element on
 * `unmount`. `view` reads the latest props and context.
 */
export function mountView(
  el: HTMLElement,
  props: Props,
  ctx: BlockMountContext,
  key: string,
  blockCss: string,
  view: (k: Kit, props: Props, ctx: BlockMountContext, state: State) => unknown
): MountedBlock {
  takeHost(el, key, blockCss)
  let p = props
  let c = ctx
  const state: State = { redraw: () => draw() }
  const draw = (): void => {
    litRender(view(LIT, p, c, state), el)
  }
  draw()
  return {
    update(next, nextCtx) {
      p = next
      c = nextCtx
      draw()
    },
    unmount() {
      litRender(litNothing, el)
    },
  }
}

export { litRender as render, litNothing as nothing }

/** A truthy flag as a bound prop may carry it: true or "true". */
export function flagOf(v: unknown): boolean {
  return v === true || v === 'true'
}

/** A CSS identifier-safe form of a block id (for per-instance selectors). */
export function cssId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)
}
