/**
 * form.form, drawn with Lit (foundation's form: same props, look, payload,
 * validation and events). Its fields are the engine's child blocks, drawn
 * into a box inside the <form> (`display: contents`, so they are the form's
 * flex items as in foundation). See foundation's component.tsx for the
 * reasons behind each rule; the comments here say only what differs.
 *
 * Differences forced by the mount context (engine gaps):
 * - `form:submit` goes through `ctx.emit`, which reaches the renderer's
 *   onEvent (actions, behaviours) but NOT the surface event bus, where the
 *   form→entity bridge listens: a form wired by `platform/entities`
 *   formBindings writes nothing.
 * - the secondary control's press is sent from the form's own id: `ctx.emit`
 *   cannot name `<id>-secondary` as foundation's did. Its `secondaryAction`
 *   still runs (payload.action).
 * - no `block.style` (layer-4 overrides).
 */
import type { BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import { cssUnit, PRESS_CSS, safeHref, turkishSoftHyphens, type CSSUnit, type Style } from '../../../lib/_shared-utils.js'
import { childSlot, css, LIT, render, takeHost, type Kit, type Props, type State, firstFrame, STR } from '../../../lib/lit-kit.js'
import { clearAllFieldErrors, clearFieldError, collectFormValues, fieldLabel, fieldMessage, invalidFields, showFieldError } from '../../../lib/_forms.js'

export { collectFormValues, fieldMessage } from '../../../lib/_forms.js'

const BLOCK_CSS =
  PRESS_CSS +
  ' @keyframes pw-form-submit-spin{to{transform:rotate(360deg)}}' +
  ' @media (max-width: 640px), (pointer: coarse) { [data-pw-submit="small"] { min-height: 44px; } }'

/** The submit button beside its usual size (medium, no entry): see foundation's SUBMIT_SIZES. */
const SUBMIT_SIZES: Record<string, Style> = {
  small: { minHeight: undefined, padding: '6px 12px', fontSize: 'var(--pw-font-size-sm)' },
  large: { minHeight: '56px', padding: '12px 24px', fontSize: 'var(--pw-font-size-base)' },
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

interface FormState extends State {
  missing: readonly string[]
  inFlight: boolean
  sawLoading: boolean
  lastReset: boolean
  form?: HTMLFormElement
  formCb?: (el: Element | undefined) => void
  ctx: BlockMountContext
  props: Props
}

const flag = (v: unknown): boolean => v === true || v === 'true'

const WRAP_LABEL: Style = { maxWidth: '100%', minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'center' }

function submit(e: Event, st: FormState): void {
  e.preventDefault()
  const p = st.props
  const ctx = st.ctx
  const submitting = flag(p['submittingWhen'])
  if (submitting || st.inFlight) return
  const form = e.currentTarget as HTMLFormElement
  const { visible, hidden } = invalidFields(form)
  clearAllFieldErrors(form)
  if (visible.length > 0) {
    st.missing = []
    for (const field of visible) showFieldError(field, form, ctx.word)
    st.redraw()
    visible[0]?.focus()
    return
  }
  if (hidden.length > 0) {
    // With no word of the app's: the field's label and its message side by side, never an empty alert.
    st.missing = hidden.map((f) => {
      const label = fieldLabel(f)
      const message = fieldMessage(f, ctx.word).trim() || f.validationMessage.trim()
      return ctx.word('ui.form.hidden', { label, message }).trim() || [label, message].filter(Boolean).join(': ')
    })
    st.redraw()
    return
  }
  if (st.missing.length > 0) {
    st.missing = []
    st.redraw()
  }
  st.inFlight = true
  window.setTimeout(() => {
    if (!st.sawLoading) st.inFlight = false
  }, 600)
  window.setTimeout(() => {
    st.inFlight = false
    st.sawLoading = false
  }, 8000)
  const values = collectFormValues(form)
  ctx.emit('form:submit', {
    values,
    formId: ctx.blockId,
    timestamp: Date.now(),
    ...(p['onSubmitAction'] !== undefined ? { action: p['onSubmitAction'] } : {}),
  })
}

function clearValid(e: Event): void {
  const t = e.target as unknown as Field
  if (t && 'validity' in t && t.validity.valid) clearFieldError(t, e.currentTarget as HTMLFormElement)
}

function view(k: Kit, p: Props, ctx: BlockMountContext, st: FormState): unknown {
  const id = ctx.blockId
  const submitType = (p['onSubmitAction'] as { type?: unknown } | undefined)?.type
  const authIntent = submitType === 'auth:register' ? 'register' : submitType === 'auth:signIn' ? 'sign-in' : undefined
  const submitting = flag(p['submittingWhen'])
  const sh = p['showSubmit']
  const submitHidden = sh === false || sh === 'false' || sh === '' || sh === 0
  const submitLabel = typeof p['submitLabel'] === 'string' ? p['submitLabel'].trim() : ''
  const resetLabel = typeof p['resetLabel'] === 'string' ? p['resetLabel'].trim() : ''

  const style: Style = { display: 'flex', flexDirection: 'column', gap: cssUnit(p['gap'] as CSSUnit) ?? '16px' }
  const submitStyle: Style = {
    minHeight: '44px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 20px',
    width: p['submitFullWidth'] === true ? '100%' : undefined,
    backgroundColor: 'var(--pw-color-primary)', color: 'var(--pw-color-text-on-primary)', border: 'none',
    boxShadow: 'var(--pw-shadow-button, none)',
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))', cursor: submitting ? 'wait' : 'pointer',
    opacity: submitting ? 0.65 : undefined, fontWeight: 'var(--pw-font-weight-heading, 600)', fontFamily: 'inherit',
    fontSize: 'inherit', justifyContent: 'center', ...WRAP_LABEL,
    ...SUBMIT_SIZES[String(p['submitSize'])],
  }
  const resetStyle: Style = {
    minHeight: '44px', boxSizing: 'border-box', padding: '10px 20px', backgroundColor: 'transparent',
    color: 'var(--pw-color-text-muted)', border: '1px solid var(--pw-color-border)',
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))', cursor: 'pointer',
    fontWeight: 'var(--pw-font-weight-heading, 600)', fontFamily: 'inherit', fontSize: 'inherit', ...WRAP_LABEL,
  }
  const secondaryStyle: Style = {
    minHeight: '44px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', padding: '10px 20px',
    backgroundColor: 'transparent', color: 'var(--pw-color-text)',
    border: '1px solid var(--pw-color-control-border, var(--pw-color-border))',
    borderRadius: 'var(--pw-button-radius, var(--pw-border-radius))', cursor: 'pointer',
    fontWeight: 'var(--pw-font-weight-heading, 600)', fontFamily: 'inherit', fontSize: 'inherit',
    textDecoration: 'none', justifyContent: 'center', ...WRAP_LABEL,
  }

  const secondaryLabel = typeof p['secondaryLabel'] === 'string' ? p['secondaryLabel'].trim() : ''
  const secondaryHref = (() => {
    const h = safeHref(typeof p['secondaryHref'] === 'string' && p['secondaryHref'].trim() !== '' ? p['secondaryHref'] : undefined)
    return h === '#' ? undefined : h
  })()
  const sa = p['secondaryAction']
  const secondaryAction = sa && typeof sa === 'object' && !Array.isArray(sa) ? sa : undefined
  const secondaryId = `${id}-secondary`
  // Engine gap: sent from the form's id (ctx.emit cannot name `<id>-secondary`).
  const pressSecondary = (): void => ctx.emit('block:click', secondaryAction ? { action: secondaryAction } : undefined)
  const shownSecondary = turkishSoftHyphens(secondaryLabel, ctx.locale)
  const secondaryEl =
    secondaryLabel === ''
      ? undefined
      : secondaryHref
        ? k.html`<a id=${secondaryId} href=${secondaryHref} style=${css(secondaryStyle)} @click=${(e: Event) => {
            if (!ctx.interactive) {
              e.preventDefault()
              ctx.emit('block:click', { href: secondaryHref })
            }
          }}>${shownSecondary}</a>`
        : k.html`<button data-pw-press="" id=${secondaryId} type="button" style=${css(secondaryStyle)} ?disabled=${submitting} @click=${pressSecondary}>${shownSecondary}</button>`

  const row: Style = { display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '8px' }
  const submitEl =
    submitLabel === ''
      ? k.html`<input data-pw-press="sink" data-pw-submit=${String(p['submitSize'])} type="submit" ?disabled=${submitting} aria-busy=${submitting ? 'true' : k.nothing} style=${css(submitStyle)}>`
      : k.html`<button data-pw-press="sink" data-pw-submit=${String(p['submitSize'])} type="submit" ?disabled=${submitting} aria-busy=${submitting ? 'true' : k.nothing} style=${css(submitStyle)}>${
          submitting
            ? k.html`<span aria-hidden="true" style="width: 14px; height: 14px; border-radius: 50%; border: 2px solid color-mix(in srgb, currentColor 35%, transparent); border-top-color: currentColor; animation: pw-form-submit-spin 0.8s linear infinite"></span>`
            : k.nothing
        }${turkishSoftHyphens(submitLabel, ctx.locale)}</button>`
  const resetEl = p['showReset'] === true
    ? resetLabel === ''
      ? k.html`<input type="reset" style=${css(resetStyle)}>`
      : k.html`<button data-pw-press="" type="reset" style=${css(resetStyle)}>${turkishSoftHyphens(resetLabel, ctx.locale)}</button>`
    : k.nothing

  const buttons = submitHidden
    ? secondaryEl
      ? k.html`<div style=${css(row)}>${secondaryEl}</div>`
      : k.nothing
    : k.html`<div style=${css(row)}>${secondaryEl ?? k.nothing}${submitEl}${resetEl}</div>`

  const missing = st.missing
  const alert =
    missing.length > 0
      ? k.html`<div role="alert" style=${css({ padding: '10px 12px', border: '1px solid var(--pw-color-error)', borderRadius: 'var(--pw-border-radius)', color: 'var(--pw-color-error-ink, var(--pw-color-error))', fontSize: 'var(--pw-font-size-sm)' })}>${
          missing.length === 1 ? missing[0] : k.html`<ul style="margin: 0; padding-left: 18px">${missing.map((m) => k.html`<li>${m}</li>`)}</ul>`
        }</div>`
      : k.nothing

  st.formCb ??= (el) => {
    if (el) st.form = el as HTMLFormElement
  }
  const action = typeof p['action'] === 'string' && p['action'] ? p['action'] : k.nothing
  return k.html`<form data-pwl="" ${k.ref(st.formCb)} id=${id} data-block-id=${id} action=${action} method=${String(p['method'] ?? 'POST')} style=${css(style)} @submit=${(e: Event) => submit(e, st)} @input=${clearValid} @change=${clearValid} novalidate data-block-type="form" data-pw-auth=${authIntent ?? k.nothing}><div data-pw-form-fields="" style="display: contents" ${childSlot(k, ctx, st)}></div>${alert}${buttons}</form>`
}

/**
 * The first frame: the form, its place for the fields (the engine puts their
 * markup there) and its buttons, as mount draws them before any submit.
 */
export function html(props: Props, ctx: BlockMountContext): string {
  const st: FormState = { redraw: () => {}, missing: [], inFlight: false, sawLoading: false, lastReset: flag(props['resetWhen']), ctx, props }
  return firstFrame(BLOCK_CSS, view(STR, props, ctx, st))
}

export function mount(el: HTMLElement, props: Props, ctx: BlockMountContext): MountedBlock {
  takeHost(el, 'form.form', BLOCK_CSS)
  const st: FormState = {
    redraw: () => draw(),
    missing: [],
    inFlight: false,
    sawLoading: false,
    lastReset: flag(props['resetWhen']),
    ctx,
    props,
  }
  const draw = (): void => {
    render(view(LIT, st.props, st.ctx, st), el)
  }
  /** What foundation's effects did after a render: the reset edge and the in-flight release. */
  const settle = (): void => {
    const reset = flag(st.props['resetWhen'])
    if (reset && !st.lastReset && st.form) {
      st.form.reset()
      clearAllFieldErrors(st.form)
      if (st.missing.length > 0) {
        st.missing = []
        draw()
      }
    }
    st.lastReset = reset
    if (flag(st.props['submittingWhen'])) st.sawLoading = true
    else if (st.sawLoading) {
      st.inFlight = false
      st.sawLoading = false
    }
  }
  draw()
  settle()
  return {
    update(next, nextCtx) {
      st.props = next
      st.ctx = nextCtx
      draw()
      settle()
    },
    unmount() {
      render(LIT.nothing, el)
    },
  }
}
