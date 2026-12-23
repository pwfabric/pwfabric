import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import { useAppMessage } from '@pwfabric/runtime'
import type { BlockComponent } from '../../../lib/component-types.js'
import { CONTROL_BORDER, HIT_AREA_CSS, ICON_PATHS, PRESS_CSS } from '../../../lib/_shared-utils.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

export type ColorScheme = 'light' | 'dark' | 'system'

export interface ThemeToggleProps {
  /** Offer "System" (follow the device) beside Light and Dark. Default true. */
  readonly showSystem: boolean
  /** Write each choice's word beside its icon. false: icons only, the words stay the accessible names. */
  readonly showLabels: boolean
  /**
   * icon (default): one icon button showing the current choice; a press moves
   * to the next (light → dark → system). segmented: the choices side by side,
   * for a settings page. select: kept so older apps still validate; it draws
   * the icon button.
   */
  readonly variant?: 'icon' | 'segmented' | 'select'
}

// ============================================================
// DEFINITION
// ============================================================

export const themeToggleDefinition: BlockDefinition = {
  type: 'theme-toggle',
  name: 'Theme toggle',
  category: 'control',
  icon: '◐',
  defaultProps: { showSystem: true, showLabels: true },
  defaultLayout: { span: { xs: 4, sm: 4, md: 3, lg: 3 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

/** `context.colorScheme` as one of the three; anything else (an older host: nothing) is `system`. */
export function schemeOf(value: unknown): ColorScheme {
  return value === 'light' || value === 'dark' ? value : 'system'
}

const MOON: readonly string[] = ['<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>']
const CIRCLE: readonly string[] = ['<circle cx="12" cy="12" r="10"/>']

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

/**
 * The icon button: 36px square on a desktop pointer, 44px on a phone or touch
 * screen — it fits a 390px navbar beside the brand and the menu button. Hover
 * and press tint it in its own ink (PRESS_CSS, hover only where a pointer
 * hovers), keyboard focus draws the theme ring. No motion.
 */
const ICON_CSS =
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-scheme-cycle] { width: 44px !important; height: 44px !important; } }'

/**
 * The radios are the real controls (arrow keys move the choice, a screen
 * reader says "radio, 1 of 3"); each label is the visible segment. The focus
 * ring is drawn on the segment of the focused radio.
 */
const TOGGLE_CSS =
  '[data-pw-scheme-option]:has(> input:focus-visible) { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary, #18181b)); outline-offset: 1px; }' +
  '@media (max-width: 640px), (pointer: coarse) { [data-pw-scheme-option] { min-height: 44px; min-width: 44px; } }' +
  // ON A PHONE THE SEGMENTS ARE ICONS. Three worded segments (about 260px)
  // pushed a 390px bar past the screen; the words stay the radios' names.
  '@media (max-width: 640px) { [data-pw-scheme-option] { padding: 6px 8px !important; gap: 0 !important; } [data-pw-scheme-word] { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; } }'

/**
 * Light, dark or the device's choice, for the whole app. It READS the scheme
 * from `context.colorScheme` and WRITES it with `context.setColorScheme`; the
 * host stores it and applies it before the first paint of the next page. The
 * first frame and the hydrating render always say `system` (the build knows
 * no visitor), so this block's first render never depends on the stored
 * choice; the stored one arrives in the update right after.
 */
/**
 * The toggle's edge: a control's edge (3:1 on the ground, WCAG 1.4.11), not the
 * divider colour, which measured 1.46:1 in a warm theme's dark mode.
 */
export const TOGGLE_EDGE = CONTROL_BORDER

/**
 * The scheme opposite to the one a device-following page shows now: read
 * at the press (the device's preference), so the first press always changes
 * what is seen. It moved to Light, which on a light device changed nothing.
 */
function awayFromDevice(): ColorScheme {
  const dark = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  return dark ? 'light' : 'dark'
}

export const ThemeToggleBlock: BlockComponent = ({ props, block, context }) => {
  const p = props as unknown as ThemeToggleProps
  const showSystem = p.showSystem !== false
  const showLabels = p.showLabels !== false
  const current = schemeOf(context?.colorScheme)
  const inert = context?.interactionMode === 'inert'
  // Every word is the app's (manifest messages); the block has none of its own.
  const groupWord = useAppMessage('ui.colorScheme', '')
  const lightWord = useAppMessage('ui.colorScheme.light', '')
  const darkWord = useAppMessage('ui.colorScheme.dark', '')
  const systemWord = useAppMessage('ui.colorScheme.system', '')
  const options: { value: ColorScheme; label: string; icon: readonly string[] }[] = [
    { value: 'light', label: lightWord, icon: ICON_PATHS.sun ?? CIRCLE },
    { value: 'dark', label: darkWord, icon: MOON },
    ...(showSystem ? [{ value: 'system' as const, label: systemWord, icon: ICON_PATHS.monitor ?? CIRCLE }] : []),
  ]
  const choose = (scheme: ColorScheme): void => {
    // In the editor the page's scheme is the editor's: the toggle shows, it does not switch.
    if (inert) return
    context?.setColorScheme?.(scheme)
  }
  const name = `${block.id}-scheme`
  if (p.variant !== 'segmented') {
    // ONE ICON BUTTON. Its icon is the current choice; its name says what it
    // is and what is chosen ("Colour scheme: Dark", in the app's words); a
    // press moves to the next choice. The words are the app's; with none the
    // name is the group word alone.
    // With System left out, a device-following page (the first frame, or a
    // visitor who never chose) shows the device icon and moves to Light.
    const at = options.findIndex((o) => o.value === current)
    const shown = at >= 0 ? options[at]! : { value: 'system' as const, label: systemWord, icon: ICON_PATHS.monitor ?? CIRCLE }
    const next = options[(at + 1) % options.length]!
    const label = [groupWord, shown.label].filter((w) => w.trim() !== '').join(': ')
    return (
      <>
        <style>{HIT_AREA_CSS + PRESS_CSS + ICON_CSS}</style>
        <button
          type="button"
          id={block.id}
          data-block-id={block.id}
          data-block-type="theme-toggle" data-pw-print="hide"
          data-pw-scheme-cycle=""
          data-pw-scheme={current}
          data-pw-press=""
          data-pw-hit=""
          aria-label={label || undefined}
          title={label || undefined}
          onClick={() => choose(at < 0 ? awayFromDevice() : next.value)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flex: '0 0 auto',
            width: '36px',
            height: '36px',
            padding: 0,
            margin: 0,
            boxSizing: 'border-box',
            borderWidth: '1px',
            borderStyle: 'solid',
            borderColor: TOGGLE_EDGE,
            borderRadius: 'var(--pw-border-radius-full, 9999px)',
            backgroundColor: 'transparent',
            color: 'inherit',
            cursor: inert ? 'default' : 'pointer',
            ...block.style,
          }}
        >
          <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: shown.icon.join('') }} />
        </button>
      </>
    )
  }
  return (
    <fieldset
      id={block.id}
      data-block-id={block.id}
      data-block-type="theme-toggle" data-pw-print="hide"
      style={{
        display: 'inline-flex',
        alignItems: 'stretch',
        gap: '2px',
        margin: 0,
        padding: '2px',
        minWidth: 0,
        borderWidth: '1px',
        borderStyle: 'solid',
        borderColor: TOGGLE_EDGE,
        borderRadius: 'var(--pw-border-radius-full, 9999px)',
        backgroundColor: 'var(--pw-color-card)',
        color: 'var(--pw-color-text-on-card, var(--pw-color-text))',
        ...block.style,
      }}
    >
      <style>{TOGGLE_CSS}</style>
      <legend style={VISUALLY_HIDDEN}>{groupWord}</legend>
      {options.map((o) => {
        const checked = current === o.value
        return (
          <label
            key={o.value}
            data-pw-scheme-option=""
            style={{
              position: 'relative',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: showLabels ? '6px 12px' : '6px 8px',
              borderRadius: 'var(--pw-border-radius-full, 9999px)',
              backgroundColor: checked ? 'var(--pw-color-primary)' : 'transparent',
              color: checked ? 'var(--pw-color-text-on-primary)' : 'inherit',
              fontSize: 'var(--pw-font-size-sm)',
              fontWeight: 500,
              cursor: inert ? 'default' : 'pointer',
            }}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={checked}
              onChange={() => choose(o.value)}
              style={VISUALLY_HIDDEN}
            />
            <svg
              width={16}
              height={16}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
              dangerouslySetInnerHTML={{ __html: o.icon.join('') }}
            />
            <span data-pw-scheme-word="" style={showLabels ? undefined : VISUALLY_HIDDEN}>{o.label}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

// This block's width is its content: in a flex row it must not take an equal share.
Object.assign(ThemeToggleBlock, { sizing: 'intrinsic' })
