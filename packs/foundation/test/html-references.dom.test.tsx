/**
 * Numeric character references that name no character (zero, a surrogate,
 * past U+10FFFF) are read as U+FFFD, as a browser reads them. They threw a
 * RangeError in the decoder, so one stored `&#99999999;` broke every page
 * that drew the HTML around it.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { codePointText, contentHeadings, safeUrl, sanitizeHtml } from '../atoms/lib/_shared-html.js'
import { ProseBlock } from '../atoms/blocks/text/prose/component.js'
import { TableOfContentsBlock } from '../atoms/blocks/layout/table-of-contents/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
const BAD = ['&#99999999;', '&#x110000;', '&#xFFFFFFFFFF;', '&#55296;', '&#xDFFF;', '&#0;', '&#x0;']

describe('numeric references that name no character', () => {
  it('codePointText gives U+FFFD for zero, a surrogate and past U+10FFFF; the character otherwise', () => {
    for (const n of [0, -1, 0xd800, 0xdfff, 0x110000, 99999999, NaN, 1.5]) expect(codePointText(n)).toBe('\uFFFD')
    expect(codePointText(0x61)).toBe('a')
    expect(codePointText(0x1f600)).toBe('😀')
  })
  it('in an attribute: the sanitizer does not throw, and no scheme slips through', () => {
    for (const ref of BAD) {
      expect(() => sanitizeHtml(`<a href="java${ref}script:alert(1)">x</a>`)).not.toThrow()
      expect(() => safeUrl(`${ref}javascript:alert(1)`)).not.toThrow()
      expect(sanitizeHtml(`<a href="javascript${ref}:alert(1)">x</a>`)).not.toContain('javascript:')
    }
    expect(safeUrl('jav&#x61;script:alert(1)')).toBeNull()
  })
  it('in a heading: the table of contents reads it, and prose and the list still draw', () => {
    for (const ref of BAD) {
      expect(() => contentHeadings(`<h2>A ${ref} B</h2>`)).not.toThrow()
      expect(contentHeadings(`<h2>A ${ref} B</h2>`)[0]?.text).toBe('A \uFFFD B')
    }
    const body = `<h2>Rules &#99999999; &#xD800;</h2><p>x</p>`
    const C = ProseBlock as unknown as React.FC<Record<string, unknown>>
    const T = TableOfContentsBlock as unknown as React.FC<Record<string, unknown>>
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        <C props={applied('prose', { content: body })} block={{ id: 'p', type: 'prose', props: {}, layout: {} }} context={{ interactionMode: 'live' }} />
        <T props={applied('table-of-contents', { title: 'T', content: body })} block={{ id: 't', type: 'table-of-contents', props: {}, layout: {} }} context={{ interactionMode: 'live' }} />
      </BehaviorSurfaceProvider>,
    )
    const id = container.querySelector('h2')?.id
    expect(id).toBe('rules')
    expect(container.querySelector('[data-pw-toc] a')?.getAttribute('href')).toBe(`#${id}`)
  })
})
