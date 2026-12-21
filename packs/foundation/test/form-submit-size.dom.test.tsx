/**
 * The form's own submit button has the size and width choices of
 * control.button; its defaults are the look it had. The same in foundation-lit.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BlockSurfaceRenderer } from '@pwfabric/runtime'
import { LIT, REACT } from '../../foundation-lit/test/support/draw.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)

describe.each([['React', REACT], ['Lit', LIT]] as const)('form submit button (%s)', (_name, components) => {
  const submit = (props: Record<string, unknown>): HTMLElement => {
    const blocks = [{ id: 'f', type: 'form', props: applied('form', { submitLabel: 'Kaydet', ...props }), layout: {} }]
    const surface = { id: 's', title: 's', blocks }
    render(<BlockSurfaceRenderer surface={surface as never} components={components as never} />)
    return document.querySelector<HTMLElement>('[type=submit]')!
  }
  it('by default looks as it did', () => {
    const s = submit({}).style
    expect([s.minHeight, s.padding, s.fontSize, s.width]).toEqual(['44px', '10px 20px', 'inherit', ''])
  })
  it('large is a 56px target, and can fill the form', () => {
    const s = submit({ submitSize: 'large', submitFullWidth: true }).style
    expect([s.minHeight, s.padding, s.width]).toEqual(['56px', '12px 24px', '100%'])
  })
  it('small is compact, with a 44px target on a touch screen', () => {
    const b = submit({ submitSize: 'small' })
    expect([b.style.minHeight, b.style.padding]).toEqual(['', '6px 12px'])
    expect(b.getAttribute('data-pw-submit')).toBe('small')
    const css = [...document.querySelectorAll('style')].map((e) => e.textContent).join('\n')
    expect(css).toContain('(pointer: coarse) { [data-pw-submit="small"] { min-height: 44px; } }')
  })
  it('a submit button with no label takes them too', () => {
    const b = submit({ submitLabel: '', submitSize: 'large', submitFullWidth: true })
    expect(b.tagName).toBe('INPUT')
    expect([b.style.minHeight, b.style.width]).toEqual(['56px', '100%'])
  })
})
