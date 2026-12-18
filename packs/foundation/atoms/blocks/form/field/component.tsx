import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { CONTROL_LABEL_GAP, CONTROL_LABEL_STYLE, textOf } from '../../../lib/_shared-utils.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export interface FieldProps {
  /** The control's visible name. The app's words: no default. */
  readonly label?: string
  /** Keep the label as the accessible name but do not draw it. */
  readonly hideLabel?: boolean
  /** A line of help under the control. */
  readonly hint?: string
  /** The error under the control; set, the control is marked invalid. */
  readonly error?: string
  /** Draws the required marker and sets aria-required on the control. */
  readonly required?: boolean
}

/**
 * HOW FIELD FINDS ITS CONTROL — the first element inside its children that
 * matches this selector, in document order. A child block Field does not know
 * (a widget, another pack's block) is found the same way: a native field, or an
 * element that carries a form-control role. An element without an id is given
 * `<field id>-control`.
 */
export const FIELD_CONTROL_SELECTOR = [
  'input:not([type="hidden"])',
  'select',
  'textarea',
  '[role="combobox"]',
  '[role="textbox"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="listbox"]',
  '[role="radiogroup"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[contenteditable="true"]',
].join(', ')

/** Elements a `<label for>` can name (HTML "labelable elements"). */
const LABELABLE = 'input, select, textarea, button, meter, output, progress'

// The attributes Field set itself, so it removes only its own.
const OWN_INVALID = 'data-pw-field-invalid'
const OWN_REQUIRED = 'data-pw-field-required'

/** `hideLabel`: off screen, still the accessible name (form.input's). */
const VISUALLY_HIDDEN: React.CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

/** The note under a control: form.form's error line, in muted ink for a hint. */
const NOTE_STYLE: React.CSSProperties = {
  margin: `${CONTROL_LABEL_GAP} 0 0`,
  fontSize: 'var(--pw-font-size-sm, 14px)',
  lineHeight: 1.4,
}
const HINT_STYLE: React.CSSProperties = { ...NOTE_STYLE, color: 'var(--pw-color-text-muted)' }
const ERROR_STYLE: React.CSSProperties = {
  ...NOTE_STYLE,
  color: 'var(--pw-color-error-ink, var(--pw-color-error, #b91c1c))',
}

// ============================================================
// DEFINITION
// ============================================================

export const fieldDefinition: BlockDefinition = {
  type: 'field',
  name: 'Field',
  category: 'form',
  icon: '⊟',
  defaultProps: {
    hideLabel: false,
    required: false,
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 4, lg: 6 } },
  canHaveChildren: true,
  allowedChildTraits: ['form-field'],
}

// ============================================================
// COMPONENT
// ============================================================

/** A word as the app wrote it; an unresolved binding (`{{state.x}}` before state exists) is no word. */
function wordOf(value: unknown): string | undefined {
  const text = textOf(value).trim()
  return text && !text.includes('{{') ? text : undefined
}

function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name)
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value)
  }
}

export const FieldBlock: BlockComponent = ({ props, block, children }) => {
  const p = props as unknown as FieldProps
  const label = wordOf(p.label)
  const hint = wordOf(p.hint)
  const error = wordOf(p.error)
  const required = p.required === true || (p.required as unknown) === 'true'
  const hideLabel = p.hideLabel === true

  const labelId = `${block.id}-label`
  const hintId = `${block.id}-hint`
  const errorId = `${block.id}-error`

  const slotRef = React.useRef<HTMLDivElement | null>(null)
  const controlRef = React.useRef<HTMLElement | null>(null)
  // The id `<label for>` names: set once the control is found (after the first
  // paint — the static HTML cannot know a child's element), and only for a
  // labelable element; any other control is named by aria-labelledby.
  const [forId, setForId] = React.useState<string | undefined>(undefined)

  React.useEffect(() => {
    const slot = slotRef.current
    if (!slot) return undefined
    let previous: HTMLElement | null = null
    const ours = new Set([labelId, hintId, errorId])
    const release = (el: HTMLElement): void => {
      if (el.getAttribute('aria-labelledby') === labelId) el.removeAttribute('aria-labelledby')
      const rest = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t && !ours.has(t))
      setAttr(el, 'aria-describedby', rest.length ? rest.join(' ') : null)
      if (el.hasAttribute(OWN_INVALID)) {
        el.removeAttribute(OWN_INVALID)
        el.removeAttribute('aria-invalid')
      }
      if (el.hasAttribute(OWN_REQUIRED)) {
        el.removeAttribute(OWN_REQUIRED)
        el.removeAttribute('aria-required')
      }
    }
    const wire = (): void => {
      const el = slot.querySelector(FIELD_CONTROL_SELECTOR) as HTMLElement | null
      if (previous && previous !== el) release(previous)
      previous = el
      controlRef.current = el
      if (!el) {
        setForId(undefined)
        return
      }
      if (!el.id) el.id = `${block.id}-control`
      setForId(el.matches(LABELABLE) ? el.id : undefined)
      // The label names the control even when the control names itself by a
      // placeholder (aria-label), which `<label for>` alone would not override.
      if (label) setAttr(el, 'aria-labelledby', labelId)
      else if (el.getAttribute('aria-labelledby') === labelId) el.removeAttribute('aria-labelledby')
      // Merge: another describer (form.form's own error note) keeps its id.
      const others = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t && !ours.has(t))
      const described = [...others, ...(hint ? [hintId] : []), ...(error ? [errorId] : [])]
      setAttr(el, 'aria-describedby', described.length ? described.join(' ') : null)
      if (error) {
        setAttr(el, 'aria-invalid', 'true')
        setAttr(el, OWN_INVALID, '')
      } else if (el.hasAttribute(OWN_INVALID)) {
        el.removeAttribute(OWN_INVALID)
        el.removeAttribute('aria-invalid')
      }
      if (required) {
        setAttr(el, 'aria-required', 'true')
        setAttr(el, OWN_REQUIRED, '')
      } else if (el.hasAttribute(OWN_REQUIRED)) {
        el.removeAttribute(OWN_REQUIRED)
        el.removeAttribute('aria-required')
      }
    }
    wire()
    // The child may draw its control later (data, a remount) or another block
    // may rewrite the links (form.form clears aria-describedby when its own
    // message goes): re-wire on every change. `wire` writes only what differs,
    // so its own writes settle after one pass.
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(wire) : null
    observer?.observe(slot, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-describedby', 'aria-labelledby', 'aria-invalid', 'id', 'role'],
    })
    return () => {
      observer?.disconnect()
      if (previous) release(previous)
    }
  }, [block.id, labelId, hintId, errorId, label, hint, error, required])

  // A control that is not a labelable element does not take focus from its
  // label by itself; the label click does it.
  const focusControl = (): void => {
    if (forId) return
    controlRef.current?.focus?.()
  }

  return (
    <div
      id={block.id}
      data-block-id={block.id}
      data-block-type="field"
      style={{
        // A hidden label is absolutely positioned: it stays inside the field's box.
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        ...block.style,
      }}
    >
      {label && (
        <label id={labelId} htmlFor={forId} onClick={focusControl} style={hideLabel ? VISUALLY_HIDDEN : CONTROL_LABEL_STYLE}>
          {label}
          {required && (
            <span aria-hidden="true" style={{ color: 'var(--pw-color-error-ink, var(--pw-color-error))' }}>
              {' *'}
            </span>
          )}
        </label>
      )}
      <div ref={slotRef} data-pw-field-control="" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {children}
      </div>
      {hint && (
        <p id={hintId} data-pw-field-hint="" style={HINT_STYLE}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} data-pw-field-message="" style={ERROR_STYLE}>
          {error}
        </p>
      )}
    </div>
  )
}
