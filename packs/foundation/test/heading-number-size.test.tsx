/**
 * A heading's own `fontSize` written as a number is pixels, also in the
 * `min()` that keeps a long word on a phone: `min(24, …)` is no CSS, and the
 * browser's own size was drawn.
 */
import { describe, it, expect } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HeadingBlock } from '../atoms/blocks/text/heading/component.js'
import { applied } from '../../test-support/applied-props.js'

const sizeOf = (text: string, fontSize?: number | string): string | undefined => {
  const C = HeadingBlock as unknown as React.FC<Record<string, unknown>>
  const props = { text, level: 'h1' }
  const block = { id: 'h', type: 'heading', props, layout: {}, ...(fontSize !== undefined ? { style: { fontSize } } : {}) }
  return /font-size:([^;"]+)/.exec(renderToStaticMarkup(<C props={applied('heading', props)} block={block} context={{ interactionMode: 'live', viewport: 'xs' }} />))?.[1]
}

describe('heading fontSize as a number', () => {
  it('is pixels with a long word and without one', () => {
    expect(sizeOf('Extraordinary words', 24)).toMatch(/^min\(24px, max\(18px, /)
    expect(sizeOf('Short one', 24)).toBe('24px')
  })
  it('leaves a size that says its unit, and the level\u2019s own', () => {
    expect(sizeOf('Extraordinary words', '2rem')).toMatch(/^min\(2rem, /)
    expect(sizeOf('Extraordinary words')).toMatch(/^min\(min\(var\(--pw-font-size-h1/)
  })
})
