import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { cssUnit, gradientOf, type CSSUnit, type Gradient } from '../../../lib/_shared-utils.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/** A themeable gradient (shared with layout/container). */
export type SectionGradient = Gradient

export interface SectionProps {
  /**
   * Asymmetric padding; numbers → px. Unset → the theme's fluid section
   * tokens. `padding` is a uniform alias for both axes.
   */
  readonly paddingY?: number | string
  readonly paddingX?: number | string
  readonly padding?: number | string
  readonly gap: number
  readonly backgroundColor?: string
  /** A CSS gradient string, or a themeable gradient object. */
  readonly backgroundGradient?: string | Gradient
  /** Frosted-glass blur for the band: sm/md/lg → blur(4px|10px|20px). */
  readonly backdropBlur?: 'none' | 'sm' | 'md' | 'lg'
  readonly textAlign?: 'start' | 'left' | 'center' | 'right' | 'end'
  readonly maxWidth?: number | string
  readonly minHeight?: number | string
  /** CSS aspect-ratio ('16/9', '4/3', or a number). */
  readonly aspectRatio?: number | string
  /** The landmark this band IS: `header`, `main`, `footer` or `aside`. Unset: a <section>. */
  readonly landmark?: 'header' | 'main' | 'footer' | 'aside'
}

/**
 * ONE GAP BETWEEN TWO PLAIN BANDS, NOT TWO. Two unpainted sections in a row
 * each kept the theme's section padding, so the space between them was twice
 * it: 256px at 1440 with a padding of clamp(5rem, 10vw, 8rem). A
 * plain band that follows another plain band, on the theme's padding (no
 * paddingY of its own), drops its top padding: the gap is the band rhythm once.
 * A painted band keeps its padding (it is inside its colour), and so does a
 * band whose page set paddingY. The renderer wraps each block, so the rule
 * looks through the wrappers too; !important because the padding is inline.
 */
export const SECTION_RHYTHM_CSS =
  ':where([data-block-wrapper]:has(> [data-pw-band="flow"], > [data-pw-band="plain"]) + [data-block-wrapper] > [data-pw-band="flow"]),' +
  ':where([data-pw-band="flow"] + [data-pw-band="flow"], [data-pw-band="plain"] + [data-pw-band="flow"]) { padding-block-start: 0 !important; }'

// ============================================================
// DEFINITION
// ============================================================

export const sectionDefinition: BlockDefinition = {
  type: 'section',
  name: 'Section',
  category: 'layout',
  icon: '▬',
  defaultProps: {
    // padding intentionally omitted → sections default to the theme's fluid
    // section tokens (responsive). Authors/composer set paddingY/paddingX/padding
    // to override. gap is the inner child rhythm.
    gap: 16,
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: true,
}

// ============================================================
// COMPONENT
// ============================================================

export const SectionBlock: BlockComponent = ({ props, children, block }) => {
  // Outer wrapper is always full-bleed: its backgroundColor spans the full
  // window width. maxWidth is applied to the INNER wrapper only, so a colored
  // section keeps a full-width background while its content sits in a centered
  // max-width column. textAlign defaults to 'start' — the left edge in a
  // left-to-right page, the right one in Arabic or Hebrew (it inline-inherits to all
  // descendants); heroes/CTAs opt into centering explicitly.
  // Vertical/horizontal padding: explicit paddingY/paddingX win, else the uniform
  // `padding` alias, else the theme's fluid section tokens. The CSS var carries an
  // inline clamp() fallback so the fluid padding renders even if the theme/runtime
  // hasn't set the var (older runtime, themeless render) — and it keeps the token
  // self-defining (no "undefined --pw-* without fallback" lint hit).
  const ownPadY = cssUnit((props.paddingY ?? props.padding) as CSSUnit)
  const padY = ownPadY ?? 'var(--pw-space-section-y)'
  // One left edge per page: a shell's content column is already inset and sets
  // `--pw-section-inset: 0px`, so a plain section inside it adds no second
  // inset (headings sat at 40px while lists sat at 16px). A section that paints
  // a background keeps its inset — its text must not touch its own edge.
  const own = (block.style ?? {}) as Record<string, unknown>
  // Only a gradient with both stops is one (a binding can resolve to anything).
  const gradient = gradientOf(props.backgroundGradient)
  const painted = Boolean(gradient) ||
    (typeof props.backgroundColor === 'string' && props.backgroundColor !== '' && props.backgroundColor !== 'transparent') ||
    Boolean(own.background || own.backgroundColor || own.backgroundImage || own.border || own.borderLeft)
  const padX = cssUnit((props.paddingX ?? props.padding) as CSSUnit) ??
    (painted ? 'var(--pw-space-section-x)' : 'var(--pw-section-inset, var(--pw-space-section-x))')
  // backdrop-blur presets (mirrors card's glass blur). 'none'/unset → no blur.
  const blurMap: Record<string, string> = { sm: 'blur(4px)', md: 'blur(10px)', lg: 'blur(20px)' }
  const backdropBlur = blurMap[(props.backdropBlur as string) ?? '']
  const band = painted ? 'painted' : ownPadY ? 'plain' : 'flow'
  const style: React.CSSProperties = {
    width: '100%',
    // width:100% plus inline padding overflowed the page wherever no global
    // box-sizing reset applies: the padding stays inside the width.
    boxSizing: 'border-box',
    paddingBlock: padY,
    paddingInline: padX,
    backgroundColor: (props.backgroundColor as string) ?? 'transparent',
    ...(gradient ? { backgroundImage: gradient } : {}),
    ...(backdropBlur ? { backdropFilter: backdropBlur, WebkitBackdropFilter: backdropBlur } : {}),
    textAlign: (props.textAlign as React.CSSProperties['textAlign']) ?? 'start',
    ...(props.minHeight ? { minHeight: cssUnit(props.minHeight as CSSUnit) } : {}),
    ...(props.aspectRatio != null ? { aspectRatio: String(props.aspectRatio) } : {}),
    ...block.style,
  }
  const innerStyle: React.CSSProperties = {
    boxSizing: 'border-box',
    maxWidth: cssUnit(props.maxWidth as CSSUnit) ?? 'var(--pw-layout-container-max-width)',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: cssUnit((props as unknown as SectionProps).gap),
  }
  const landmark = props.landmark as string | undefined
  const Tag = (landmark === 'header' || landmark === 'main' || landmark === 'footer' || landmark === 'aside'
    ? landmark
    : 'section') as 'section'
  return (
    <Tag id={block.id} data-block-id={block.id} style={style} data-block-type="section" data-pw-band={band}>
      {band === 'flow' ? <style>{SECTION_RHYTHM_CSS}</style> : null}
      <div style={innerStyle}>{children}</div>
    </Tag>
  )
}
