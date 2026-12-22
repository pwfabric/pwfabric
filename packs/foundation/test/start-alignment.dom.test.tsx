/**
 * Text starts where the page's language starts it. `section` forced
 * `text-align: left` and a table column without `align` stood left, so a
 * right-to-left page (Arabic, Hebrew) read from the wrong edge. Both default
 * to `start` now; `left` and `right` still mean those sides.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { SectionBlock } from '../atoms/blocks/layout/section/component.js'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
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

describe('start, not left', () => {
  it('section aligns its text to the start by default, and keeps an explicit side', () => {
    const aligned = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('*')].map((e) => e.style.textAlign).filter(Boolean)
    expect(aligned(draw(SectionBlock, 'section', {}))).not.toContain('left')
    expect(aligned(draw(SectionBlock, 'section', {}))).toContain('start')
    cleanup()
    expect(aligned(draw(SectionBlock, 'section', { textAlign: 'center' }))).toContain('center')
  })
  it('a table column without align starts at the start; right stays right', () => {
    const c = draw(TableBlock, 'table', { columns: [{ key: 'a', header: 'A' }, { key: 'n', header: 'N', align: 'right' }], data: [{ a: 'x', n: 1 }] })
    const [th1, th2] = [...c.querySelectorAll<HTMLElement>('th')]
    const [td1, td2] = [...c.querySelectorAll<HTMLElement>('td')]
    expect([th1!.style.textAlign, td1!.style.textAlign]).toEqual(['start', 'start'])
    expect([th2!.style.textAlign, td2!.style.textAlign]).toEqual(['right', 'right'])
    expect(c.innerHTML).not.toContain('text-align: left !important')
  })
})
