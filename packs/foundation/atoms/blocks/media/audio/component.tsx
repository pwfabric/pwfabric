import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { safeRenderValue, textOf } from '../../../lib/_shared-utils.js'

// ============================================================
// SCHEMA
// ============================================================

/**
 * The keyboard focus ring is the THEME's ring (--pw-focus-ring-*): the
 * browser's own outline on the native player is faint on a dark theme.
 */
const AUDIO_FOCUS_CSS =
  '[data-pw-audio] > audio:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary));' +
  ' outline-offset: var(--pw-focus-ring-offset, 2px); }'

// Props — declared in manifest.json, applied by the runtime.
export interface AudioProps {
  readonly src: string
  readonly controls: boolean
  readonly autoplay: boolean
  readonly loop: boolean
  readonly muted: boolean
  /**
   * How much the browser loads before play: `metadata` (the default: length
   * and format), `none` (nothing until play) or `auto`.
   */
  readonly preload: 'none' | 'metadata' | 'auto'
  /** The player's accessible name ("Episode 12: the harbour, 34 minutes"). */
  readonly label?: string
  /** A line under the player (a credit, a transcript link text). */
  readonly caption?: string
  /** Said when `src` is empty (nothing otherwise: an empty player draws nothing in a published app). */
  readonly missingLabel?: string
}

/**
 * Whether an address may be handed to the audio element: an http(s) URL, a
 * `blob:` address (a file the app fetched itself) or an own path (relative or
 * root-relative). Any other scheme (javascript:, data:, file: ...) is never
 * played.
 */
export function playableAudioSource(value: string): string | undefined {
  const t = value.trim()
  if (!t) return undefined
  if (/^blob:/i.test(t)) return t
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t)
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined
    } catch {
      return undefined
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//')) return undefined
  return t
}

// ============================================================
// DEFINITION
// ============================================================

export const audioDefinition: BlockDefinition = {
  type: 'audio',
  name: 'Audio',
  category: 'media',
  icon: '♪',
  defaultProps: {
    src: '',
    controls: true,
    autoplay: false,
    loop: false,
    muted: false,
    preload: 'metadata',
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

export const AudioBlock: BlockComponent = ({ props, block, context }) => {
  const p = props as unknown as AudioProps
  const inert = context?.interactionMode === 'inert'
  const src = playableAudioSource(textOf(p.src))
  const preload = p.preload === 'none' || p.preload === 'auto' ? p.preload : 'metadata'
  const label = textOf(p.label).trim() || undefined
  const caption = textOf(p.caption).trim()
  const missingLabel = textOf(p.missingLabel).trim()
  // A player without controls cannot be started by the visitor; it only makes
  // sense with autoplay, which browsers refuse with sound: autoplay implies muted.
  const muted = p.autoplay || p.muted

  // No source and nothing to say: nothing is drawn. A source with a refused
  // scheme is never handed to the element either.
  if (!src && !missingLabel) return null

  return (
    <div
      id={block.id}
      data-block-id={block.id}
      data-block-type="audio"
      data-pw-audio=""
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', minWidth: 0, ...(block.style as React.CSSProperties) }}
    >
      {src ? (
        <>
          <style>{AUDIO_FOCUS_CSS}</style>
          <audio
            src={src}
            controls={p.controls}
            autoPlay={p.autoplay && !inert}
            loop={p.loop}
            muted={muted}
            preload={preload}
            aria-label={label}
            style={{ display: 'block', width: '100%', minHeight: '44px' }}
          />
        </>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            minHeight: '44px',
            padding: '0 16px',
            borderRadius: 'var(--pw-border-radius-sm)',
            backgroundColor: 'var(--pw-color-surface-muted, color-mix(in srgb, var(--pw-color-card) 94%, var(--pw-color-text)))',
            color: 'var(--pw-color-text-muted)',
            fontSize: 'var(--pw-font-size-sm)',
          }}
        >
          {missingLabel}
        </div>
      )}
      {caption ? (
        <p style={{ margin: 0, fontSize: 'var(--pw-font-size-xs)', color: 'var(--pw-color-text-muted)' }}>{safeRenderValue(caption)}</p>
      ) : null}
    </div>
  )
}

// A player fills the line it is given (like a progress bar): the renderer's
// wrapper fills the line, so a centred column cannot collapse it.
Object.assign(AudioBlock, { sizing: 'fill' as const })
