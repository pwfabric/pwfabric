import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { cssUnit, type CSSUnit } from '../../../lib/_shared-utils.js'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/**
 * The theme's spacing scale (appearance `spacing.*` → `--pw-space-*`), and
 * `base`, the one spacing every layout block falls back to
 * (`--pw-spacing-base`). The fallbacks are the base theme's own values.
 */
const SPACE_TOKENS: Readonly<Record<string, string>> = {
  xs: 'var(--pw-space-xs, 0.25rem)',
  sm: 'var(--pw-space-sm, 0.5rem)',
  md: 'var(--pw-space-md, 1rem)',
  lg: 'var(--pw-space-lg, 1.5rem)',
  xl: 'var(--pw-space-xl, 2rem)',
  xxl: 'var(--pw-space-xxl, 3rem)',
  base: 'var(--pw-spacing-base, 1rem)',
}

export interface SpacerProps {
  /** A spacing token (xs…xxl, base), a number of pixels or a CSS length. */
  readonly size: number | string
  /** vertical: space between things above and below; horizontal: beside each other. */
  readonly axis: 'vertical' | 'horizontal'
}

// ============================================================
// DEFINITION
// ============================================================

export const spacerDefinition: BlockDefinition = {
  type: 'spacer',
  name: 'Spacer',
  category: 'layout',
  icon: '↕',
  defaultProps: {
    size: 'md',
    axis: 'vertical',
  },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

/** The length a size names: a token's variable, else pixels or the CSS length as written. */
function lengthOf(size: unknown): string {
  if (typeof size === 'string' && Object.prototype.hasOwnProperty.call(SPACE_TOKENS, size.trim())) {
    return SPACE_TOKENS[size.trim()] as string
  }
  if (typeof size === 'number' && Number.isFinite(size) && size >= 0) return `${size}px`
  if (typeof size === 'string' && size.trim()) return cssUnit(size.trim() as CSSUnit) ?? SPACE_TOKENS['md']!
  return SPACE_TOKENS['md'] as string
}

export const SpacerBlock: BlockComponent = ({ props, block }) => {
  const p = props as unknown as SpacerProps
  const horizontal = p.axis === 'horizontal'
  const length = lengthOf(p.size)
  // The space never gives way: a flex parent may not shrink it, and it holds
  // only its own axis (0 on the other), so it adds no line of its own.
  const style: React.CSSProperties = horizontal
    ? { display: 'block', width: length, minWidth: length, height: 0, flex: '0 0 auto' }
    : { display: 'block', height: length, minHeight: length, width: '100%', flex: '0 0 auto' }
  return (
    <div
      id={block.id}
      data-block-id={block.id}
      data-block-type="spacer"
      data-axis={horizontal ? 'horizontal' : 'vertical'}
      aria-hidden="true"
      style={{ ...style, ...block.style }}
    />
  )
}

// A vertical spacer takes the line it sits on (its wrapper must not shrink to
// nothing in a centred column); a horizontal one is exactly its own width in a
// row. Assigned, not declared on the type, for runtime type versions that
// predate `BlockComponent.sizing`.
Object.assign(SpacerBlock, {
  sizing: (props: Readonly<Record<string, unknown>>) => (props['axis'] === 'horizontal' ? 'intrinsic' : 'fill'),
})
