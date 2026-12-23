/**
 * date-input: a value the calendar does not have (`2026-02-30`) is not read
 * as another day. `new Date('2026-02-30')` rolls on to 2 March, so the field
 * showed and opened on a day nobody wrote; the server refuses the value too.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { DateInputBlock } from '../atoms/blocks/form/date-input/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const draw = (defaultValue: string) => {
  const C = DateInputBlock as unknown as React.FC<Record<string, unknown>>
  const props = { name: 'day', label: 'Day', calendar: true, defaultValue }
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <C props={applied('date-input', props)} block={{ id: 'd', type: 'date-input', props, layout: {} }} context={{ interactionMode: 'live', locale: 'en-GB' }} />
    </BehaviorSurfaceProvider>,
  ).container
}

describe('date-input and days the calendar does not have', () => {
  const shown = (c: HTMLElement) => [...c.querySelectorAll('input')].map((i) => i.value).join(' | ')
  it('2026-02-30 is not shown as 2 March', () => {
    expect(shown(draw('2026-02-30'))).not.toContain('March')
  })
  it('a real day is shown as itself (positive control)', () => {
    expect(shown(draw('2026-02-28'))).toContain('28 February 2026')
  })
})
