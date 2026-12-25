/**
 * A block that scopes its own `<style>` by its id: whatever the id (or a width
 * bound from data) holds, it stays inside the selector or the condition.
 */
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { cleanup, render } from '@testing-library/react'
import { GridBlock } from '../atoms/blocks/layout/grid/component.js'
import { SplitViewBlock } from '../atoms/blocks/layout/split-view/component.js'
import { ProseBlock } from '../atoms/blocks/text/prose/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

const cssOf = (C: unknown, type: string, id: string, props: Record<string, unknown>): string => {
  const Comp = C as React.FC<Record<string, unknown>>
  const { container } = render(<Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{}} />)
  return [...container.querySelectorAll('style')].map((s) => s.textContent).join('')
}

const BLOCKS = [
  ['grid', GridBlock, { columns: 3, spans: [{ colSpan: 2 }] }, (id: string) => `[data-block-id="${id}"]`],
  ['split-view', SplitViewBlock, {}, (id: string) => `[data-pw-split-root="${id}"]`],
  ['prose', ProseBlock, { content: 'Hello' }, (id: string) => `[data-prose-id="pw-prose-${id}"]`],
] as const

describe.each(BLOCKS)('%s', (type, C, props, selector) => {
  it('escapes an id that would end the selector', () => {
    const css = cssOf(C, type, 'x"\n]{}body{color:red}', props)
    expect(css).toContain(selector('x\\"\\a ]{}body{color:red}'))
    expect(css).not.toContain('x"')
    expect(css).not.toContain('\n]{}')
  })
  it('writes an ordinary id as it is', () => {
    expect(cssOf(C, type, 'hero-1', props)).toContain(selector('hero-1'))
  })
})

it('split-view: a list width that is no number does not reach the container query', () => {
  const css = cssOf(SplitViewBlock, 'split-view', 'a', { listWidth: '1px){}} body{display:none} @container (max-width: 1' })
  expect(css).not.toContain('display:none} @container')
  expect(css).toContain('@container (max-width: 599.98px)')
})
