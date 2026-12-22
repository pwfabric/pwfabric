/**
 * container.tabs, drawn with Lit (foundation's tabs: same props, look,
 * events, state binding and keyboard: a tablist with roving tabindex, arrows,
 * Home and End, focus following the selection). See foundation's
 * component.tsx for the reasons behind each rule.
 *
 * Differences forced by the mount contract (engine gaps):
 * - One place for children (`ctx.placeChildren`): every child block is drawn
 *   into the panel and only the one at the active tab's index is shown (a
 *   per-instance rule hides the others with display:none, so they are out of
 *   the accessibility tree). foundation draws only the active child; here the
 *   inactive ones stay mounted (their state survives a tab switch).
 * - No `context.viewport`: the vertical strip turns horizontal on a phone by
 *   the engine's xs width (max-width: 640px, matchMedia), read live.
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { CONTROL_BORDER, listOf, PRESS_CSS, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, cssId, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const TAB_HIT_CSS = '@media (max-width: 640px), (pointer: coarse) { [data-pw-tab] { min-height: 44px; } }'
const BLOCK_CSS = PRESS_CSS + TAB_HIT_CSS
const XS = '(max-width: 640px)'

interface TabItem {
  readonly id: string
  readonly label?: unknown
  readonly disabled?: boolean
}

/** Whether the screen is a phone (the engine's xs), followed live while the block is on the page. */
function isPhone(st: State, ctx: BlockMountContext): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (!st['mq']) {
    const mq = window.matchMedia(XS)
    st['mq'] = mq
    mq.addEventListener?.('change', () => st.redraw(), { signal: ctx.signal } as AddEventListenerOptions)
  }
  return (st['mq'] as MediaQueryList).matches
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: State): unknown {
  const id = ctx.blockId
  const tabs = listOf<TabItem>(p['tabs'])
  const defaultTab = (typeof p['defaultTab'] === 'string' ? p['defaultTab'] : undefined) ?? tabs[0]?.id
  const variant = String(p['variant'] ?? 'default')
  const fullWidth = p['fullWidth'] === true
  const isVertical = p['orientation'] === 'vertical' && !(k.live && isPhone(st, ctx))
  const stateKey = typeof p['stateKey'] === 'string' && p['stateKey'] ? p['stateKey'] : undefined

  const rawValue = p['value']
  const boundTab = typeof rawValue === 'string' && !rawValue.includes('{{') && tabs.some((t) => t.id === rawValue) ? rawValue : undefined
  if (!('active' in st)) {
    st['active'] = boundTab ?? defaultTab
    st['lastBound'] = boundTab
  }
  if (st['lastBound'] !== boundTab) {
    st['lastBound'] = boundTab
    if (boundTab !== undefined) st['active'] = boundTab
  }
  const activeTab = st['active'] as string | undefined

  const select = (tabId: string): void => {
    st['active'] = tabId
    st.redraw()
    ctx.emit('block:click', { action: 'tabChange', tabId })
    if (stateKey) ctx.emit('input:change', { value: tabId, inputId: id, action: { type: 'setState', key: stateKey, value: tabId } })
  }
  const onKeyDown = (e: KeyboardEvent): void => {
    const enabled = tabs.filter((t) => !t.disabled)
    const current = enabled.findIndex((t) => t.id === st['active'])
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (current + 1) % enabled.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (current - 1 + enabled.length) % enabled.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = enabled.length - 1
    else return
    e.preventDefault()
    const tab = enabled[next]
    if (tab) {
      select(tab.id)
      document.getElementById(`${id}-tab-${tab.id}`)?.focus()
    }
  }

  const containerStyle: Style = isVertical
    ? { display: 'flex', flexDirection: 'row', gap: '16px', alignItems: 'flex-start' }
    : { display: 'flex', flexDirection: 'column', minWidth: 0, borderRadius: variant === 'pills' ? '24px' : undefined }
  const tabListStyle: Style = isVertical
    ? { display: 'flex', flexDirection: 'column', gap: variant === 'pills' ? '8px' : '2px', flexShrink: 0, minWidth: '180px' }
    : {
        display: 'flex',
        gap: variant === 'pills' ? '8px' : '0',
        // the rule inside the strip, the selected line over it (foundation's tabs)
        boxShadow: variant === 'pills' ? undefined : 'inset 0 -2px 0 var(--pw-color-border)',
        marginBottom: '16px',
        maxWidth: '100%',
        minWidth: 0,
        ...(variant === 'pills' ? { flexWrap: 'wrap' } : { overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'thin' }),
      }
  const tabStyle = (isActive: boolean, disabled?: boolean): Style => {
    const base: Style = {
      padding: '10px 16px',
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      fontWeight: 500,
      fontSize: 'var(--pw-font-size-sm)',
      transition: 'all var(--pw-duration-normal, 250ms) var(--pw-easing, ease)',
      flex: fullWidth && !isVertical ? 1 : undefined,
      textAlign: isVertical ? 'left' : 'center',
      border: 'none',
      backgroundColor: 'transparent',
      fontFamily: 'inherit',
      whiteSpace: 'nowrap',
      flexShrink: fullWidth && !isVertical ? 1 : 0,
    }
    if (isVertical) {
      return {
        ...base,
        borderLeft: isActive ? 'var(--pw-tabs-indicator-width, 3px) solid var(--pw-color-primary)' : 'var(--pw-tabs-indicator-width, 3px) solid transparent',
        ...(isActive ? { fontWeight: 'var(--pw-tabs-active-weight, 600)' } : {}),
        backgroundColor: isActive ? 'color-mix(in srgb, var(--pw-color-primary) 10%, transparent)' : 'transparent',
        color: isActive ? 'var(--pw-color-text)' : 'var(--pw-color-text-muted)',
        borderRadius: '0 var(--pw-tabs-vertical-radius, var(--pw-border-radius-sm)) var(--pw-tabs-vertical-radius, var(--pw-border-radius-sm)) 0',
      }
    }
    if (variant === 'pills') {
      const { border: _drop, ...rest } = base
      void _drop
      return {
        ...rest,
        borderRadius: 'var(--pw-tabs-radius, var(--pw-border-radius))',
        borderWidth: '1px',
        borderStyle: 'solid',
        borderColor: isActive ? 'var(--pw-color-primary)' : CONTROL_BORDER,
        backgroundColor: isActive ? 'var(--pw-color-primary)' : 'var(--pw-color-card)',
        color: isActive ? 'var(--pw-color-text-on-primary)' : 'var(--pw-color-text-muted)',
      }
    }
    if (variant === 'default' || variant === 'underline') {
      return {
        ...base,
        ...(isActive ? { boxShadow: 'inset 0 calc(-1 * var(--pw-tabs-indicator-width, 3px)) 0 var(--pw-color-primary)', fontWeight: 'var(--pw-tabs-active-weight, 600)' } : {}),
        color: isActive ? 'var(--pw-color-text)' : 'var(--pw-color-text-muted)',
      }
    }
    return base
  }

  const buttons = tabs.map((tab) => {
    const isActive = activeTab === tab.id
    return k.html`<button data-pw-press="" type="button" id=${`${id}-tab-${tab.id}`} data-pw-tab="" style=${css(tabStyle(isActive, tab.disabled))} @click=${() => !tab.disabled && select(tab.id)} role="tab" aria-selected=${String(isActive)} aria-controls=${isActive ? `${id}-panel-${tab.id}` : k.nothing} tabindex=${isActive ? '0' : '-1'} ?disabled=${tab.disabled === true}>${typeof tab.label === 'string' || typeof tab.label === 'number' ? String(tab.label) : ''}</button>`
  })

  // The child at the active tab's index is shown, the first when no tab is
  // active (as foundation's `childArray[activeIndex] ?? childArray[0]`).
  const activeIndex = tabs.findIndex((t) => t.id === activeTab)
  const shown = (activeIndex >= 0 ? activeIndex : 0) + 1
  const slotSel = `[data-pw-tabs-panel="${cssId(id)}"]`
  // The children are block wrappers: live in the slot, in the first frame inside its <pw-children>.
  const hide = `[data-block-wrapper]:not(:nth-child(${shown}))`
  const panelCss = `${slotSel}>${hide}{display:none !important}${slotSel}>[data-pw-for]>${hide}{display:none !important}`

  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css(containerStyle)} data-block-type="tabs">${k.style(panelCss)}<div style=${css(tabListStyle)} role="tablist" aria-orientation=${isVertical ? 'vertical' : 'horizontal'} @keydown=${onKeyDown}>${buttons}</div><div id=${`${id}-panel-${activeTab}`} role="tabpanel" aria-labelledby=${`${id}-tab-${activeTab}`} data-active-tab=${activeTab ?? k.nothing} tabindex="0" style=${isVertical ? 'flex: 1; min-width: 0' : k.nothing}><div data-pw-tabs-panel=${id} style="display: contents" ${childSlot(k, ctx, st)}></div></div></div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'container.tabs', BLOCK_CSS, view)
}
