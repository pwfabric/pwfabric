/**
 * The shell and brand-mark logo is sized by height, and the name is drawn
 * only when there is no logo.
 *
 * The brand row used to give its logo a fixed `width: 40` — a
 * square-icon assumption — so a 420×120 wordmark rendered 40×11 px, and the
 * name text was printed beside a logo that already carried it. The row split
 * in two, so the name sat in the middle of the bar. The logo now takes a
 * height (28px, the navbar's logo height) with its width following the
 * picture, and the name carries `hideWhenSet: "{{LOGO}}"`. The brand-mark
 * band had the same row turned vertical (`width: 48`) and gets the same fix.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TextBlock } from '../atoms/blocks/text/text/component.js'
import { ImageBlock } from '../atoms/blocks/media/image/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>
const LIVE = { interactionMode: 'live' }

function mount(C: unknown, type: string, props: Record<string, unknown>, style?: Record<string, unknown>): HTMLElement {
  const Comp = C as AnyBlock
  const block = { id: 'b', type, props, layout: {}, ...(style ? { style } : {}) }
  return render(
    <BehaviorSurfaceProvider surfaceId="t">
      <Comp props={applied(block.type, props)} block={block} context={LIVE} />
    </BehaviorSurfaceProvider>,
  ).container
}

describe('text hideWhenSet', () => {
  it('a name beside a logo is not drawn', () => {
    const c = mount(TextBlock, 'text', { content: 'QuickCargo', hideWhenSet: '/media/logo.svg' })
    expect(c.textContent).toBe('')
  })

  it('no logo: the name is drawn (guard)', () => {
    const c = mount(TextBlock, 'text', { content: 'QuickCargo', hideWhenSet: '' })
    expect(c.textContent).toBe('QuickCargo')
  })

  it('an unfilled {{LOGO}} slot counts as no logo', () => {
    const c = mount(TextBlock, 'text', { content: 'QuickCargo', hideWhenSet: '{{LOGO}}' })
    expect(c.textContent).toBe('QuickCargo')
  })

  it('without the prop the text draws as before (guard)', () => {
    const c = mount(TextBlock, 'text', { content: 'Hello' })
    expect(c.textContent).toBe('Hello')
  })
})

describe('logo sized by height', () => {
  it('height 28 + width auto reaches the img, never a 100% width', () => {
    const c = mount(ImageBlock, 'image', { src: 'https://example.com/logo.svg', alt: 'QuickCargo', height: 28, width: 'auto', objectFit: 'contain', hideWhenEmpty: true })
    const img = c.querySelector('img') as HTMLImageElement
    expect(img.style.height).toBe('28px')
    expect(img.style.width).toBe('auto')
    expect(img.style.objectFit).toBe('contain')
  })
})
