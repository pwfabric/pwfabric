/**
 * A form's submissionRef: one reference per filled-in form, the same on a
 * resend after an error, a new one after a reset.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const C = FormBlock as unknown as React.FC<Record<string, unknown>>
describe('form submissionRef', () => {
  it('sends one reference per fill, keeps it on a resend, and starts a new one after a reset', async () => {
    const sent: string[] = []
    const el = (resetWhen: boolean) => {
      const props = { submitLabel: 'Send', submissionRef: 'ref', resetWhen }
      return (
        <BehaviorSurfaceProvider surfaceId="t" onEvent={(e) => { const v = (e as { type: string; payload?: { values?: Record<string, unknown> } }); if (v.type === 'form:submit') sent.push(String(v.payload?.values?.['ref'])) }}>
          <C props={applied('form', props)} block={{ id: 'f', type: 'form', props, layout: {} }} context={{ interactionMode: 'live' }}>
            <input name="n" defaultValue="x" />
          </C>
        </BehaviorSurfaceProvider>
      )
    }
    const r = render(el(false))
    const form = r.container.querySelector('form')!
    await act(async () => { fireEvent.submit(form); await new Promise((res) => setTimeout(res, 650)) })
    await act(async () => { fireEvent.submit(form); await new Promise((res) => setTimeout(res, 650)) })
    r.rerender(el(true)) // saved: the form resets
    r.rerender(el(false))
    await act(async () => { fireEvent.submit(form); await new Promise((res) => setTimeout(res, 650)) })
    expect(sent).toHaveLength(3)
    expect(sent[0]).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(sent[1]).toBe(sent[0])
    expect(sent[2]).not.toBe(sent[0])
  })
})
