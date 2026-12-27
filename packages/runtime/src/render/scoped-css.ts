/**
 * Shared helpers for the scoped per-block CSS collectors.
 *
 * The runtime emits several kinds of scoped `<style>` rules keyed by a block's
 * stable `data-block-id` (visibility / interaction-states / responsive-style /
 * conditional-states / group-states). They all share the SAME primitives:
 *
 *   - `cssEscapeId(id)`      — attribute-value escaper for block ids.
 *   - `declsToCss(decls)`    — a camelCase style record → `prop:value;…`.
 *   - `camelToKebab(prop)`   — CSS camelCase property name → kebab-case.
 *   - `styleValueCss(p, v)`  — a style value as CSS text; a number is pixels.
 *   - `blockSelector(id)`    — `[data-pw-surface] [data-block-id="<escaped>"]`,
 *                              the scoped base selector every rule attaches to.
 *   - `collectScopedCss(blocks, perBlockFn)` — walk the block tree (including
 *                              children) and concatenate each block's CSS as
 *                              produced by `perBlockFn(block)`.
 *
 * Centralising these keeps the per-collector files focused on their own
 * selector/declaration semantics and guarantees byte-identical output across
 * the family (the same escaper, the same selector string, the same walk order).
 *
 * @module @pwfabric/runtime/render/scoped-css
 */

import type { Block } from '@pwfabric/core'
import { cssDeclaration, cssStringText } from '@pwfabric/contracts/secure-url'

/** CSS attribute-selector value escaper: no id can end the quoted string it stands in. */
export function cssEscapeId(id: string): string {
  return cssStringText(id)
}

/** camelCase CSS property → kebab-case (e.g. `backgroundColor` → `background-color`). */
export function camelToKebab(prop: string): string {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
}

/** The properties whose number is a plain number: React's own list (react-dom's `unitlessNumbers`), so a flat and a responsive value read alike. */
const UNITLESS =
  /^(animationIterationCount|aspectRatio|borderImage(Outset|Slice|Width)|box(Flex|FlexGroup|OrdinalGroup)|columnCount|columns|flex(Grow|Positive|Shrink|Negative|Order)?|grid(Area|(Row|Column)(End|Span|Start)?)|fontWeight|lineClamp|lineHeight|opacity|order|orphans|scale|tabSize|widows|zIndex|zoom|(fill|flood|stop|stroke)Opacity|stroke(Dasharray|Dashoffset|Miterlimit|Width)|Webkit(AnimationIterationCount|BoxFlex|BoxOrdinalGroup|ColumnCount|Columns|Flex(Grow|Positive|Shrink)?|LineClamp))$/

/**
 * A style value as CSS text, a number read as React reads it in an inline
 * style: in pixels, unless the property takes a plain number (`lineHeight`,
 * `opacity`, `zIndex` …), the name is a custom property, or it is 0.
 */
export function styleValueCss(prop: string, value: unknown): string {
  return typeof value === 'number' && value !== 0 && !prop.startsWith('--') && !UNITLESS.test(prop) ? `${value}px` : String(value)
}

/** Says on the console what was left out of a generated stylesheet; the rest of the page is drawn. */
export function warnUnsafeCss(what: string, text: unknown): void {
  console.warn(`[surface] ${what} is left out of the page's stylesheet: "${String(text).slice(0, 80)}" is not CSS that stays inside its own rule`)
}

/**
 * One declaration of a block's style, `prop` in camelCase and a number read as
 * {@link styleValueCss} reads it; undefined (and a console word) when the name
 * or the value could end the declaration or its rule.
 */
export function declToCss(blockId: string, prop: string, value: unknown, suffix = ''): string | undefined {
  if (value === undefined || value === null) return undefined
  const decl = cssDeclaration(camelToKebab(prop), typeof value === 'number' ? styleValueCss(prop, value) : value, suffix)
  if (decl === undefined) warnUnsafeCss(`"${prop}" of block "${blockId}"`, value)
  return decl
}

/** A camelCase style record as `prop:value;…`, each declaration ending in `suffix`; '' when none can be written. */
export function declsToCss(blockId: string, decls: Readonly<Record<string, string>>, suffix = ''): string {
  return Object.entries(decls)
    .map(([prop, value]) => declToCss(blockId, prop, value, suffix))
    .filter((decl) => decl !== undefined)
    .join(';')
}

/** The bare `[data-block-id="<escaped-id>"]` attribute selector (no surface scope). */
export function blockIdAttr(id: string): string {
  return `[data-block-id="${cssEscapeId(id)}"]`
}

/**
 * The surface-root selector a scoped rule hangs off.
 *
 * With a `surfaceId` this is `[data-pw-surface="<id>"]` — scope carried by the
 * attribute's VALUE, not merely its presence. That matters because the embed
 * autoloader hydrates EVERY `[data-pw-surface]` element in a document, so a host
 * page can hold several surfaces at once; a value-less selector makes each
 * surface's rules apply to all of them, and the last one in document order wins.
 *
 * Without a `surfaceId` it degrades to the historical `[data-pw-surface]`, which
 * is correct for rules whose content is identical for every surface (the base
 * CSS) and for unit tests that render a single surface.
 */
export function surfaceScope(surfaceId?: string): string {
  return surfaceId ? `[data-pw-surface="${cssEscapeId(surfaceId)}"]` : '[data-pw-surface]'
}

/**
 * The scoped base selector a per-block rule attaches to:
 * `[data-pw-surface="<sid>"] [data-block-id="<escaped-id>"]`. Scoped under the
 * surface root so a rule can never leak to the host page — and, when the surface
 * id is supplied, never to a SIBLING surface that happens to reuse a block id.
 */
export function blockSelector(id: string, surfaceId?: string): string {
  return `${surfaceScope(surfaceId)} ${blockIdAttr(id)}`
}

/**
 * Walk a surface block tree (depth-first, children after their parent — the
 * order all collectors used) and concatenate the per-block CSS produced by
 * `perBlockFn(block)`. Blocks for which `perBlockFn` returns '' contribute zero
 * bytes, so existing surfaces stay byte-identical.
 */
export function collectScopedCss(
  blocks: readonly Block[],
  perBlockFn: (block: Block) => string
): string {
  let css = ''
  const walk = (block: Block): void => {
    css += perBlockFn(block)
    if (block.children) {
      for (const child of block.children) walk(child)
    }
  }
  for (const block of blocks) walk(block)
  return css
}

/**
 * Style keys HOISTED to the wrapper — kept here so the renderer and the
 * responsive CSS generator see the SAME list.
 *
 * This list is a RULE: these keys apply to the outer wrapper, not the
 * component root. For flat values the renderer hoists them; for responsive
 * values the value leaves the inline style entirely and lands in CSS, so the
 * same rule has to be expressed on the selector side — otherwise the rule
 * matches both the wrapper and the root and the value is applied TWICE
 * (`marginTop:'-40%'` would move content by both -335px and -256px).
 */
export const FLEX_HOIST_KEYS = ['flex', 'flexGrow', 'flexShrink', 'flexBasis'] as const

/**
 * Where a block sits in its parent's grid. The grid item is the WRAPPER the
 * renderer draws (it carries the `layout.span` column too); on the component
 * root, one level down, `gridColumn: {xs: 'span 12', md: 'span 4'}` placed
 * nothing — the root is the wrapper's only child, not a grid item.
 */
export const GRID_PLACEMENT_KEYS = [
  'gridColumn',
  'gridColumnStart',
  'gridColumnEnd',
  'gridRow',
  'gridRowStart',
  'gridRowEnd',
  'gridArea',
] as const

/**
 * Where a block is placed and stacked. `position: sticky` sticks an element
 * inside its containing block — on the component root that is the wrapper,
 * exactly as tall as the block, so a sticky navbar never stuck; an absolute
 * or fixed block is placed relative to the wrapper's parent only when the
 * wrapper itself is the positioned box. `zIndex` and `alignSelf` belong to the
 * same box: a z-index on the root stacks it only within the wrapper, and
 * `alignSelf` aligns a flex or grid ITEM, which is the wrapper.
 */
export const POSITION_HOIST_KEYS = [
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'inset',
  'insetInline',
  'insetInlineStart',
  'insetInlineEnd',
  'insetBlock',
  'insetBlockStart',
  'insetBlockEnd',
  'zIndex',
  'alignSelf',
] as const

export const LAYOUT_HOIST_KEYS = [
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'marginInline',
  'marginInlineStart',
  'marginInlineEnd',
  'marginBlock',
  'marginBlockStart',
  'marginBlockEnd',
  'maxWidth',
  'minWidth',
  // Where the block sits among its siblings: the wrapper is the flex or grid item (5.3).
  'order',
  ...FLEX_HOIST_KEYS,
  ...GRID_PLACEMENT_KEYS,
  ...POSITION_HOIST_KEYS,
] as const

/**
 * Whether a max width (`20ch`, `30em`) is read against a font. Its wrapper
 * stands in the font around the block, so the renderer lets the block's own
 * root measure it (`data-pw-own-measure`). Not a value that also reads the space
 * around the block (`%`) or one it cannot see into (`var()`): the wrapper's.
 */
export function isFontRelative(value: unknown): value is string {
  return typeof value === 'string' && /\d(?:ch|em|ex|lh|cap|ic)\b/.test(value) && !/%|var\(/.test(value)
}

/** The attribute that tells the wrapper from the component root (the same marker states-css uses). */
export const WRAPPER_ATTR = '[data-block-wrapper]'
