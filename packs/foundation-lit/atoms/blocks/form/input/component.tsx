/**
 * form.input, drawn with Lit (foundation's input: same props, look, words and
 * `input:change` payload). The field stays UNCONTROLLED, as foundation's: Lit
 * draws no value binding at all; the value is written into the element only
 * when `defaultValue` changes (foundation remounted the field then) or when
 * the bound `value` arrives from outside (not one of the field's own echoes).
 * Typing therefore never fights the caret.
 *
 * Differences forced by the mount context (engine gaps): no `context.icons`
 * (an affix icon is the pack's own set only); no `block.style` (so neither
 * layer-4 overrides nor the older `style.display: none` hide).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { CONTROL_BORDER, CONTROL_HEIGHT, CONTROL_LABEL_STYLE, textOf, type Style } from '../../../lib/_shared-utils.js'
import { css, LIT, render, takeHost, type Kit, type Props, type State, firstFrame, STR } from '../../../lib/lit-kit.js'
import { VISUALLY_HIDDEN } from '../../../lib/_forms.js'

const INPUT_TOUCH_CSS = '@media (max-width: 640px), (pointer: coarse) { [data-pw-input-touch] { min-height: 44px; } }'
const BLOCK_CSS = INPUT_TOUCH_CSS

/** The affix glyphs foundation's input carries (Lucide paths). */
const INPUT_ICON_PATHS: Record<string, string[]> = {
  search: ['<path d="m21 21-4.34-4.34"/>', '<circle cx="11" cy="11" r="8"/>'],
  check: ['<path d="M20 6 9 17l-5-5"/>'],
  x: ['<path d="M18 6 6 18"/>', '<path d="m6 6 12 12"/>'],
  mail: ['<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/>', '<rect x="2" y="4" width="20" height="16" rx="2"/>'],
  lock: ['<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/>', '<path d="M7 11V7a5 5 0 0 1 10 0v4"/>'],
  eye: ['<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/>', '<circle cx="12" cy="12" r="3"/>'],
  user: ['<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>', '<circle cx="12" cy="7" r="4"/>'],
  phone: ['<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>'],
  calendar: ['<path d="M8 2v4"/>', '<path d="M16 2v4"/>', '<rect width="18" height="18" x="3" y="4" rx="2"/>', '<path d="M3 10h18"/>'],
  bell: ['<path d="M10.268 21a2 2 0 0 0 3.464 0"/>', '<path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>'],
  globe: ['<circle cx="12" cy="12" r="10"/>', '<path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/>', '<path d="M2 12h20"/>'],
}

type FieldEl = HTMLInputElement | HTMLTextAreaElement

interface InputState extends State {
  field?: FieldEl
  fieldCb?: (el: Element | undefined) => void
  /** The defaultValue the field was last given (foundation keyed the field by it). */
  given?: string | undefined
  givenTo?: FieldEl | undefined
  pendingEchoes: string[]
  /** The value last reported (or written): a change event with it is not a change. */
  lastSeen?: string
  ctx: BlockMountContext
  props: Props
}

/** The value page state holds; an unresolved binding is not a value. */
function stateValueOf(p: Props): string | undefined {
  const raw = p['value']
  return raw === undefined || raw === null || (typeof raw === 'string' && raw.includes('{{')) ? undefined : String(raw)
}

const attr = (k: Kit, v: unknown): unknown => (v === undefined || v === null || v === '' ? k.nothing : String(v))

function view(k: Kit, p: Props, ctx: BlockMountContext, st: InputState): unknown {
  const id = ctx.blockId
  const inputType = typeof p['type'] === 'string' ? p['type'] : 'text'
  const isTextarea = inputType === 'textarea'
  const label = textOf(p['label']) || undefined
  const hideLabel = p['hideLabel'] === true
  const fallbackName =
    (typeof p['placeholder'] === 'string' && p['placeholder'].trim()) || (typeof p['name'] === 'string' && p['name'].trim()) || undefined
  const required = p['required'] === true
  const disabled = p['disabled'] === true
  const fieldId = `${id}-field`
  const name = typeof p['name'] === 'string' ? p['name'] : k.nothing
  st.fieldCb ??= (el) => {
    if (el) st.field = el as FieldEl
  }

  // React's onChange: the `input` event, and a `change` that carries a value
  // not yet reported (React's value tracker) — never the same value twice.
  const onInput = (e: Event): void => {
    const target = e.target as FieldEl
    if (target.value === st.lastSeen) return
    st.lastSeen = target.value
    syncPatternMessage(target, st.props)
    const sp = st.props
    const stateKey = typeof sp['stateKey'] === 'string' && sp['stateKey'] ? sp['stateKey'] : undefined
    // also before state holds the key: the first letter's echo may come after the second letter
    if (stateKey) {
      st.pendingEchoes.push(target.value)
      if (st.pendingEchoes.length > 50) st.pendingEchoes.shift()
    }
    st.ctx.emit('input:change', {
      value: target.value,
      inputId: st.ctx.blockId,
      name: sp['name'],
      ...(stateKey ? { action: { type: 'setState', key: stateKey, value: target.value } } : {}),
    })
  }

  if (inputType === 'hidden') {
    return k.html`<div data-pwl="" data-block-id=${id} data-block-type="input" hidden style="display: none"><input ${k.ref(st.fieldCb)} id=${fieldId} type="hidden" name=${name}></div>`
  }

  const affix = (n: unknown): string[] | undefined =>
    !isTextarea && typeof n === 'string' && Object.prototype.hasOwnProperty.call(INPUT_ICON_PATHS, n) ? INPUT_ICON_PATHS[n] : undefined
  // Engine gap: no app icons (`context.icons`) reach a mount block.
  const leading = affix(p['leadingIcon'])
  const trailing = affix(p['trailingIcon'])
  const inputStyle: Style = {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    ...(isTextarea ? { padding: '10px 12px' } : { height: CONTROL_HEIGHT, padding: '0 12px' }),
    ...(leading ? { paddingLeft: '36px' } : {}),
    ...(trailing ? { paddingRight: '36px' } : {}),
    border: `1px solid ${CONTROL_BORDER}`,
    borderRadius: 'var(--pw-border-radius)',
    fontSize: 'var(--pw-font-size-base)',
    fontFamily: 'inherit',
    backgroundColor: 'var(--pw-color-card)',
    color: 'var(--pw-color-text)',
  }
  const affixEl = (paths: string[], side: 'left' | 'right'): unknown =>
    k.html`<span style=${css({ position: 'absolute', top: '50%', transform: 'translateY(-50%)', [side]: '12px', width: '18px', height: '18px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--pw-color-text-muted)', pointerEvents: 'none' })} aria-hidden="true" data-affix=${side === 'left' ? 'leading' : 'trailing'}>${k.icon(paths.join(''), { size: 18, strokeWidth: 2, linecap: 'round', linejoin: 'round' })}</span>`

  const labelEl = label
    ? k.html`<label for=${fieldId} style=${css(hideLabel ? VISUALLY_HIDDEN : CONTROL_LABEL_STYLE)}>${label}${required ? k.html`<span style="color: var(--pw-color-error-ink, var(--pw-color-error))"> *</span>` : k.nothing}</label>`
    : k.nothing
  const ariaLabel = label ? k.nothing : (fallbackName ?? k.nothing)
  const placeholder = typeof p['placeholder'] === 'string' && p['placeholder'] ? p['placeholder'] : k.nothing

  const field = isTextarea
    ? k.html`<textarea ${k.ref(st.fieldCb)} id=${fieldId} name=${name} placeholder=${placeholder} ?required=${required} ?disabled=${disabled} style=${css(inputStyle)} @input=${onInput} @change=${onInput} data-block-type="input" aria-label=${ariaLabel} rows=${String(p['rows'] ?? 4)}></textarea>`
    : k.html`<div style="position: relative; display: block">${leading ? affixEl(leading, 'left') : k.nothing}<input ${k.ref(st.fieldCb)} id=${fieldId} type=${inputType} name=${name} placeholder=${placeholder} ?required=${required} ?disabled=${disabled} style=${css(inputStyle)} @input=${onInput} @change=${onInput} data-block-type="input" data-pw-input-touch="" aria-label=${ariaLabel} minlength=${attr(k, p['minLength'])} maxlength=${attr(k, p['maxLength'])} min=${attr(k, p['min'])} max=${attr(k, p['max'])} step=${attr(k, p['step'])} inputmode=${inputType === 'number' && p['step'] !== undefined && p['step'] !== 1 ? 'decimal' : k.nothing} pattern=${attr(k, p['pattern'])} autocomplete=${autocompleteOf(p) ?? k.nothing}>${trailing ? affixEl(trailing, 'right') : k.nothing}</div>`

  return k.html`<div data-pwl="" id=${id} data-block-id=${id} style=${css({ position: 'relative', opacity: disabled ? 0.5 : undefined, cursor: disabled ? 'not-allowed' : undefined })}>${labelEl}${field}</div>`
}

function autocompleteOf(p: Props): string | undefined {
  const explicit = typeof p['autocomplete'] === 'string' && p['autocomplete'].trim() ? p['autocomplete'].trim() : undefined
  const t = p['type']
  return explicit ?? (t === 'password' ? 'current-password' : t === 'email' ? 'email' : t === 'tel' ? 'tel' : undefined)
}

/** `patternMessage` replaces the browser's pattern sentence (see foundation). */
function syncPatternMessage(el: FieldEl | undefined, p: Props): void {
  const message = typeof p['patternMessage'] === 'string' && p['patternMessage'] ? p['patternMessage'] : undefined
  if (!el || !message || !('setCustomValidity' in el)) return
  el.setCustomValidity('')
  if (el.validity?.patternMismatch) el.setCustomValidity(message)
}

/** What foundation's effects did after each render. */
function settle(st: InputState): void {
  const el = st.field
  if (!el) return
  const p = st.props
  const defaultValue = typeof p['defaultValue'] === 'string' ? p['defaultValue'] : p['defaultValue'] == null ? undefined : String(p['defaultValue'])
  const stateValue = stateValueOf(p)
  // A new element, or a new defaultValue: the field starts again from it
  // (foundation keyed the element by defaultValue).
  if (st.givenTo !== el || st.given !== defaultValue) {
    const first = defaultValue ?? stateValue
    if (first !== undefined) {
      el.defaultValue = first
      el.value = first
    }
    st.given = defaultValue
    st.givenTo = el
    st.pendingEchoes = []
    st.lastSeen = el.value
  } else if (stateValue !== undefined) {
    const echo = st.pendingEchoes.indexOf(stateValue)
    if (echo >= 0) st.pendingEchoes.splice(0, echo + 1)
    else {
      st.pendingEchoes = []
      if (el.value !== stateValue) el.value = stateValue
      st.lastSeen = el.value
    }
  }
  syncPatternMessage(el, p)
  const explicit = typeof p['autocomplete'] === 'string' && p['autocomplete'].trim()
  if (!explicit && p['type'] === 'password' && el instanceof HTMLInputElement) {
    el.autocomplete = el.form?.getAttribute('data-pw-auth') === 'register' ? 'new-password' : 'current-password'
  }
}

/**
 * The first frame: the label and the field. The field's value is written by
 * mount (it stays uncontrolled), so a `defaultValue` shows once it mounts.
 */
export function html(props: Props, ctx: BlockMountContext): string {
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, { redraw: () => {}, pendingEchoes: [], ctx, props }))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  takeHost(el, 'form.input', BLOCK_CSS)
  const st: InputState = { redraw: () => draw(), pendingEchoes: [], ctx, props }
  const draw = (): void => {
    render(view(LIT, st.props, st.ctx, st), el)
    settle(st)
  }
  draw()
  // The enclosing form marks a registering form after its own first draw.
  queueMicrotask(() => settle(st))
  return {
    update(next, nextCtx) {
      const prevValue = stateValueOf(st.props)
      st.props = next
      st.ctx = nextCtx
      render(view(LIT, st.props, st.ctx, st), el)
      // As foundation's effect: the bound value is judged only when it changed.
      const dv = next['defaultValue'] == null ? undefined : String(next['defaultValue'])
      if (stateValueOf(next) === prevValue && st.givenTo === st.field && dv === st.given) {
        syncPatternMessage(st.field, next)
        return
      }
      settle(st)
    },
    unmount() {
      render(LIT.nothing, el)
    },
  }
}
