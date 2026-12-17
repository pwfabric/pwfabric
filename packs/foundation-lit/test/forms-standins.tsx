/**
 * Stand-in child blocks for the form tests, passed through draw's `extra`
 * registry:
 * - foundation's React blocks that foundation-lit does not port
 *   (segmented-control, textarea, radio, text), so a form can hold them as
 *   foundation's tests did;
 * - `step`: a box whose children stay mounted and that is hidden with
 *   `display: none` (a wizard step a condition hides, as the React tests
 *   drew the runtime wrapper by hand);
 * - `raw`: a bare control (`<input type=checkbox name>` …) the React tests
 *   put straight into a form.
 */
import * as React from 'react'
import { SegmentedControlBlock } from '../../foundation/atoms/blocks/form/segmented-control/component.js'
import { TextareaBlock } from '../../foundation/atoms/blocks/form/textarea/component.js'
import { RadioBlock } from '../../foundation/atoms/blocks/form/radio/component.js'
import { TextBlock } from '../../foundation/atoms/blocks/text/text/component.js'

const step = (({ props, children }: { props: Record<string, unknown>; children?: React.ReactNode }) => (
  <div data-step="" style={props['hidden'] ? { display: 'none' } : undefined}>
    {children}
  </div>
)) as unknown

const raw = (({ props }: { props: Record<string, unknown> }) => (
  <input type={String(props['kind'] ?? 'text')} name={String(props['name'] ?? '')} />
)) as unknown

export const STANDINS: Record<string, unknown> = {
  'segmented-control': SegmentedControlBlock,
  textarea: TextareaBlock,
  radio: RadioBlock,
  text: TextBlock,
  step,
  raw,
}

/** Every `<style>` text of the document (a Lit block's CSS is in the head). */
export const allCss = (): string => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')

/** The phone rule that gives `attr` a 44px box. */
export const phoneRule = (attr: string): boolean =>
  new RegExp(`@media \\(max-width: 640px\\), \\(pointer: coarse\\) \\{[^@]*\\[${attr}\\][^}]*(min-height|height): 44px`).test(allCss())
