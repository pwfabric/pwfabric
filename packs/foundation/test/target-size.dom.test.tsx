/**
 * WCAG 2.5.8 (AA): every pointer target is at least 24×24 everywhere; the
 * product rule is 44×44 on a phone or touch screen. The shared hit area now
 * draws the 24px box on every screen (it was touch-only), and the small
 * controls that drew less (a badge's 14px dismiss cross, an alert's ×, a
 * toast's 20px ×, the code block's 16px-tall Copy, breadcrumb crumbs, the
 * table of contents' 20px rows) take it. Widgets: rating stars and the
 * command palette (packs/widgets/test/target-size.dom.test.tsx).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { HIT_AREA_CSS } from '../atoms/lib/_shared-utils.js'
import { BadgeBlock } from '../atoms/blocks/control/badge/component.js'
import { AlertBlock } from '../atoms/blocks/text/alert/component.js'
import { ToastBlock } from '../atoms/blocks/feedback/toast/component.js'
import { CodeBlock } from '../atoms/blocks/text/code/component.js'
import { BreadcrumbBlock } from '../atoms/blocks/control/breadcrumb/component.js'
import { TableOfContentsBlock } from '../atoms/blocks/layout/table-of-contents/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>
function html(C: unknown, type: string, props: Record<string, unknown>) {
  const Comp = C as AnyBlock
  return renderToString(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  )
}

describe('the shared hit area', () => {
  it('is at least 24px on every screen and 44px on touch', () => {
    expect(HIT_AREA_CSS.startsWith(':where([data-pw-hit]) { position: relative; } [data-pw-hit]::after {')).toBe(true)
    expect(HIT_AREA_CSS).toContain('width: max(100%, 24px); height: max(100%, 24px);')
    expect(HIT_AREA_CSS).toMatch(/@media \(max-width: 640px\), \(pointer: coarse\) \{ \[data-pw-hit\]::after \{ width: max\(100%, 44px\); height: max\(100%, 44px\); \} \}/)
  })
})

describe('small controls take a 24px target', () => {
  it('badge dismiss', () => {
    const out = html(BadgeBlock, 'badge', { text: 'Draft', dismissible: true })
    expect(out).toMatch(/<button[^>]*data-pw-hit=""/)
    expect(out).toContain('max(100%, 24px)')
  })
  it('alert close', () => {
    const out = html(AlertBlock, 'alert', { message: 'Saved', closeable: true })
    expect(out).toMatch(/<button[^>]*data-pw-hit=""[^>]*min-width:24px;min-height:24px/)
  })
  it('toast close', () => {
    expect(html(ToastBlock, 'toast', { message: 'Saved', dismissible: true })).toContain('[data-pw-toast-x] { min-width: 24px; min-height: 24px; }')
  })
  it('code copy', () => {
    expect(html(CodeBlock, 'code', { code: 'pwf dev', showCopy: true })).toContain('[data-pw-code-copy] { min-height: 24px; min-width: 24px; }')
  })
  it('breadcrumb crumbs', () => {
    expect(html(BreadcrumbBlock, 'breadcrumb', { items: [{ label: 'Home', href: '/' }, { label: 'Docs' }] })).toContain('[data-pw-crumb] { display: inline-flex; align-items: center; min-height: 24px; min-width: 24px; }')
  })
  it('table of contents rows', () => {
    expect(html(TableOfContentsBlock, 'table-of-contents', { items: [{ href: '#a', label: 'A', level: 2 }] })).toContain('[data-pw-toc] a { min-height: 24px; display: flex; align-items: center; }')
  })
})
