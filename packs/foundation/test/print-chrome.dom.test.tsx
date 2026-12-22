/**
 * App chrome is left off paper: the navigation blocks carry
 * `data-pw-print="hide"`, which the build's print rules hide (cli theme.css).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { PaginationBlock } from '../atoms/blocks/control/pagination/component.js'
import { TableOfContentsBlock } from '../atoms/blocks/layout/table-of-contents/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const draw = (C: unknown, type: string, props: Record<string, unknown>) => {
  const Comp = C as React.FC<Record<string, unknown>>
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  ).container
}

describe('chrome is not printed', () => {
  const cases: [unknown, string, Record<string, unknown>][] = [
    [NavbarBlock, 'navbar', { brand: 'Shop', links: [{ label: 'Home', href: '/' }] }],
    [BottomBarBlock, 'bottom-bar', { items: [{ label: 'Home', href: '/', icon: 'home' }] }],
    [PaginationBlock, 'pagination', { totalPages: 3, currentPage: 1 }],
    [TableOfContentsBlock, 'table-of-contents', { title: 'On this page', items: [{ label: 'A', href: '#a' }] }],
  ]
  for (const [C, type, props] of cases) {
    it(`${type} carries data-pw-print="hide" on its root`, () => {
      const root = draw(C, type, props).querySelector(`[data-block-type="${type}"]`)
      expect(root?.getAttribute('data-pw-print')).toBe('hide')
    })
  }
})
