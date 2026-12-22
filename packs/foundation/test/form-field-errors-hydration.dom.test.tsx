/**
 * A form whose `fieldErrors` are filled when the page loads hydrates without
 * a mismatch: the build's first paint and the visitor's first render draw the
 * same, and the refusal is shown on the fields after hydration.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { applied } from '../../test-support/applied-props.js'

let roots: Root[] = []
afterEach(() => {
  for (const r of roots) act(() => r.unmount())
  roots = []
  document.body.innerHTML = ''
})

function form(props: Record<string, unknown>, lazyChild?: React.ReactNode): React.ReactElement {
  const Comp = FormBlock as unknown as React.FC<Record<string, unknown>>
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('form', props)} block={{ id: 'f', type: 'form', props, layout: {} }} context={{ interactionMode: 'live' }}>
        <div data-block-id="email-field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" />
        </div>
        {lazyChild}
      </Comp>
    </BehaviorSurfaceProvider>
  )
}

async function hydrate(el: React.ReactElement, later?: () => void): Promise<{ host: HTMLElement; errors: unknown[] }> {
  const host = document.createElement('div')
  host.innerHTML = renderToString(el)
  document.body.appendChild(host)
  const errors: unknown[] = []
  await act(async () => {
    roots.push(hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) }))
  })
  later?.()
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  return { host, errors }
}

describe('form: fieldErrors filled at load', () => {
  it('hydrates with no mismatch and marks the field', async () => {
    const { host, errors } = await hydrate(form({ fieldErrors: { email: 'This address is taken.' } }))
    expect(errors).toEqual([])
    expect(host.querySelector('input[name="email"]')!.getAttribute('aria-invalid')).toBe('true')
    expect(host.textContent).toContain('This address is taken.')
  })
  it('hydrates with no mismatch when part of the form hydrates later (a lazy block)', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let ready = true // the build paints it whole
    void gate.then(() => { ready = true })
    const Late = (): React.ReactElement => {
      if (!ready) throw gate
      return (
        <div data-block-id="phone-field">
          <label htmlFor="phone">Phone</label>
          <input id="phone" name="phone" />
        </div>
      )
    }
    const el = form({ fieldErrors: { phone: 'Not a number we can call.' } }, <React.Suspense fallback={null}><Late /></React.Suspense>)
    const host = document.createElement('div')
    host.innerHTML = renderToString(el)
    ready = false // the visitor's copy of that block loads later
    document.body.appendChild(host)
    const errors: unknown[] = []
    await act(async () => { roots.push(hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) })) })
    await act(async () => { release(); await gate })
    // The field hydrates when that act ends; the form marks it on its next look.
    await new Promise((r) => setTimeout(r, 150))
    await act(async () => undefined)
    expect(errors).toEqual([])
    expect(host.textContent).toContain('Not a number we can call.')
    expect(host.querySelector('input[name="phone"]')!.getAttribute('aria-invalid')).toBe('true')
  })
})
