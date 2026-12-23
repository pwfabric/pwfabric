/**
 * app-rail on a phone keeps every item. It became a bottom bar of at most
 * five targets and dropped a sixth item without a word, so its page could
 * not be reached on a phone; the bar now scrolls sideways instead.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Item ${i + 1}`, href: `/p${i + 1}`, icon: 'home' }))
const draw = (n: number) => {
  const C = AppRailBlock as unknown as React.FC<Record<string, unknown>>
  const props = { items: items(n), ariaLabel: 'Main' }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('app-rail', props)} block={{ id: 'r', type: 'app-rail', props, layout: {} }} context={{ interactionMode: 'live', viewport: 'xs' }} />
    </BehaviorSurfaceProvider>,
  ).container
}
const bar = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-pw-shape="bottom-bar"] nav, [data-pw-shape="bottom-bar"]')!

describe('app-rail on a phone', () => {
  it('with seven items shows all seven and scrolls', () => {
    const c = draw(7)
    const links = [...c.querySelectorAll('[data-pw-shape="bottom-bar"] a')].map((a) => a.textContent)
    expect(links).toHaveLength(7)
    const scroller = [...c.querySelectorAll<HTMLElement>('[data-pw-shape="bottom-bar"] *')].find((e) => e.style.overflowX === 'auto')
    expect(scroller).toBeTruthy()
  })
  it('with six items all six share the bar evenly: none cut off at the edge (5.3)', () => {
    const c = draw(6)
    expect(c.querySelectorAll('[data-pw-shape="bottom-bar"] a')).toHaveLength(6)
    expect([...c.querySelectorAll<HTMLElement>('[data-pw-shape="bottom-bar"] *')].some((e) => e.style.overflowX === 'auto')).toBe(false)
  })
  it('with five it is the even bar as before (guard)', () => {
    const c = draw(5)
    expect(c.querySelectorAll('[data-pw-shape="bottom-bar"] a')).toHaveLength(5)
    expect([...c.querySelectorAll<HTMLElement>('[data-pw-shape="bottom-bar"] *')].some((e) => e.style.overflowX === 'auto')).toBe(false)
    expect(bar(c)).toBeTruthy()
  })
})
