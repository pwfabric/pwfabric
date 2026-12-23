/**
 * @vitest-environment jsdom
 *
 * tabs: the selected tab reads at a glance, and the underlined strip never
 * scrolls up and down.
 *
 * The selected tab was a 2px primary line on a 2px border track, the text
 * colour the only other difference: on a pale theme the strip hardly showed
 * which tab was open. And the selected tab was pulled 2px over the rule
 * (`margin-bottom: -2px`) inside a strip that scrolls sideways, so the strip
 * was 2px taller inside than out and drew a vertical scrollbar.
 */
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TabsBlock } from '../atoms/blocks/container/tabs/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)

type AnyBlock = React.FC<Record<string, unknown>>
const TABS = [{ id: 'a', label: 'One' }, { id: 'b', label: 'Two' }]

function draw(props: Record<string, unknown>) {
  const Comp = TabsBlock as unknown as AnyBlock
  const el = render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('tabs', props)} block={{ id: 'x', type: 'tabs', props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  ).container
  const strip = el.querySelector<HTMLElement>('[role="tablist"]')!
  const [on, off] = Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]'))
  return { strip, on: on!, off: off! }
}

const tokens = (): Array<{ name: string; default: string }> =>
  (JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'container', 'tabs', 'manifest.json'), 'utf8')) as { definition: { tokens: Array<{ name: string; default: string }> } }).definition.tokens

describe('tabs: the selected tab', () => {
  for (const variant of ['default', 'underline']) {
    it(`${variant}: a heavier line and weight than the others`, () => {
      const { on, off } = draw({ tabs: TABS, defaultTab: 'a', variant })
      expect(on.style.boxShadow).toContain('var(--pw-tabs-indicator-width, 3px)')
      expect(on.style.boxShadow).toContain('var(--pw-color-primary)')
      expect(off.style.boxShadow).toBe('')
      expect(on.style.fontWeight).toBe('var(--pw-tabs-active-weight, 600)')
      expect(off.style.fontWeight).toBe('500')
    })
    it(`${variant}: nothing is pulled over the rule, and the strip does not scroll up and down`, () => {
      const { strip, on, off } = draw({ tabs: TABS, defaultTab: 'a', variant })
      expect(on.style.marginBottom).toBe('')
      expect(off.style.marginBottom).toBe('')
      expect(strip.style.borderBottom).toBe('')
      expect(strip.style.boxShadow).toContain('var(--pw-color-border)')
      expect(strip.style.overflowY).toBe('hidden')
      expect(strip.style.overflowX).toBe('auto')
    })
  }
  it('the line and the weight are theme tokens', () => {
    expect(tokens().find((t) => t.name === 'indicatorWidth')?.default).toBe('3px')
    expect(tokens().find((t) => t.name === 'activeWeight')?.default).toBe('600')
  })
  it('pills keep their look (guard)', () => {
    const { on } = draw({ tabs: TABS, defaultTab: 'a', variant: 'pills' })
    expect(on.style.boxShadow).toBe('')
    expect(on.style.backgroundColor).toBe('var(--pw-color-primary)')
  })
})
