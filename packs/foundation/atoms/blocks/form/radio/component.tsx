import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { SURFACE_EVENTS } from '@pwfabric/contracts'
import { CONTROL_BORDER, controlLabelStyle, listOf, textOf } from '../../../lib/_shared-utils.js'
import { useSurfaceEvents, useSurfaceId } from '../../../lib/hooks.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export interface RadioOption {
  readonly value: string
  readonly label: string
}

export interface RadioProps {
  readonly name?: string
  readonly label?: string
  /** `{value, label}` items, or data-bound rows read through `optionValueField` / `optionLabelField`. */
  readonly options: readonly Readonly<Record<string, unknown>>[]
  readonly defaultValue?: string
  /**
   * The value page state holds (`"{{state.<stateKey>}}"`). Wins over
   * `defaultValue`. An unresolved binding is ignored.
   */
  readonly value?: string
  readonly required: boolean
  readonly disabled: boolean
  readonly orientation: 'vertical' | 'horizontal'
  /** Text colour for the group label and option labels. Unset: the surface text token. */
  readonly labelColor?: string
  /** Data-bound options: which keys of a row hold the value and the label. */
  readonly optionValueField: string
  readonly optionLabelField: string
  /** State key the value is written to on change. */
  readonly stateKey?: string
}

// ============================================================
// DEFINITION
// ============================================================

export const radioDefinition: BlockDefinition = {
  type: 'radio',
  name: 'Radio',
  category: 'form',
  icon: '◉',
  defaultProps: {
    options: [],
    required: false,
    disabled: false,
    orientation: 'vertical',
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 6, lg: 6 } },
  canHaveChildren: false,
  allowedParents: ['form', 'container'],
}

// ============================================================
// COMPONENT
// ============================================================

/** Each option row is at least 44px tall at phone width or on a coarse pointer (WCAG 2.5.8 / R3). */
const RADIO_ROW_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-radio-row] { min-height: 44px; } }' +
  // The ring is drawn from the theme (a native radio with only accentColor
  // stays a white UA circle on a dark ground). Under forced colours the system
  // control comes back and the drawn dot steps aside.
  ' @media (forced-colors: active) { [data-pw-radio-box] { appearance: auto !important; }' +
  ' [data-pw-radio-mark] { display: none !important; } }'

export const RadioBlock: BlockComponent = ({ props, block }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  // `value` (bound to state) wins over `defaultValue`; an unresolved binding
  // ("{{state.x}}" before it resolves) is not a value.
  const given = (v: unknown): string | undefined =>
    v === undefined || v === null || (typeof v === 'string' && v.includes('{{')) ? undefined : String(v)
  const p = props as unknown as RadioProps
  const propSelected = given(props.value) ?? given(props.defaultValue) ?? ''
  const [selected, setSelected] = React.useState(propSelected)
  const lastPropSelected = React.useRef(propSelected)
  if (lastPropSelected.current !== propSelected) {
    // A bound defaultValue (`{{record.size}}`) resolves after the first
    // render; a changed prop wins over the last click.
    lastPropSelected.current = propSelected
    setSelected(propSelected)
  }
  const labelId = `${block.id}-label`
  const groupLabel = textOf(p.label) || undefined
  const valueField = p.optionValueField
  const labelField = p.optionLabelField
  const options = listOf<Record<string, unknown>>(p.options).map(
    (o) => ({ value: String(o[valueField] ?? ''), label: String(o[labelField] ?? '') })
  )
  const required = p.required
  const disabled = p.disabled
  const name = p.name ?? block.id + '-radio'
  const orientation = p.orientation
  // Themeable label colour; defaults to the surface text token so the legacy
  // behaviour (hardcoded `var(--pw-color-text)`) is preserved when unset.
  const labelColor = (props.labelColor as string) ?? 'var(--pw-color-text)'
  const ringInk = typeof props.labelColor === 'string' && props.labelColor ? props.labelColor : CONTROL_BORDER
  const stateKey = typeof props.stateKey === 'string' && props.stateKey ? props.stateKey : undefined

  const groupStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  }

  // The one label of every form control; the group keeps its own ink.
  const labelStyle: React.CSSProperties = { ...controlLabelStyle('8px'), color: labelColor }

  const optionsStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: orientation === 'horizontal' ? 'row' : 'column',
    gap: orientation === 'horizontal' ? '16px' : '8px',
    flexWrap: 'wrap',
  }

  const optionStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    // Options are answers the visitor reads: body size, like the text around them.
    fontSize: 'var(--pw-font-size-base)',
    color: labelColor,
  }

  return (
    <div
      id={block.id}
      data-block-id={block.id}
      data-block-type="radio"
      style={{
        ...groupStyle,
        opacity: disabled ? 0.5 : undefined,
        cursor: disabled ? 'not-allowed' : undefined,
      ...block.style }}
      role="radiogroup"
      aria-labelledby={groupLabel ? labelId : undefined}
      aria-required={required || undefined}
    >
      {groupLabel && <span id={labelId} style={labelStyle}>{groupLabel}</span>}
      {/* A 44px row on a phone or a touch screen: the whole label is the target. */}
      <style>{RADIO_ROW_CSS}</style>
      <div style={optionsStyle}>
        {options.map((opt) => (
          <label key={opt.value} style={optionStyle} data-pw-radio-row="">
            <span style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
            <input
              type="radio"
              name={name}
              value={opt.value}
              checked={selected === opt.value}
              required={required}
              disabled={disabled}
              data-pw-radio-box=""
              style={{
                display: 'block',
                appearance: 'none',
                boxSizing: 'border-box',
                margin: 0,
                width: '16px',
                height: '16px',
                borderRadius: '50%',
                // The CONTROL edge the text fields use (WCAG 1.4.11), on the
                // card; a set labelColor (a radio on a coloured band) edges the
                // ring in that ink instead. Picked, the ring fills primary.
                border: `1px solid ${selected === opt.value ? 'var(--pw-color-primary)' : ringInk}`,
                backgroundColor: selected === opt.value ? 'var(--pw-color-primary)' : 'var(--pw-color-card)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                // Kept for forced colours, where the system control returns.
                accentColor: 'var(--pw-color-primary)',
              }}
              onChange={() => {
                setSelected(opt.value)
                emit({
                  type: SURFACE_EVENTS.INPUT_CHANGE,
                  surfaceId,
                  blockId: block.id,
                  payload: {
                    value: opt.value,
                    inputId: block.id,
                    name,
                    ...(stateKey ? { action: { type: 'setState', key: stateKey, value: opt.value } } : {}),
                  },
                })
              }}
            />
            {selected === opt.value ? (
              <svg
                data-pw-radio-mark=""
                aria-hidden="true"
                width="100%"
                height="100%"
                viewBox="0 0 16 16"
                fill="var(--pw-color-text-on-primary)"
                style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
              >
                <circle cx="8" cy="8" r="3" />
              </svg>
            ) : null}
            </span>
            {opt.label}
          </label>
        ))}
      </div>
    </div>
  )
}

// This block's width is its content: in a flex row it must not take an equal
// share. Declared here, applied by the runtime (>= 4.3).
// `Object.assign` rather than a property assignment so the pack compiles against
// runtime type versions that predate `BlockComponent.sizing`.
Object.assign(RadioBlock, { sizing: 'intrinsic' })
