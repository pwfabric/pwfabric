/**
 * text.heading, drawn with Lit (foundation's heading: same props, look,
 * outline, link and focus-on-change). See foundation's component.tsx for the
 * reasons behind each rule; the comments here say only what differs.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { gradientCSS, langOf, safeHref, safeRenderValue, type GradientConfig, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'
import { afterDraw, SR_ONLY } from '../../../lib/_text.js'

const HEADING_LINK_CSS =
  '[data-pw-heading-link] { color: inherit; text-decoration: none; } [data-pw-heading-link]:hover, [data-pw-heading-link]:focus-visible { text-decoration: underline; text-underline-offset: 0.15em; }'

const BLOCK_CSS = HEADING_LINK_CSS

const FLUID: Record<string, string> = {
  h1: 'min(var(--pw-font-size-h1, var(--pw-font-size-4xl, 36px)), var(--pw-font-size-h1-fluid, calc(1.25rem + 6vw)))',
  h2: 'min(var(--pw-font-size-h2, var(--pw-font-size-3xl, 30px)), var(--pw-font-size-h2-fluid, calc(1.125rem + 4.5vw)))',
  h3: 'min(var(--pw-font-size-h3, var(--pw-font-size-2xl, 24px)), var(--pw-font-size-h3-fluid, calc(1rem + 3.5vw)))',
  h4: 'var(--pw-font-size-h4, var(--pw-font-size-xl, 20px))',
  h5: 'var(--pw-font-size-h5, var(--pw-font-size-lg, 18px))',
  h6: 'var(--pw-font-size-sm)',
}

/** **bold** · *italic* · ~~strike~~ · ==mark== as real elements (no HTML accepted). */
function richText(k: Kit, text: string): unknown[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|==[^=]+==)/g)
  return parts.map((part) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return k.html`<strong>${part.slice(2, -2)}</strong>`
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return k.html`<em>${part.slice(1, -1)}</em>`
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4)
      return k.html`<span style="text-decoration: line-through; text-decoration-color: var(--pw-color-error, #dc2626); text-decoration-thickness: 0.08em">${part.slice(2, -2)}</span>`
    if (part.startsWith('==') && part.endsWith('==') && part.length > 4)
      return k.html`<mark style="background-color: var(--pw-color-accent); color: var(--pw-color-on-accent, var(--pw-color-text)); padding: 0 0.08em">${part.slice(2, -2)}</mark>`
    return part
  })
}

interface HeadingAttrs {
  readonly id: unknown
  readonly blockId: unknown
  readonly style: string
  readonly lang: unknown
  readonly tabindex: unknown
  readonly ref: unknown
  readonly content: unknown
}

/** A tag cannot be a binding in a template: one template per level. */
function headingEl(k: Kit, level: string, a: HeadingAttrs): unknown {
  switch (level) {
    case 'h1':
      return k.html`<h1 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h1>`
    case 'h3':
      return k.html`<h3 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h3>`
    case 'h4':
      return k.html`<h4 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h4>`
    case 'h5':
      return k.html`<h5 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h5>`
    case 'h6':
      return k.html`<h6 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h6>`
    default:
      return k.html`<h2 data-pwl="" id=${a.id} data-block-id=${a.blockId} style=${a.style} data-block-type="heading" lang=${a.lang} tabindex=${a.tabindex} ${a.ref}>${a.content}</h2>`
  }
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  // FOCUS ON CHANGE: the first draw never moves focus; a later change of the
  // bound value does, once the draw is on the page.
  const focusOn = p['focusOn']
  const focusKey = focusOn === undefined || focusOn === null ? undefined : JSON.stringify(focusOn)
  if (k.live) {
    if (!('focusKey' in st)) st['focusKey'] = focusKey
    else if (st['focusKey'] !== focusKey) {
      st['focusKey'] = focusKey
      if (focusKey !== undefined) afterDraw(() => (st['el'] as HTMLElement | undefined)?.focus())
    }
  }

  if (safeRenderValue(p['text']) === '') return k.nothing
  const rawLevel: unknown = p['level']
  const asked = typeof rawLevel === 'number' ? `h${rawLevel}` : String(rawLevel ?? '').trim().toLowerCase()
  const level = /^h[1-6]$/.test(asked) ? asked : 'h2'

  const uppercase = p['uppercase'] === true
  const sized: Style = {
    fontSize: FLUID[level],
    fontWeight: `var(--pw-font-weight-${level}, var(--pw-font-weight-heading))`,
    lineHeight: `var(--pw-line-height-${level}, var(--pw-line-height-heading))`,
    letterSpacing: 'var(--pw-letter-spacing-heading)',
  }
  const base: Style = {
    fontFamily: 'var(--pw-font-family-heading)',
    color: typeof p['color'] === 'string' ? p['color'] : 'var(--pw-color-heading, var(--pw-color-text))',
    textAlign: p['textAlign'] as string | undefined,
    margin: 0,
    overflowWrap: 'anywhere',
    hyphens: 'manual',
    WebkitHyphens: 'manual',
    minWidth: 0,
    ...(uppercase ? { textTransform: 'uppercase', letterSpacing: '0.04em' } : {}),
  }
  const rich = p['rich'] === true
  const longest = rich ? 0 : safeRenderValue(p['text']).split(/\s+/).reduce((n, w) => Math.max(n, [...w].length), 0)
  const fitWord = longest >= 8 && (level === 'h1' || level === 'h2' || level === 'h3') ? `max(18px, calc((100vw - 2rem) / ${(longest * 0.62).toFixed(2)}))` : null
  const gradientStyle = gradientCSS(p['gradient'] as GradientConfig | undefined)
  const srOnly = p['srOnly'] === true
  const accent = p['accentBar'] === true && !srOnly
  // Engine gap: no `block.style` in a mount block's ctx, so the word fit
  // wraps the level's own size.
  const fontSize = fitWord ? `min(${String(sized['fontSize'] ?? '1em')}, ${fitWord})` : sized['fontSize']
  const style = css(sized, base, gradientStyle, { fontSize: accent ? 'inherit' : fontSize }, srOnly ? SR_ONLY : undefined)

  const text = safeRenderValue(p['text'])
  const content = rich ? richText(k, text) : text
  const safe = safeHref(typeof p['href'] === 'string' && p['href'].trim() ? p['href'].trim() : undefined)
  const href = safe && safe !== '#' ? safe : undefined
  const onLinkClick = (e: Event): void => {
    if (ctx.interactive) return
    e.preventDefault()
    ctx.emit('block:click', { href: href ?? null })
  }
  const inner = href ? k.html`<a href=${href} data-pw-heading-link="" @click=${onLinkClick}>${content}</a>` : content
  const focusable = focusOn !== undefined
  const ref = focusable
    ? k.ref(
        (st['ref:cb'] ??= (el: Element | undefined) => {
          st['el'] = el
        }) as (el: Element | undefined) => void
      )
    : k.nothing
  const lang = langOf(p['lang']) ?? k.nothing
  const tabindex = focusable ? '-1' : k.nothing
  const linkCss = href ? k.style(HEADING_LINK_CSS) : k.nothing

  if (!accent) {
    return k.html`${linkCss}${headingEl(k, level, { id, blockId: id, style, lang, tabindex, ref, content: inner })}`
  }
  // The accent bar: the outer box carries the block id, the heading inside does not carry the anchor id.
  // The box is in the heading's own type, so a `maxWidth` in `ch` counts its characters.
  const box = css({ display: 'flex', alignItems: 'stretch', gap: '12px', fontFamily: base['fontFamily'], fontSize, fontWeight: sized['fontWeight'] })
  return k.html`<div data-pwl="" data-block-id=${id} data-block-type="heading" style=${box}><span aria-hidden="true" style="width: 3px; min-height: 1em; align-self: stretch; border-radius: var(--pw-border-radius-full, 9999px); background-color: var(--pw-color-secondary, #f4f4f5); flex-shrink: 0"></span>${linkCss}${headingEl(k, level, { id: k.nothing, blockId: id, style, lang, tabindex, ref, content: inner })}</div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'text.heading', BLOCK_CSS, view)
}
