/**
 * form.select, drawn with Lit (foundation's select: same props, option shapes,
 * look and `input:change` payload). Uncontrolled like foundation's: the
 * selection is written into the element only when `defaultValue` (or how many
 * of its values the options now carry) changes — foundation remounted the
 * select then. See foundation's component.tsx for the reasons behind each rule.
 * Engine gap: no `block.style` (layer-4 overrides).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { CONTROL_BORDER, CONTROL_HEIGHT, CONTROL_LABEL_STYLE, textOf, type Style } from '../../../lib/_shared-utils.js'
import { css, LIT, render, takeHost, type Kit, type Props, type State, firstFrame, STR } from '../../../lib/lit-kit.js'
import { VISUALLY_HIDDEN } from '../../../lib/_forms.js'

const SELECT_TOUCH_CSS = '@media (max-width: 640px), (pointer: coarse) { [data-pw-select-touch] { min-height: 44px; } }'

const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')

function pick(rec: Record<string, unknown>, key: string | undefined): unknown {
  if (!key) return undefined
  if (key in rec) return rec[key]
  let cur: unknown = rec
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

/** Every accepted option shape as `{value,label}` (foundation's normaliseOptions). */
export function normaliseOptions(
  raw: unknown,
  valueField?: string,
  labelField?: string,
  disabledField?: string,
  enabledField?: string
): { value: string; label: string; disabled?: true }[] {
  if (!Array.isArray(raw)) return []
  const out: { value: string; label: string; disabled?: true }[] = []
  for (const o of raw) {
    if (typeof o === 'string' || typeof o === 'number' || typeof o === 'boolean') {
      out.push({ value: asText(o), label: asText(o) })
      continue
    }
    if (o === null || typeof o !== 'object') continue
    const rec = o as Record<string, unknown>
    const rawValue = asText(pick(rec, valueField) ?? rec['value'] ?? rec['id'])
    const rawLabel = asText(pick(rec, labelField) ?? rec['label'] ?? rec['name'] ?? rec['title'])
    const value = rawValue || rawLabel
    const label = rawLabel || value
    if (value === '' && label === '') continue
    const off = (disabledField !== undefined && Boolean(pick(rec, disabledField))) || (enabledField !== undefined && !pick(rec, enabledField))
    out.push(off ? { value, label, disabled: true } : { value, label })
  }
  return out
}

function selectDefault(raw: unknown, multiple: boolean): string | string[] | undefined {
  if (raw === undefined || raw === null) return undefined
  if (multiple) {
    const list = Array.isArray(raw) ? raw : asText(raw).split(',')
    return list.map((v) => asText(v).trim()).filter((v) => v !== '')
  }
  return Array.isArray(raw) ? asText(raw[0]) : asText(raw)
}

interface SelectState extends State {
  select?: HTMLSelectElement
  selectCb?: (el: Element | undefined) => void
  key?: string
  keyFor?: HTMLSelectElement
}

function model(p: Props) {
  const multiple = p['multiple'] === true
  const placeholder = typeof p['placeholder'] === 'string' ? p['placeholder'] : ''
  const options = normaliseOptions(
    p['options'],
    ((p['optionValueField'] ?? p['valueKey']) as string | undefined) || undefined,
    ((p['optionLabelField'] ?? p['labelKey']) as string | undefined) || undefined,
    (typeof p['disabledKey'] === 'string' && p['disabledKey']) || undefined,
    (typeof p['enabledKey'] === 'string' && p['enabledKey']) || undefined
  )
  const defaultValue = selectDefault(p['defaultValue'], multiple)
  const chosen = typeof defaultValue === 'string' && defaultValue !== '' && options.some((o) => o.value === defaultValue)
  const showEmpty = !multiple && (placeholder.trim() !== '' || !chosen)
  const wanted = Array.isArray(defaultValue) ? defaultValue : defaultValue ? [defaultValue] : []
  const present = wanted.filter((v) => options.some((o) => o.value === v)).length
  const key = `${Array.isArray(defaultValue) ? defaultValue.join('\u0000') : (defaultValue ?? '')}\u0001${present}`
  return { multiple, placeholder, options, defaultValue, showEmpty, key }
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: SelectState): unknown {
  const id = ctx.blockId
  const { multiple, placeholder, options, showEmpty } = model(p)
  const label = textOf(p['label']) || undefined
  const hideLabel = p['hideLabel'] === true
  const required = p['required'] === true
  const disabled = p['disabled'] === true
  const disabledSuffix = typeof p['disabledSuffix'] === 'string' ? p['disabledSuffix'] : ''
  const name = typeof p['name'] === 'string' ? p['name'] : undefined
  const fallbackName = placeholder.trim() || (typeof name === 'string' ? name.trim() : '') || undefined
  const selectStyle: Style = {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    padding: multiple ? '8px 12px' : '0 36px 0 12px',
    ...(multiple ? {} : { height: CONTROL_HEIGHT }),
    border: `1px solid ${CONTROL_BORDER}`,
    borderRadius: 'var(--pw-border-radius)',
    fontSize: 'var(--pw-font-size-sm)',
    fontFamily: 'inherit',
    color: 'var(--pw-color-text)',
    backgroundColor: 'var(--pw-color-card)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    appearance: 'none',
  }
  st.selectCb ??= (el) => {
    if (el) st.select = el as HTMLSelectElement
  }
  const onChange = (e: Event): void => {
    const target = e.target as HTMLSelectElement
    const stateKey = typeof p['stateKey'] === 'string' && p['stateKey'] ? p['stateKey'] : undefined
    const changed = multiple ? Array.from(target.selectedOptions, (o) => o.value) : target.value
    ctx.emit('input:change', {
      value: changed,
      inputId: id,
      name,
      ...(stateKey ? { action: { type: 'setState', key: stateKey, value: changed } } : {}),
    })
  }
  const autocomplete = typeof p['autocomplete'] === 'string' && p['autocomplete'].trim() ? p['autocomplete'].trim() : k.nothing
  return k.html`<div data-pwl="" id=${id} data-block-id=${id} data-block-type="select" style=${css({ display: 'flex', flexDirection: 'column', opacity: disabled ? 0.5 : undefined, cursor: disabled ? 'not-allowed' : undefined })}>${
    label
      ? k.html`<label for=${`${id}-select`} style=${css(hideLabel ? VISUALLY_HIDDEN : CONTROL_LABEL_STYLE)}>${label}${required ? k.html`<span style="color: var(--pw-color-error-ink, var(--pw-color-error)); margin-left: 2px">*</span>` : k.nothing}</label>`
      : k.nothing
  }<div style="position: relative"><select ${k.ref(st.selectCb)} data-pw-select-touch="" aria-label=${label ? k.nothing : (fallbackName ?? k.nothing)} id=${`${id}-select`} name=${name ?? k.nothing} style=${css(selectStyle)} ?required=${required} ?disabled=${disabled} ?multiple=${multiple} autocomplete=${autocomplete} @change=${onChange}>${showEmpty ? k.html`<option value="">${placeholder}</option>` : k.nothing}${options.map(
    (o) => k.html`<option value=${o.value} ?disabled=${o.disabled === true}>${o.disabled && disabledSuffix ? o.label + disabledSuffix : o.label}</option>`
  )}</select>${
    multiple
      ? k.nothing
      : k.html`<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; right: 12px; top: 50%; transform: translateY(-50%); pointer-events: none; color: var(--pw-color-text-muted)"><polyline points="6 9 12 15 18 9"></polyline></svg>`
  }</div></div>`
}

/** Writes the default selection when the select is new or its default changed (foundation's remount). */
function settle(st: SelectState, p: Props): void {
  const el = st.select
  if (!el) return
  const { key, defaultValue } = model(p)
  if (st.keyFor === el && st.key === key) return
  st.key = key
  st.keyFor = el
  if (defaultValue === undefined) return
  const wanted = new Set(Array.isArray(defaultValue) ? defaultValue : [defaultValue])
  for (const o of Array.from(el.options)) {
    const on = wanted.has(o.value)
    o.defaultSelected = on
    o.selected = on
  }
  if (!el.multiple && !Array.from(el.options).some((o) => o.selected) && el.options.length > 0) el.selectedIndex = 0
}

/** The first frame: the label and the select with its options; mount writes the default choice. */
export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(SELECT_TOUCH_CSS, view(STR, props, ctx, { redraw: () => {} }))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  takeHost(el, 'form.select', SELECT_TOUCH_CSS)
  let p = props
  let c = ctx
  const st: SelectState = { redraw: () => draw() }
  const draw = (): void => {
    render(view(LIT, p, c, st), el)
    settle(st, p)
  }
  draw()
  return {
    update(next, nextCtx) {
      p = next
      c = nextCtx
      draw()
    },
    unmount() {
      render(LIT.nothing, el)
    },
  }
}
