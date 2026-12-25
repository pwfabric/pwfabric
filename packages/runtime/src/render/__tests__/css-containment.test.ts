/**
 * Nothing written into a surface's generated stylesheets can leave its own rule:
 * not a value, a property name, a selector, a keyframe or a block id.
 *
 * @module @pwfabric/runtime/render/__tests__/css-containment
 */

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { blockConditionalStatesCss } from '../conditional-states-css.js'
import { buildDarkThemeCss } from '../dark-theme-css.js'
import { blockGroupStatesCss } from '../group-states-css.js'
import { buildKeyframesCss } from '../keyframes-css.js'
import { blockResponsiveStyleCss } from '../responsive-style-css.js'
import { blockStatesCss } from '../states-css.js'
import { blockVisibilityCss } from '../visibility-css.js'

const ESCAPES = ['red}body{display:none}x{y:z', 'red;}header{display:none', '"\n}body{display:none}', 'url(a"){}body{}', '</style><script>', 'calc(1px']
const ROOT = '[data-pw-surface="s"] [data-block-id="b"]'

let warn: MockInstance
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('a value that could end its rule is left out, and said', () => {
  it.each(ESCAPES)('%j', (bad) => {
    expect(blockStatesCss('b', { hover: { color: bad, opacity: '1' } }, 's')).toBe(`${ROOT}:not([data-block-wrapper]):hover{opacity:1}`)
    expect(blockStatesCss('b', { hover: { color: bad } }, 's')).toBe('')
    expect(blockGroupStatesCss('r', 'b', { hover: { color: bad } }, 's')).toBe('')
    expect(blockConditionalStatesCss('b', [{ selector: ':hover', style: { color: bad } }], 's')).toBe('')
    expect(blockResponsiveStyleCss('b', { color: { xs: bad } } as never, 's')).toBe('')
    expect(warn).toHaveBeenCalledTimes(5)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"color" of block "b"')
  })

  it('a property name too', () => {
    expect(blockStatesCss('b', { hover: { 'color:red}body{x': '1' } }, 's')).toBe('')
    expect(blockResponsiveStyleCss('b', { 'x}body{y': { xs: '1' } } as never, 's')).toBe('')
  })

  it('a dark palette with an open bracket does not swallow the rules after it', () => {
    expect(buildDarkThemeCss({ '--a': 'calc(1px', '--b': '1px' }, 's', 'dark')).toBe('[data-pw-surface="s"]{--b:1px !important;color-scheme:dark !important}')
  })
})

describe('responsive values', () => {
  it('a base that is left out does not make the next breakpoint the base', () => {
    const css = blockResponsiveStyleCss('b', { color: { xs: 'red}', md: 'blue' } } as never, 's')
    expect(css).toBe(`@media (min-width:768px){${ROOT}:not([data-block-wrapper]){color:blue !important}}`)
  })

  it('numbers, addresses and gradients are written as they are', () => {
    const css = blockResponsiveStyleCss('b', { order: { xs: 2 }, backgroundImage: { xs: 'url("data:image/png;base64,iVBO==")', md: 'linear-gradient(90deg, var(--a), #fff)' } } as never, 's')
    expect(css).toContain('order:2 !important')
    expect(css).toContain('background-image:url("data:image/png;base64,iVBO==") !important')
    expect(css).toContain('background-image:linear-gradient(90deg, var(--a), #fff) !important')
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('conditional state selectors', () => {
  const css = (selector: string): string => blockConditionalStatesCss('b', [{ selector, style: { color: 'red' } }], 's')

  it('every selector of a list is attached to the block', () => {
    const root = `${ROOT}:not([data-block-wrapper])`
    expect(css(':hover, :checked')).toBe(`${root}:hover,${root}:checked{color:red !important}`)
    expect(css(':is(:hover, :focus) > a[href="x,y"]')).toBe(`${root}:is(:hover, :focus) > a[href="x,y"]{color:red !important}`)
  })

  it.each([':hover,body', ':hover,header,[role=alert]', ':hover{}body', ':hover}body', ':hover/*', '[a="', ':is(a', ':hover, :x\\ ,b', ':hover\\'])('%j is left out', (selector) => {
    expect(css(selector)).toBe('')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('a space that ends an escape is kept, so the brace after it stays a brace', () => {
    expect(css(':hover, :x\\ ')).toMatch(/:x\\ \{color:red !important\}$/)
  })
})

describe('keyframes', () => {
  it('a body that closes the rule, or a name that opens one, is left out', () => {
    expect(
      buildKeyframesCss({
        a: 'from{opacity:0}} header{display:none} @keyframes b{to{opacity:1}',
        'c{}body': 'to{opacity:1}',
        d: 'to{opacity:1',
        ok: 'to{opacity:1}',
      })
    ).toBe('@keyframes pw-kf-ok{to{opacity:1}}')
    expect(warn).toHaveBeenCalledTimes(3)
  })
})

describe('ids', () => {
  it('a newline in an id does not end the selector’s string', () => {
    const css = blockVisibilityCss('x\n]{} header{display:none} ', ['xs', 'sm', 'md', 'lg', 'xl', '2xl'], 's\r')
    expect(css).toBe('[data-pw-surface="s\\d "] [data-block-id="x\\a ]{} header{display:none} "]{display:none !important}')
  })
})
