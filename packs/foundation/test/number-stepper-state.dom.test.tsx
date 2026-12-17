/**
 * number-stepper with `value: "{{state.qty}}"` and `stateKey: "qty"`: one state,
 * read and written by the same block. Quick repeated clicks crashed a page:
 * every echo of an earlier click (state lagging the clicks) was adopted as a
 * new value, pulling the stepper back and starting the next click from there.
 * Now the stepper's own echoes are skipped and only a value set from outside
 * is adopted.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NumberStepperBlock } from '../atoms/blocks/form/number-stepper/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type Ev = { type: string; payload?: { action?: { type: string; key: string; value: unknown } } }

/** A page whose state holds qty; the stepper's setState reaches it only when `deliver` is called (a lagging store). */
function page() {
  const queue: number[] = []
  let setQty: (n: number) => void = () => {}
  let renders = 0
  const Comp = NumberStepperBlock as unknown as React.FC<Record<string, unknown>>
  function Page(): React.ReactElement {
    const [qty, set] = React.useState(1)
    setQty = set
    renders++
    const p = { name: 'qty', label: 'Quantity', stateKey: 'qty', value: qty, min: 1, max: 20, increaseLabel: 'More', decreaseLabel: 'Fewer' }
    return (
      <BehaviorSurfaceProvider
        surfaceId="t"
        onEvent={(e) => {
          const a = (e as Ev).payload?.action
          if (a?.type === 'setState' && a.key === 'qty') queue.push(a.value as number)
        }}
      >
        <Comp props={applied('number-stepper', p)} block={{ id: 'qty', type: 'number-stepper', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>
    )
  }
  render(<Page />)
  return {
    field: () => screen.getByRole('spinbutton') as HTMLInputElement,
    more: () => fireEvent.click(screen.getByRole('button', { name: 'More' })),
    /** The store applies the next `n` pending writes, one update each. */
    deliver: (n = Infinity) => {
      for (let i = 0; i < n && queue.length; i++) {
        const v = queue.shift()!
        act(() => setQty(v))
      }
    },
    setFromOutside: (n: number) => act(() => setQty(n)),
    renders: () => renders,
  }
}

describe('number-stepper: value and stateKey name the same state', () => {
  it('quick clicks are not pulled back by their own late echoes', () => {
    const s = page()
    s.more()
    s.more()
    s.more()
    expect(s.field().value).toBe('4')
    s.deliver(1) // the echo of the first click (2) arrives late
    expect(s.field().value).toBe('4')
    s.more()
    expect(s.field().value).toBe('5')
    s.deliver()
    expect(s.field().value).toBe('5')
  })

  it('twenty rapid clicks settle on the clamped end with a bounded number of renders', () => {
    const s = page()
    for (let i = 0; i < 25; i++) {
      s.more()
      if (i % 3 === 0) s.deliver(1)
    }
    s.deliver()
    expect(s.field().value).toBe('20')
    expect(s.renders()).toBeLessThan(80)
  })

  it('a value set from outside is shown (a size change resets the quantity)', () => {
    const s = page()
    s.more()
    s.more()
    s.deliver()
    expect(s.field().value).toBe('3')
    s.setFromOutside(1)
    expect(s.field().value).toBe('1')
    s.more()
    expect(s.field().value).toBe('2')
  })

  it('an outside value equal to an earlier echo still wins once the echoes are in', () => {
    const s = page()
    s.more() // 2
    s.deliver()
    s.setFromOutside(5)
    expect(s.field().value).toBe('5')
    s.setFromOutside(2)
    expect(s.field().value).toBe('2')
  })
})
