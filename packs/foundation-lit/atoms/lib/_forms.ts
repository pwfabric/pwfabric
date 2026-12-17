/**
 * The form's payload and validation, copied from foundation's form.form
 * (collectFormValues, fieldMessage, the inline field messages). The one
 * change: the app's words are read through the block's `ctx.word` instead of
 * React's `useAppMessages()` map. See foundation's form/component.tsx for the
 * reasons behind each rule.
 */

/** The app's word for a `ui.*` id, `{placeholders}` filled; '' when the app sets none (ctx.word). */
export type Word = (id: string, vars?: Readonly<Record<string, string | number>>) => string

type Named = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

const NOT_SUBMITTED = new Set(['submit', 'reset', 'button', 'image'])

function isBooleanCheckbox(el: HTMLInputElement): boolean {
  if (el.dataset['pwValueType'] === 'boolean') return true
  const v = el.value
  return v === 'on' || v === 'true'
}

function booleanize(v: unknown): unknown {
  if (v === 'true' || v === 'on') return true
  if (v === 'false') return false
  return v
}

/** Every named, enabled control of the form, as foundation's form collects it. */
export function collectFormValues(form: HTMLFormElement): Record<string, unknown> {
  const groups = new Map<string, Named[]>()
  for (const node of Array.from(form.elements)) {
    const el = node as Named
    const name = (el as { name?: unknown }).name
    if (typeof name !== 'string' || name === '') continue
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue
    if (el.disabled) continue
    if (el instanceof HTMLInputElement && NOT_SUBMITTED.has(el.type)) continue
    const list = groups.get(name)
    if (list) list.push(el)
    else groups.set(name, [el])
  }

  const values: Record<string, unknown> = {}
  for (const [name, els] of groups) {
    const inputs = els.filter((e): e is HTMLInputElement => e instanceof HTMLInputElement)
    const files = inputs.filter((e) => e.type === 'file')
    if (files.length > 0 && files.length === els.length) {
      const picked = files.flatMap((f) => Array.from(f.files ?? []))
      if (picked.length === 0) continue
      values[name] = files.some((f) => f.multiple) || picked.length > 1 ? picked : picked[0]
      continue
    }
    const checkboxes = inputs.filter((e) => e.type === 'checkbox')
    const radios = inputs.filter((e) => e.type === 'radio')
    const multiple = els.some((e) => (e instanceof HTMLSelectElement && e.multiple) || (e as HTMLElement).dataset?.['pwMultiple'] === 'true')

    if (els.length === 1 && checkboxes.length === 1) {
      const cb = checkboxes[0]!
      values[name] = isBooleanCheckbox(cb) ? cb.checked : cb.checked ? cb.value : false
      continue
    }
    if (checkboxes.length === 1 && !multiple && els.every((e) => e === checkboxes[0] || (e instanceof HTMLInputElement && e.type === 'hidden'))) {
      const cb = checkboxes[0]!
      const hidden = els.find((e) => e !== cb) as HTMLInputElement | undefined
      values[name] = cb.checked ? booleanize(cb.value) : booleanize(hidden?.value ?? false)
      continue
    }
    const only = els.length === 1 ? els[0] : undefined
    if (only instanceof HTMLInputElement && only.type === 'hidden' && only.dataset['pwValueType'] === 'boolean') {
      values[name] = booleanize(only.value)
      continue
    }
    if (radios.length === els.length) {
      values[name] = radios.find((r) => r.checked)?.value ?? ''
      continue
    }

    const parts: unknown[] = []
    for (const el of els) {
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        if (el.checked) parts.push(el.value)
      } else if (el instanceof HTMLSelectElement && el.multiple) {
        for (const o of Array.from(el.selectedOptions)) parts.push(o.value)
      } else {
        parts.push(el.value)
      }
    }
    if (multiple || checkboxes.length > 1) values[name] = parts
    else values[name] = parts.length === 1 ? parts[0] : parts.length === 0 ? '' : parts
  }
  return values
}

function isHiddenInForm(el: Element, form: HTMLFormElement): boolean {
  for (let node: Element | null = el; node && node !== form; node = node.parentElement) {
    if ((node as HTMLElement).hidden) return true
    if (node.ownerDocument.defaultView?.getComputedStyle(node).display === 'none') return true
  }
  return false
}

/** The words a visitor knows the field by: its label, else its name. */
export function fieldLabel(el: Field): string {
  const clean = (t: string | null | undefined): string => (t ?? '').replace(/\s*\*\s*$/, '').trim()
  const own = clean(el.labels?.[0]?.textContent)
  if (own) return own
  const aria = clean(el.getAttribute('aria-label'))
  if (aria) return aria
  const blockLabel = clean(el.closest('[data-block-id]')?.querySelector('label')?.textContent)
  if (blockLabel) return blockLabel
  return clean((el as HTMLInputElement).placeholder) || el.name
}

export function invalidFields(form: HTMLFormElement): { visible: Field[]; hidden: Field[] } {
  const visible: Field[] = []
  const hidden: Field[] = []
  for (const el of Array.from(form.elements)) {
    const field = el as Field
    if (!('willValidate' in field) || !field.willValidate || field.validity.valid) continue
    ;(isHiddenInForm(field, form) ? hidden : visible).push(field)
  }
  return { visible, hidden }
}

const FIELD_ERROR = 'data-pw-field-error'

function fieldHost(field: Field, form: HTMLFormElement): HTMLElement {
  // The nearest block root that is not the form; foundation-lit's blocks sit
  // in the engine's host element (data-pw-mount), which carries the block id
  // too, so the block's own root is the one closest to the field.
  const host = field.closest('[data-block-id]') as HTMLElement | null
  return host && host !== form && form.contains(host) ? host : (field.parentElement ?? form)
}

/** The field's message, in the app's words (see foundation's fieldMessage for the ids). */
export function fieldMessage(field: Field, word: Word): string {
  const v = field.validity
  const label = fieldLabel(field)
  const say = (id: string, vars: Record<string, string> = {}): string => word(id, { label, ...vars })
  if (v.valueMissing) {
    if (field instanceof HTMLInputElement && field.type === 'checkbox') return say('ui.form.checkbox')
    if (field instanceof HTMLSelectElement || (field instanceof HTMLInputElement && field.type === 'radio')) return say('ui.form.select')
    if (!v.customError) return say('ui.form.required')
  }
  if (v.customError && field.validationMessage) return field.validationMessage
  if (v.typeMismatch) {
    const type = (field as HTMLInputElement).type
    if (type === 'email') return say('ui.form.email')
    if (type === 'url') return say('ui.form.url')
    return say('ui.form.type')
  }
  if (v.patternMismatch) return say('ui.form.pattern')
  const attr = (name: string): string => field.getAttribute(name) ?? ''
  if (v.tooShort) return say('ui.form.minLength', { minLength: attr('minlength') })
  if (v.tooLong) return say('ui.form.maxLength', { maxLength: attr('maxlength') })
  if (v.rangeUnderflow) return say('ui.form.min', { min: attr('min') })
  if (v.rangeOverflow) return say('ui.form.max', { max: attr('max') })
  if (v.stepMismatch) return say('ui.form.step', { step: attr('step') || '1' })
  if (v.badInput) return say('ui.form.badInput')
  return say('ui.form.required')
}

export function showFieldError(field: Field, form: HTMLFormElement, word: Word): void {
  const host = fieldHost(field, form)
  const id = `${field.id || field.name || 'field'}-error`
  field.setAttribute('aria-invalid', 'true')
  const text = fieldMessage(field, word).trim() || field.validationMessage.trim()
  if (!text) {
    host.querySelector(`[${FIELD_ERROR}]`)?.remove()
    field.removeAttribute('aria-describedby')
    return
  }
  let note = host.querySelector(`[${FIELD_ERROR}]`) as HTMLElement | null
  if (!note) {
    note = document.createElement('p')
    note.setAttribute(FIELD_ERROR, '')
    note.style.cssText =
      'margin:6px 0 0;color:var(--pw-color-error-ink, var(--pw-color-error, #b91c1c));font-size:var(--pw-font-size-sm, 14px);line-height:1.4'
    host.appendChild(note)
  }
  note.id = id
  note.textContent = text
  field.setAttribute('aria-describedby', id)
}

export function clearFieldError(field: Field, form: HTMLFormElement): void {
  if (field.getAttribute('aria-invalid') !== 'true') return
  fieldHost(field, form).querySelector(`[${FIELD_ERROR}]`)?.remove()
  field.removeAttribute('aria-invalid')
  field.removeAttribute('aria-describedby')
}

export function clearAllFieldErrors(form: HTMLFormElement): void {
  form.querySelectorAll(`[${FIELD_ERROR}]`).forEach((n) => n.remove())
  form.querySelectorAll('[aria-invalid="true"]').forEach((n) => {
    n.removeAttribute('aria-invalid')
    n.removeAttribute('aria-describedby')
  })
}

/** `hideLabel`: off screen, still the accessible name. */
export const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const
