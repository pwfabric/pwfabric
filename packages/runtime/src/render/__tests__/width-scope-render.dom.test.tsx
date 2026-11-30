// @vitest-environment jsdom
/**
 * Width Scope Render Tests (DOM)
 *
 * The evidence in the DOM: the measure sits on an inner container, not the
 * root, and `viewport`-scoped blocks are SIBLINGS of that container. The
 * escape is placement, not a CSS trick (`100vw`) — `100vw` counts the
 * scrollbar and would bring back the horizontal overflow.
 *
 * @module @pwfabric/runtime/render/__tests__/width-scope-render
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'
import { SurfaceRenderer } from '../renderer.js'
import { assembleIntoLayout, PAGE_SLOT_TYPE } from '@pwfabric/contracts/app-layout'
// The render index, imported with the file: loading it cold took past a test's 5 s under load.
import * as renderIndex from '../index.js'

// `useViewport` relies on matchMedia, which jsdom does not implement. A stub
// that never matches (`matches: false`) keeps the hook at its SSR fallback
// 'lg' — what these tests measure is PLACEMENT, not breakpoint behaviour.
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

const surface = {
  id: 's1',
  blocks: [
    {
      id: 'nav',
      type: 'section',
      props: {},
      layout: { span: { xs: 4 }, widthScope: { xs: 'viewport' } },
    },
    { id: 'body', type: 'section', props: {} },
  ],
} as never

describe('widthScope placement escape', () => {
  it('a viewport-scoped block is a SIBLING of the measured container, not its child', () => {
    const { container } = render(<SurfaceRenderer surface={surface} />)
    const root = container.querySelector('[data-pw-surface]') as HTMLElement
    const measure = root.querySelector('[data-pw-measure]') as HTMLElement
    const nav = root.querySelector('[data-block-id="nav"]') as HTMLElement
    expect(measure).not.toBeNull()
    expect(nav).not.toBeNull()
    expect(measure.contains(nav)).toBe(false)
  })

  it('the measure sits on the inner container, not the ROOT', () => {
    const { container } = render(<SurfaceRenderer surface={surface} />)
    const root = container.querySelector('[data-pw-surface]') as HTMLElement
    const measure = root.querySelector('[data-pw-measure]') as HTMLElement
    expect(root.style.maxWidth).toBe('')
    expect(measure.style.maxWidth).toBe('var(--pw-layout-container-max-width)')
    expect(measure.style.margin).toContain('auto')
  })

  it('stamps a viewport-scoped block for audits', () => {
    const { container } = render(<SurfaceRenderer surface={surface} />)
    const nav = container.querySelector('[data-block-id="nav"]') as HTMLElement
    expect(nav.getAttribute('data-pw-width-scope')).toBe('viewport')
  })

  it('a block without a declaration stays INSIDE the measured container and carries no stamp', () => {
    const { container } = render(<SurfaceRenderer surface={surface} />)
    const measure = container.querySelector('[data-pw-measure]') as HTMLElement
    const body = measure.querySelector('[data-block-id="body"]') as HTMLElement
    expect(body).not.toBeNull()
    expect(body.getAttribute('data-pw-width-scope')).toBeNull()
  })

  it('viewport-scoped chrome inside a row is not stretched to an equal column', () => {
    const rowSurface = {
      id: 's2',
      blocks: [
        {
          id: 'row',
          type: 'container',
          props: { direction: 'row' },
          children: [
            {
              id: 'rail',
              type: 'section',
              props: {},
              layout: { span: { xs: 4 }, widthScope: { xs: 'viewport' } },
            },
            { id: 'main', type: 'section', props: {} },
          ],
        },
      ],
    } as never
    const { container } = render(<SurfaceRenderer surface={rowSurface} />)
    const rail = container.querySelector('[data-block-id="rail"]') as HTMLElement
    expect(rail.style.flexGrow).toBe('0')
    expect(rail.style.flexBasis).toBe('auto')
  })

  it('does not export isShellBlock', () => {
    const mod = renderIndex
    expect('isShellBlock' in mod).toBe(false)
  })
})

// 3.11 (measured on staging): a frame copied by hand without the foundation's
// `widthScope` on its root was drawn inside the measure, so at 1440px the
// whole app, navbar included, was boxed at the theme's 1200px.
describe('an app layout frame is never boxed by the container width', () => {
  it('a frame root that states no widthScope — and its navbar — sit outside the measure', () => {
    const layout = {
      blocks: [
        {
          id: 'frame',
          type: 'section',
          props: {},
          children: [
            { id: 'bar', type: 'section', props: {} },
            { id: 'main', type: 'section', props: {}, style: { maxWidth: 'var(--pw-layout-container-max-width)' }, children: [{ type: PAGE_SLOT_TYPE }] },
          ],
        },
      ],
    }
    const page = {
      id: 'home',
      appearance: { config: { theme: { layout: { containerMaxWidth: '1200px' } } } },
      blocks: [{ id: 'hello', type: 'section', props: {} }],
    }
    const { receipt } = assembleIntoLayout(layout as never, page as never, { currentHref: '/' })
    const { container } = render(<SurfaceRenderer surface={receipt as never} />)
    const root = container.querySelector('[data-pw-surface]') as HTMLElement
    const frame = root.querySelector('[data-block-id="frame"]') as HTMLElement
    const bar = root.querySelector('[data-block-id="bar"]') as HTMLElement
    expect(frame).not.toBeNull()
    expect(bar).not.toBeNull()
    expect(root.querySelector('[data-pw-measure]')).toBeNull()
    expect(frame.closest('[data-pw-measure]')).toBeNull()
    expect(frame.getAttribute('data-pw-width-scope')).toBe('viewport')
    // The page's own blocks are still drawn, inside the frame.
    expect(frame.querySelector('[data-block-id="hello"]')).not.toBeNull()
  })
})
