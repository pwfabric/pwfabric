/**
 * form.checkbox, drawn with Lit (foundation's checkbox: same props, look,
 * payload and boolean/group modes). The box's checked state is the block's
 * own, reset whenever the `checked` prop changes (foundation's rule). See
 * foundation's component.tsx for the reasons behind each rule.
 * Engine gap: no `block.style` (layer-4 overrides).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { live } from 'lit-html/directives/live.js'
import { CONTROL_BORDER, safeRenderValue } from '../../../lib/_shared-utils.js'
import { css, firstFrame, frameState, mountView, STR, type Kit, type Props, type State } from '../../../lib/lit-kit.js'

const ROW_HIT_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-row-hit] { min-height: 44px !important; }' +
  ' [data-pw-check-box] { width: 24px !important; height: 24px !important; } }' +
  ' @media (forced-colors: active) { [data-pw-check-box] { appearance: auto !important; }' +
  ' [data-pw-check-mark] { display: none !important; } }'

export const sizing = 'intrinsic'

interface CheckState extends State {
  checked?: boolean
  propChecked?: boolean
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: CheckState): unknown {
  const id = ctx.blockId
  const propChecked = p['checked'] === true
  if (st.propChecked !== propChecked || st.checked === undefined) {
    st.propChecked = propChecked
    st.checked = propChecked
  }
  const checked = st.checked
  const label = safeRenderValue(p['label'])
  const required = p['required'] === true
  const disabled = p['disabled'] === true
  const name = typeof p['name'] === 'string' && p['name'] ? p['name'] : undefined
  const rawValue = typeof p['value'] === 'string' ? p['value'] : undefined
  const booleanMode = rawValue === undefined || rawValue === '' || rawValue === 'on'
  const stateKey = typeof p['stateKey'] === 'string' && p['stateKey'] ? p['stateKey'] : undefined

  const onChange = (e: Event): void => {
    const next = (e.target as HTMLInputElement).checked
    st.checked = next
    st.redraw()
    ctx.emit('input:change', {
      value: next,
      inputId: id,
      checked: next,
      name,
      ...(booleanMode ? {} : { controlValue: rawValue }),
      ...(stateKey ? { action: { type: 'setState', key: stateKey, value: next } } : {}),
    })
  }

  const boxStyle = css({
    display: 'block',
    appearance: 'none',
    boxSizing: 'border-box',
    margin: 0,
    width: '16px',
    height: '16px',
    border: `1px solid ${checked ? 'var(--pw-color-primary)' : CONTROL_BORDER}`,
    borderRadius: 'min(4px, var(--pw-border-radius, 4px))',
    backgroundColor: checked ? 'var(--pw-color-primary)' : 'var(--pw-color-card)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    accentColor: 'var(--pw-color-primary)',
  })
  const rowStyle = css({ display: 'flex', alignItems: 'center', gap: '8px', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1 })
  const labelStyle = css({ fontSize: 'var(--pw-font-size-sm)', color: 'var(--pw-color-text)', cursor: disabled ? 'not-allowed' : 'pointer', userSelect: 'none' })
  const mark = checked
    ? k.html`<svg data-pw-check-mark="" aria-hidden="true" width="100%" height="100%" viewBox="0 0 16 16" fill="none" stroke="var(--pw-color-text-on-primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; inset: 0; pointer-events: none"><path d="M4 8.5l2.5 2.5L12 5.5"></path></svg>`
    : k.nothing
  const hidden =
    booleanMode && name
      ? k.html`<input type="hidden" name=${name} value=${checked ? 'true' : 'false'} data-pw-value-type="boolean" ?disabled=${disabled}>`
      : k.nothing
  // The first frame writes the attribute; Lit sets the live property.
  const checkedAttr = !k.live && checked
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} data-block-type="checkbox" style=${css({ opacity: disabled ? 0.5 : undefined, cursor: disabled ? 'not-allowed' : undefined })}>${hidden}<label style=${rowStyle} data-pw-row-hit=""><span style="position: relative; display: inline-flex; flex-shrink: 0"><input type="checkbox" id=${`${id}-box`} name=${booleanMode || !name ? k.nothing : name} value=${booleanMode || rawValue === undefined ? k.nothing : rawValue} ?checked=${checkedAttr} .checked=${k.live ? live(checked) : checked} ?required=${required} ?disabled=${disabled} data-pw-check-box="" style=${boxStyle} @change=${onChange}>${mark}</span>${
    label
      ? k.html`<span style=${labelStyle}>${label}${required ? k.html`<span style="color: var(--pw-color-error-ink, var(--pw-color-error))" aria-hidden="true"> *</span>` : k.nothing}</span>`
      : k.nothing
  }</label></div>`
}

export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(ROW_HIT_CSS, view(STR, props, ctx, frameState()))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  return mountView(el, props, ctx, 'form.checkbox', ROW_HIT_CSS, view as never)
}
