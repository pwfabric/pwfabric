/**
 * container.card, drawn with Lit (foundation's card: same props, look,
 * selected state and stretched link). Its children are the engine's, drawn
 * into the card box (`ctx.placeChildren`) after the cover link. See
 * foundation's component.tsx for the reasons behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { MOTION, cssUnit, safeHref, transitionOf, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, firstFrame, flagOf, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const CARD_LINK_CSS =
  '[data-pw-card-link] :is(a, button, input, select, textarea, summary, [tabindex]):not([data-pw-card-cover]) { position: relative; z-index: 1; }' +
  ':where([data-pw-card-link]) > :where(:not([data-pw-card-cover])) { pointer-events: none; }' +
  ':where([data-pw-card-link]) :where(a, button, input, select, textarea, summary, label, [tabindex], [contenteditable], audio[controls], video[controls], iframe, embed, object,' +
  ' dialog, [popover], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [style*=position\\:fixed], [style*=position\\:\\ fixed]) { pointer-events: auto; }' +
  '[data-pw-card-cover]:focus-visible { outline: 2px solid var(--pw-color-focus, var(--pw-color-primary)); outline-offset: 2px; }' +
  ' @media (hover: hover) { [data-pw-card-cover]:hover { background-color: color-mix(in srgb, currentColor 5%, transparent);' +
  ' box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--pw-color-primary) 50%, transparent); } }'

const SHADOWS: Record<string, string> = {
  none: 'none',
  theme: 'var(--pw-shadow-card, 0 1px 2px 0 rgba(0,0,0,.05))',
  sm: 'var(--pw-shadow-sm)',
  md: 'var(--pw-shadow-md)',
  lg: 'var(--pw-shadow-lg)',
  xl: 'var(--pw-shadow-xl)',
}
const ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' }
const BLUR: Record<string, string> = { none: '', sm: 'blur(8px)', md: 'blur(16px)', lg: 'blur(24px)' }

function hrefOf(p: Props): string | undefined {
  const safe = safeHref(typeof p['href'] === 'string' && p['href'].trim() ? p['href'].trim() : undefined)
  return safe && safe !== '#' ? safe : undefined
}

/**
 * Unnamed, a linked card's link takes its first heading's name. The heading
 * is a child block the engine draws after the card, so the card watches its
 * own box and draws again when the heading arrives (React reads it in an
 * effect after every render).
 */
function watchHeading(st: State, ctx: BlockMountContext, root: Element | undefined): void {
  if (!root || st['watched'] === root || typeof MutationObserver === 'undefined') return
  ;(st['observer'] as MutationObserver | undefined)?.disconnect()
  st['watched'] = root
  const read = (): void => {
    const heading = root.querySelector<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')
    const id = heading?.id || undefined
    if (id !== st['labelledBy']) {
      st['labelledBy'] = id
      st.redraw()
    }
  }
  const observer = new MutationObserver(read)
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['id'] })
  st['observer'] = observer
  ctx.signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  queueMicrotask(read)
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const href = hrefOf(p)
  const hrefLabel = typeof p['hrefLabel'] === 'string' && p['hrefLabel'].trim() ? p['hrefLabel'].trim() : undefined
  const glassBlur = BLUR[String(p['glass'] ?? 'none')] ?? ''
  const baseBg = (p['backgroundColor'] as string | undefined) ?? 'var(--pw-color-card)'
  const selected = flagOf(p['selected'])
  const shadow = SHADOWS[String(p['shadow'] ?? 'theme')] ?? SHADOWS['md']
  const align = typeof p['align'] === 'string' ? ALIGN[p['align']] : undefined
  const style: Style = {
    '--pw-color-text': 'var(--pw-color-text-on-card, var(--pw-color-text))',
    '--pw-color-text-muted': 'var(--pw-color-text-muted-on-card, var(--pw-color-text-muted))',
    '--pw-color-link': 'var(--pw-color-link-on-card, var(--pw-color-primary-ink))',
    color: 'var(--pw-color-text)',
    display: 'flex',
    flexDirection: 'column',
    gap: cssUnit(p['gap'] as CSSUnit),
    padding: cssUnit(p['padding'] as CSSUnit),
    backgroundColor: glassBlur ? `color-mix(in srgb, ${baseBg} 60%, transparent)` : baseBg,
    ...(glassBlur ? { backdropFilter: glassBlur, WebkitBackdropFilter: glassBlur } : {}),
    borderRadius: cssUnit(p['borderRadius'] as CSSUnit) ?? 'var(--pw-border-radius-lg, 8px)',
    borderWidth: cssUnit(p['borderWidth'] as CSSUnit),
    borderStyle: 'solid',
    borderColor: (p['borderColor'] as string | undefined) ?? 'var(--pw-color-border)',
    boxShadow: shadow,
    ...(p['aspectRatio'] != null ? { aspectRatio: String(p['aspectRatio']) } : {}),
    alignItems: align,
    textAlign: p['textAlign'] as string | undefined,
    transition: `${transitionOf(['box-shadow', 'border-color', 'background-color'], MOTION.normal)}, transform ${MOTION.spring}`,
    ...(href ? { position: 'relative' } : {}),
    ...(selected
      ? {
          boxShadow: ['inset 0 0 0 2px var(--pw-color-primary-ink, var(--pw-color-primary))', shadow].filter((v) => v !== 'none').join(', '),
          backgroundColor: `color-mix(in srgb, var(--pw-color-primary) 8%, ${glassBlur ? `color-mix(in srgb, ${baseBg} 60%, transparent)` : baseBg})`,
        }
      : {}),
    // Engine gap: no `block.style` (layer-4 overrides) in a mount block's ctx.
  }
  const slot = childSlot(k, ctx, st)
  const sel = selected ? '' : k.nothing
  if (!href) {
    return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css(style)} data-block-type="card" data-pw-selected=${sel} ${slot}></div>`
  }
  const onClick = (e: Event): void => {
    if (ctx.interactive) return
    e.preventDefault()
    ctx.emit('block:click', { href: href ?? null })
  }
  const watch = k.live && !hrefLabel ? k.ref((st['watch:cb'] ??= (el: Element | undefined) => watchHeading(st, ctx, el)) as (el: Element | undefined) => void) : k.nothing
  const labelledBy = hrefLabel ? k.nothing : ((st['labelledBy'] as string | undefined) ?? id)
  // The cover link is Lit's content of the card box; the engine appends the
  // children after it.
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css(style)} data-block-type="card" data-pw-card-link="" data-pw-selected=${sel} ${slot} ${watch}><a href=${href} data-pw-card-cover="" aria-label=${hrefLabel ?? k.nothing} aria-labelledby=${labelledBy} aria-current=${selected ? 'true' : k.nothing} @click=${onClick} style="position: absolute; inset: 0; z-index: 0; border-radius: inherit"></a></div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(CARD_LINK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'container.card', CARD_LINK_CSS, view)
}
