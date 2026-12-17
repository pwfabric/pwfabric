/**
 * container.accordion, drawn with Lit (foundation's accordion: same props,
 * look, open/close rules and accessibility: a button per item with
 * aria-expanded / aria-controls, a labelled region, a closed panel inert).
 * See foundation's component.tsx for the reasons behind each rule.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { MOTION, listOf, PRESS_CSS, safeRenderValue, transitionOf, type Style } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const ACCORDION_CSS = '@media (prefers-reduced-motion: reduce) { [data-pw-accordion-panel] { transition: none !important; } }'
const BLOCK_CSS = PRESS_CSS + ACCORDION_CSS

interface AccordionItem {
  readonly id?: string
  readonly title?: unknown
  readonly content?: unknown
  readonly disabled?: boolean
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const items = listOf<AccordionItem>(p['items'])
  const openAll = p['openAll'] === true
  const allowMultiple = p['allowMultiple'] === true || openAll
  const variant = String(p['variant'] ?? 'default')
  // The open set starts from the props once (as React's useState initialiser).
  if (!(st['open'] instanceof Set)) {
    const defaultOpen = openAll ? items.map((item, index) => item.id ?? String(index)) : Array.isArray(p['defaultOpen']) ? (p['defaultOpen'] as string[]) : []
    st['open'] = new Set(defaultOpen)
  }
  const open = st['open'] as Set<string>
  const toggle = (itemId: string): void => {
    const next = new Set(open)
    if (next.has(itemId)) next.delete(itemId)
    else {
      if (!allowMultiple) next.clear()
      next.add(itemId)
    }
    st['open'] = next
    st.redraw()
  }

  const containerStyle: Style = {
    display: 'flex',
    flexDirection: 'column',
    gap: variant === 'separated' ? '8px' : '0',
    border: variant === 'bordered' ? '1px solid var(--pw-color-border)' : undefined,
    borderRadius: variant === 'bordered' ? '8px' : undefined,
    overflow: variant === 'bordered' ? 'hidden' : undefined,
  }
  const itemStyle = (isFirst: boolean): Style => ({
    borderTop: variant === 'default' && !isFirst ? '1px solid var(--pw-color-border)' : undefined,
    border: variant === 'separated' ? '1px solid var(--pw-color-border)' : undefined,
    borderRadius: variant === 'separated' ? '8px' : undefined,
    overflow: 'hidden',
  })
  const headerBtnStyle = (isOpen: boolean, disabled?: boolean): Style => ({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    backgroundColor: isOpen ? 'var(--pw-color-card)' : 'transparent',
    color: isOpen ? 'var(--pw-color-text-on-card, var(--pw-color-text))' : 'inherit',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    fontWeight: 500,
    fontSize: 'var(--pw-font-size-base)',
    fontFamily: 'inherit',
    lineHeight: 'var(--pw-line-height-normal, 1.5)',
    gap: 'var(--pw-space-sm, 8px)',
    border: 'none',
    width: '100%',
    textAlign: 'left',
    transition: `background-color ${MOTION.normal}`,
  })
  const contentStyle = (isOpen: boolean): Style => ({
    display: 'grid',
    gridTemplateRows: isOpen ? '1fr' : '0fr',
    visibility: isOpen ? 'visible' : 'hidden',
    transition: `${transitionOf(['grid-template-rows'], MOTION.slow)}, visibility 0s linear ${isOpen ? '0s' : 'var(--pw-duration-slow, 400ms)'}`,
    fontSize: 'var(--pw-font-size-base)',
    color: 'var(--pw-color-text-muted-on-card, var(--pw-color-text-muted))',
  })
  const chevronStyle = (isOpen: boolean): Style => ({
    transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
    transition: `transform ${MOTION.spring}`,
    display: 'inline-flex',
    flex: '0 0 auto',
    color: 'var(--pw-color-text-muted, currentColor)',
  })

  const rows = items.map((item, index) => {
    const itemId = item.id ?? String(index)
    const isOpen = open.has(itemId)
    const headerId = `${id}-header-${itemId}`
    const panelId = `${id}-panel-${itemId}`
    return k.html`<div style=${css(itemStyle(index === 0))}><button data-pw-press="" type="button" id=${headerId} style=${css(headerBtnStyle(isOpen, item.disabled))} @click=${() => !item.disabled && toggle(itemId)} aria-expanded=${String(isOpen)} aria-controls=${panelId} aria-disabled=${String(item.disabled ?? false)}><span>${safeRenderValue(item.title)}</span><span style=${css(chevronStyle(isOpen))} aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M6 9l6 6 6-6"></path></svg></span></button><div id=${panelId} role="region" aria-labelledby=${headerId} data-pw-accordion-panel="" style=${css(contentStyle(isOpen))} ?inert=${!isOpen}><div style="min-height: 0; overflow: hidden"><div style="padding: 12px 16px">${safeRenderValue(item.content)}</div></div></div></div>`
  })
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css(containerStyle)} data-block-type="accordion">${rows}</div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'container.accordion', BLOCK_CSS, view)
}
