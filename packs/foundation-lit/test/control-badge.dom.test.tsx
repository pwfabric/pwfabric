/**
 * control.badge (Lit) through the engine's renderer. Ported from foundation's
 * selection-states (badge), shared-pass-controls (md badge), target-size
 * (badge dismiss), text-wrapping (badge), app-icons (badge).
 *
 * Changed:
 * - text-wrapping "block.style still overrides": INVERTED. A mount block's
 *   ctx carries no `block.style` (engine gap): the receipt's whiteSpace does
 *   not reach the Lit badge.
 * - app-icons "a badge draws the app's icon": INVERTED. A mount block's ctx
 *   carries no app icons (`context.icons`, engine gap): the Lit badge draws
 *   the pack's set, or the circle for a name only the app defines. The React
 *   badge on the same page draws the app's drawing (shown side by side).
 * - target-size "badge dismiss": reads the first frame (html()) instead of
 *   React's server render; same patterns.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { AppMessagesContext, BlockSurfaceRenderer } from '@pwfabric/runtime'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { draw, LIT, REACT } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'
import { resolveBadgeVariant } from '../atoms/blocks/control/badge/component.js'
import { ICON_PATHS } from '../atoms/lib/_shared-utils.js'
import { TEST_APP_WORDS } from '../../test-support/app-words.js'

afterEach(cleanup)

const badge = (props: Record<string, unknown>, id = 'b') => draw({ id, type: 'badge', props })
const own = (c: HTMLElement, id = 'b') => c.querySelector(`[id="${id}"]`) as HTMLElement

describe('the selected badge is a different KIND, not a shade', () => {
  it('primary is filled in the brand with the on-primary ink and a 2px ink edge', () => {
    const s = own(badge({ text: '1', variant: 'primary' }).container).style
    expect(s.backgroundColor).toBe('var(--pw-color-primary)')
    expect(s.color).toBe('var(--pw-color-text-on-primary)')
    expect(s.boxShadow).toContain('inset 0 0 0 2px var(--pw-color-primary-ink')
  })
  it('default is empty: transparent, a control edge, muted ink', () => {
    const s = own(badge({ text: '2' }).container).style
    expect(s.backgroundColor).toBe('transparent')
    expect(s.color).toBe('var(--pw-color-text-muted)')
    expect(s.boxShadow).toContain('--pw-color-control-border')
  })
  it('status variants keep their tint and gain an edge', () => {
    expect(own(badge({ text: 'ok', variant: 'success' }).container).getAttribute('style')).toContain('inset 0 0 0 1px')
  })
})

describe('a status badge bound to data picks its variant per value', () => {
  const map = { Full: 'error', 'Kayıt açık': 'success', '*': 'default' }
  it('exact, then case/space-insensitive, then "*", then variant', () => {
    expect(resolveBadgeVariant({ text: 'Full', variantMap: map })).toBe('error')
    expect(resolveBadgeVariant({ text: '  kayıt   AÇIK ', variantMap: map })).toBe('success')
    expect(resolveBadgeVariant({ text: 'Pending', variantMap: map })).toBe('default')
    expect(resolveBadgeVariant({ text: 'Pending', variant: 'info', variantMap: { Full: 'error' } })).toBe('info')
  })
  it('matches English keys case-insensitively too', () => {
    const en = { Info: 'info', Open: 'success', Closed: 'error' }
    expect(resolveBadgeVariant({ text: 'info', variantMap: en })).toBe('info')
    expect(resolveBadgeVariant({ text: 'INFO', variantMap: en })).toBe('info')
    expect(resolveBadgeVariant({ text: ' open ', variantMap: en })).toBe('success')
    expect(resolveBadgeVariant({ text: 'CLOSED', variantMap: en })).toBe('error')
  })
  it('`status` is the key when given', () => {
    expect(resolveBadgeVariant({ text: 'Full', status: 'closed', variantMap: { closed: 'error' } })).toBe('error')
    expect(resolveBadgeVariant({ text: 'Full', status: true, variantMap: { true: 'warning' } })).toBe('warning')
  })
  it('an unknown variant in the map is ignored', () => {
    expect(resolveBadgeVariant({ text: 'x', variant: 'primary', variantMap: { x: 'solid' } })).toBe('primary')
  })
  it('two rows of the same badge render in two variants (drawn through the engine)', () => {
    const map2 = { Full: 'error', Open: 'success' }
    const { container } = draw([
      { id: 'r1', type: 'badge', props: { text: 'Full', variantMap: map2 } },
      { id: 'r2', type: 'badge', props: { text: 'Open', variantMap: map2 } },
    ])
    expect(own(container, 'r1').style.backgroundColor).toContain('--pw-color-error')
    expect(own(container, 'r2').style.backgroundColor).toContain('--pw-color-success')
  })
})

describe('size and wrapping', () => {
  it('the md badge is the sm step, not a midpoint', () => {
    const { container } = badge({ text: 'New' })
    expect(container.innerHTML).toContain('font-size: var(--pw-font-size-sm')
    expect(container.innerHTML).not.toContain('calc((var(--pw-font-size-xs')
  })
  it('every size and variant renders white-space: nowrap and flex-shrink: 0', () => {
    for (const size of ['sm', 'md', 'lg']) {
      for (const variant of ['default', 'primary', 'success']) {
        const s = own(badge({ text: '1 · Personal details', size, variant, rounded: true }).container).style
        expect(s.whiteSpace).toBe('nowrap')
        expect(s.flexShrink).toBe('0')
        cleanup()
      }
    }
  })
  it('in a step row (row container, wrap) the row wraps and each badge stays whole', () => {
    const badges = ['1 · Personal details', '2 · Workshop choice', '3 · Summary', '4 · Confirm'].map((text, i) => ({
      id: `step-${i + 1}`,
      type: 'badge',
      props: { text, size: 'md', rounded: true, variant: i === 0 ? 'primary' : 'default' },
    }))
    const { container } = draw({ id: 'steps', type: 'container', props: { direction: 'row', wrap: true, gap: 8, justify: 'center' }, children: badges })
    expect(own(container, 'steps').style.flexWrap).toBe('wrap')
    for (let i = 1; i <= 4; i++) {
      const s = own(container, `step-${i}`).style
      expect(s.whiteSpace).toBe('nowrap')
      expect(s.flexShrink).toBe('0')
    }
  })
  it('block.style does NOT reach the Lit badge (engine gap: no block.style in ctx)', () => {
    const { container } = draw({ id: 'b', type: 'badge', props: { text: 'long label' }, style: { whiteSpace: 'normal' } })
    expect(own(container).style.whiteSpace).toBe('nowrap')
  })
})

describe('dismiss', () => {
  it('a 24px target, in the first frame too', () => {
    const out = firstFrameHtml([{ id: 'b', type: 'badge', props: { text: 'Draft', dismissible: true } }])
    expect(out).toMatch(/<button[^>]*data-pw-hit=""/)
    expect(out).toContain('max(100%, 24px)')
  })
  it('named by the app word ui.remove; pressing it sends block:click {action:"dismiss"}', () => {
    const r = badge({ text: 'Vegan', dismissible: true })
    const b = r.container.querySelector('button')!
    expect(b.getAttribute('aria-label')).toBe('Remove Vegan')
    fireEvent.click(b)
    expect(r.events.at(-1)).toMatchObject({ type: 'block:click', blockId: 'b', payload: { action: 'dismiss' } })
  })
  it('no text and no icon draws nothing', () => {
    expect(own(badge({ text: '' }).container)).toBeNull()
  })
})

describe('icons', () => {
  it('a badge draws a built-in icon inline, an unknown name as a circle', () => {
    const zap = badge({ text: 'Streak', icon: 'zap' }).container
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    probe.innerHTML = (ICON_PATHS['zap'] ?? []).join('')
    const svg = zap.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.innerHTML).toBe(probe.innerHTML)
    cleanup()
    expect(badge({ text: 'Odd', icon: 'no-such-icon' }).container.querySelector('svg')!.innerHTML).toContain('circle')
  })

  it("the app's own icon reaches the React badge but not the Lit one (engine gap: no ctx.icons)", () => {
    const QR = ['<rect width="5" height="5" x="3" y="3" rx="1"/>']
    const blocks = [{ id: 'b', type: 'badge', layout: DEFAULT_BLOCK_LAYOUT, props: { text: 'Paid', icon: 'qr', variant: 'default', size: 'md', rounded: false } }]
    const drawWith = (components: Record<string, unknown>) =>
      render(
        <AppMessagesContext.Provider value={TEST_APP_WORDS}>
          <BlockSurfaceRenderer surface={{ id: 't', blocks: blocks as never }} components={components as never} icons={{ qr: QR }} />
        </AppMessagesContext.Provider>
      ).container
    expect(drawWith(REACT).querySelector('svg')!.innerHTML).toContain('rect')
    cleanup()
    expect(drawWith(LIT).querySelector('svg')!.innerHTML).toContain('circle')
  })
})
