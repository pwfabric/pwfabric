/**
 * text.alert, drawn with Lit (foundation's alert: same props, look, role,
 * dismiss and focus-on-show). See foundation's component.tsx for the reasons
 * behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { HIT_AREA_CSS, PRESS_CSS, safeRenderValue, tint } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'
import { afterDraw } from '../../../lib/_text.js'

const BLOCK_CSS = PRESS_CSS + HIT_AREA_CSS

const COLORS: Record<string, { bg: string; border: string; text: string; icon: string }> = {
  info: { bg: tint('var(--pw-color-info)', 10), border: tint('var(--pw-color-info)', 30), text: 'color-mix(in srgb, var(--pw-color-info) 55%, var(--pw-color-text-on-card, var(--pw-color-text)))', icon: 'ℹ' },
  success: { bg: tint('var(--pw-color-success)', 10), border: tint('var(--pw-color-success)', 30), text: 'color-mix(in srgb, var(--pw-color-success) 55%, var(--pw-color-text-on-card, var(--pw-color-text)))', icon: '✓' },
  warning: { bg: tint('var(--pw-color-warning)', 12), border: tint('var(--pw-color-warning)', 32), text: 'color-mix(in srgb, var(--pw-color-warning) 55%, var(--pw-color-text-on-card, var(--pw-color-text)))', icon: '⚠' },
  error: { bg: tint('var(--pw-color-error)', 10), border: tint('var(--pw-color-error)', 30), text: 'color-mix(in srgb, var(--pw-color-error) 55%, var(--pw-color-text-on-card, var(--pw-color-text)))', icon: '✕' },
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const message = safeRenderValue(p['message'])
  const title = p['title']
  const shown = st['dismissed'] !== true && !!(message || title)
  const focusOnShow = p['focusOnShow'] === true || p['focusOnShow'] === 'true'
  // FOCUS ON SHOW, as foundation's effect on [shown, focusOnShow, inert]:
  // whenever one of them changes (and on the first draw) and the alert is
  // shown, it takes focus once the draw is on the page.
  if (k.live) {
    const key = `${shown}|${focusOnShow}|${ctx.interactive}`
    if (st['focusKey'] !== key) {
      st['focusKey'] = key
      if (shown && focusOnShow && ctx.interactive) afterDraw(() => (st['el'] as HTMLElement | undefined)?.focus())
    }
  }
  if (!shown) return k.nothing
  const c = COLORS[String(p['variant'])] ?? COLORS['info']!
  const style = css({
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
    padding: '12px 16px',
    borderRadius: 'var(--pw-border-radius)',
    backgroundColor: c.bg,
    border: `1px solid ${c.border}`,
    color: c.text,
  })
  const ref = focusOnShow
    ? k.ref((st['ref:cb'] ??= (el: Element | undefined) => (st['el'] = el)) as (el: Element | undefined) => void)
    : k.nothing
  const dismiss = (): void => {
    st['dismissed'] = true
    st.redraw()
  }
  const icon = p['showIcon'] === true ? k.html`<span style="font-size: var(--pw-font-size-base); flex-shrink: 0">${c.icon}</span>` : k.nothing
  const titleEl = title ? k.html`<div style="font-weight: 600; margin-bottom: 2px">${safeRenderValue(title)}</div>` : k.nothing
  const messageEl = message ? k.html`<div>${message}</div>` : k.nothing
  const close =
    p['closeable'] === true
      ? k.html`<button data-pw-press="" data-pw-hit="" type="button" @click=${dismiss} style=${css({ minWidth: '24px', minHeight: '24px', background: 'none', border: 'none', cursor: 'pointer', color: c.text, fontSize: 'var(--pw-font-size-base)', lineHeight: 1 })} aria-label=${ctx.word('ui.dismiss')}>×</button>`
      : k.nothing
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} role="alert" style=${style} data-block-type="alert" tabindex=${focusOnShow ? '-1' : k.nothing} ${ref}>${icon}<div style="flex: 1">${titleEl}${messageEl}</div>${close}</div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'text.alert', BLOCK_CSS, view)
}
