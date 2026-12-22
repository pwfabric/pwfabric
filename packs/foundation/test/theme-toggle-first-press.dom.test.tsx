/**
 * theme-toggle without System, on a page that follows the device: the first
 * press moves AWAY from what the device shows. It moved to Light, which on a
 * light device changed nothing visible.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ThemeToggleBlock } from '../atoms/blocks/control/theme-toggle/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const press = (deviceDark: boolean, colorScheme: string): unknown[] => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') ? deviceDark : !deviceDark, media: q, addEventListener() {}, removeEventListener() {} }))
  const chosen: unknown[] = []
  const C = ThemeToggleBlock as unknown as React.FC<Record<string, unknown>>
  const props = { showSystem: false }
  const { container } = render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('theme-toggle', props)} block={{ id: 'tt', type: 'theme-toggle', props, layout: {} }} context={{ interactionMode: 'live', colorScheme, setColorScheme: (s: unknown) => chosen.push(s) }} />
    </BehaviorSurfaceProvider>,
  )
  fireEvent.click(container.querySelector('button')!)
  return chosen
}

describe('theme-toggle, System left out, following the device', () => {
  it('on a light device the first press is Dark', () => {
    expect(press(false, 'system')).toEqual(['dark'])
  })
  it('on a dark device the first press is Light', () => {
    expect(press(true, 'system')).toEqual(['light'])
  })
  it('a chosen scheme still cycles (guard)', () => {
    expect(press(false, 'dark')).toEqual(['light'])
  })
})
