import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { MEDIA_LETTERBOX, safeRenderValue, textOf } from '../../../lib/_shared-utils.js'

// ============================================================
// SCHEMA
// ============================================================

/**
 * The keyboard focus ring is the THEME's ring (--pw-focus-ring-*), drawn on the
 * frame around the video, on the page ground it is contrast-checked against.
 * The browser's own outline sat inside the frame's overflow:hidden and was
 * clipped, and on a dark theme nothing showed at all. Without :has() the ring
 * is drawn inset on the video itself.
 */
const VIDEO_FOCUS_CSS =
  '[data-pw-video-frame] > video:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary, #18181b));' +
  ' outline-offset: calc(-1 * var(--pw-focus-ring-width, 2px)); }' +
  ' @supports selector(:has(*)) { [data-pw-video-frame]:has(> video:focus-visible) {' +
  ' outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary, #18181b));' +
  ' outline-offset: var(--pw-focus-ring-offset, 2px); } [data-pw-video-frame] > video:focus-visible { outline: none; } }'

// Props — declared in manifest.json, applied by the runtime.
export interface VideoProps {
  readonly src: string
  readonly autoplay: boolean
  readonly controls: boolean
  readonly loop: boolean
  readonly muted: boolean
  readonly poster?: string
  // CSS aspect-ratio. Accepts the legacy colon presets ('16:9'|'4:3'|'1:1') AND
  // any CSS aspect-ratio string ('16/9', '4/3', '1/1', '21/9', '3/2') or a number.
  // Colon forms are normalised to the CSS `/` form for the native aspect-ratio.
  readonly aspectRatio: number | string
  readonly caption?: string
  /**
   * How much the browser loads before play: `metadata` (the default: size,
   * length and first frame), `none` (nothing until play) or `auto`.
   */
  readonly preload: 'none' | 'metadata' | 'auto'
  /** The video's accessible name ("Product tour, 2 minutes"). */
  readonly label?: string
  /** Said when `src` is empty (nothing otherwise: an empty video draws nothing in a published app). */
  readonly missingLabel?: string
  /** Text of the link drawn when `src` is a page (YouTube, Vimeo, Microsoft Stream, Teams) and not a media file. */
  readonly openLabel?: string
}

const MEDIA_FILE = /\.(mp4|m4v|webm|ogv|ogg|mov)$/i

export type VideoSource =
  | { readonly kind: 'play'; readonly href: string }
  | { readonly kind: 'page'; readonly href: string }
  | { readonly kind: 'none' }

/**
 * What an address is to this block. A `blob:` address (a file the app fetched
 * with the visitor's token) and a direct media file play in the video element,
 * as does an own path (relative or root-relative). An http(s) address that is
 * not a media file (a YouTube, Vimeo, Microsoft Stream or Teams page) is a
 * page: a link that opens it. Any other scheme (javascript:, data:, file: ...)
 * is nothing: never given to the video element, never made a link.
 */
export function classifyVideoSource(value: string): VideoSource {
  const t = value.trim()
  if (!t) return { kind: 'none' }
  if (/^blob:/i.test(t)) return { kind: 'play', href: t }
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'none' }
      return MEDIA_FILE.test(u.pathname) ? { kind: 'play', href: t } : { kind: 'page', href: u.href }
    } catch {
      return { kind: 'none' }
    }
  }
  // own paths: no scheme and not protocol-relative
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//')) return { kind: 'none' }
  return { kind: 'play', href: t }
}

const VIDEO_OPEN_CSS =
  '[data-pw-video-open] { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: var(--pw-border-radius, 6px);' +
  ' background: var(--pw-color-primary); color: var(--pw-color-text-on-primary, #fff); font-weight: var(--pw-font-weight-heading, 600); font-size: var(--pw-font-size-sm); text-decoration: none; }' +
  ' [data-pw-video-open]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid var(--pw-focus-ring-color, var(--pw-color-primary)); outline-offset: var(--pw-focus-ring-offset, 2px); }'

// ============================================================
// DEFINITION
// ============================================================

export const videoDefinition: BlockDefinition = {
  type: 'video',
  name: 'Video',
  category: 'media',
  icon: '▶',
  defaultProps: {
    src: '',
    controls: true,
    autoplay: false,
    loop: false,
    muted: false,
    aspectRatio: '16/9',
    preload: 'metadata',
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

export const VideoBlock: BlockComponent = ({ props, block, context }) => {
  const p = props as unknown as VideoProps
  const src = textOf(p.src).trim()
  const inert = context?.interactionMode === 'inert'
  // Browsers refuse to autoplay a video with sound, so `autoplay` without
  // `muted` never started. Autoplay implies muted.
  const autoplay = p.autoplay
  const muted = autoplay || p.muted
  // Normalise the ratio to the native CSS aspect-ratio form. Legacy colon presets
  // ('16:9') and any custom string ('21/9', '3/2') or number all map to `/`.
  const rawAspect = String(p.aspectRatio)
  const aspectRatio = rawAspect.includes(':') ? rawAspect.replace(':', '/') : rawAspect
  const preload = p.preload === 'none' || p.preload === 'auto' ? p.preload : 'metadata'
  const label = textOf(p.label).trim() || undefined
  const source = classifyVideoSource(src)
  const missingLabel = textOf(p.missingLabel).trim()
  const openLabel = textOf(p.openLabel).trim()

  const wrapperStyle: React.CSSProperties = {
    position: 'relative',
    width: '100%',
    aspectRatio,
    backgroundColor: MEDIA_LETTERBOX,
    borderRadius: 'var(--pw-border-radius-sm)',
    overflow: 'hidden',
  }

  const videoStyle: React.CSSProperties = {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    objectFit: 'contain',
  }

  // No source: nothing in the published app. The stand-in is an editor
  // affordance — "▶ Video placeholder" reached visitors.
  if (!src && !inert && !missingLabel) return null

  return (
    <div id={block.id} data-block-id={block.id} style={block.style as React.CSSProperties} data-block-type="video">
      {source.kind === 'play' ? <style>{VIDEO_FOCUS_CSS}</style> : source.kind === 'page' ? <style>{VIDEO_OPEN_CSS}</style> : null}
      <div style={wrapperStyle} data-pw-video-frame="">
        {source.kind === 'play' ? (
          <video
            src={source.href}
            style={videoStyle}
            controls={p.controls}
            autoPlay={autoplay}
            loop={p.loop}
            muted={muted}
            playsInline={autoplay || undefined}
            poster={typeof p.poster === 'string' ? p.poster : undefined}
            preload={preload}
            aria-label={label}
          />
        ) : source.kind === 'page' ? (
          <div
            style={{
              ...videoStyle,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--pw-color-surface-muted, color-mix(in srgb, var(--pw-color-card) 94%, var(--pw-color-text)))',
              backgroundImage: typeof p.poster === 'string' && /^(https?:\/\/|blob:|\/|\.?\/?pwpack\/)/i.test(p.poster.trim()) ? `url("${encodeURI(p.poster.trim())}")` : undefined,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
            role={label ? 'group' : undefined}
            aria-label={label}
          >
            <a data-pw-video-open="" href={source.href} target="_blank" rel="noopener noreferrer">
              <span aria-hidden="true">▶</span>
              {openLabel || source.href}
            </a>
          </div>
        ) : src ? (
          // An address that is neither a file nor a web page (javascript:, data: ...): nothing to play, nothing to click.
          <div style={{ ...videoStyle }} aria-hidden="true" />
        ) : !inert && missingLabel ? (
          <div
            style={{
              ...videoStyle,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--pw-color-surface-muted, color-mix(in srgb, var(--pw-color-card) 94%, var(--pw-color-text)))',
              color: 'var(--pw-color-text-muted, #71717a)',
              fontSize: 'var(--pw-font-size-sm)',
              padding: '16px',
              textAlign: 'center',
            }}
          >
            {missingLabel}
          </div>
        ) : (
          <div
            style={{
              ...videoStyle,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              // The placeholder FILL is UI, not letterbox: it follows the theme.
              backgroundColor: 'var(--pw-color-surface-muted, color-mix(in srgb, var(--pw-color-card) 94%, var(--pw-color-text)))',
              color: 'var(--pw-color-text-muted, #71717a)',
              fontSize: 'var(--pw-font-size-sm)',
            }}
          >
            ▶ Video placeholder
          </div>
        )}
      </div>
      {!!p.caption && (
        <p
          style={{
            fontSize: 'var(--pw-font-size-xs)',
            color: 'color-mix(in srgb, var(--pw-color-text, #09090b) 75%, transparent)',
            textAlign: 'center',
            marginTop: '8px',
          }}
        >
          {safeRenderValue(p.caption)}

        </p>
      )}
    </div>
  )
}
