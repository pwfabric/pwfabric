/**
 * accordion: an item's body can be rich content, and an item can carry a
 * status line.
 *
 * FAQ answers and policy summaries are kept as HTML (lists, links, bold); an
 * accordion drew `content` as text, so the tags showed or the structure was
 * lost. `contentFormat: "html"` draws it through the same sanitizer as prose;
 * children fill the items' bodies in order, as tabs' children fill its panels.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { AccordionBlock } from '../atoms/blocks/container/accordion/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
type AnyBlock = React.FC<Record<string, unknown>>

function draw(props: Record<string, unknown>, children?: React.ReactNode, context: Record<string, unknown> = {}): HTMLElement {
  const Comp = AccordionBlock as unknown as AnyBlock
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied('accordion', props)} block={{ id: 'acc', type: 'accordion', props, layout: {} }} context={{ interactionMode: 'live', ...context }}>
        {children}
      </Comp>
    </BehaviorSurfaceProvider>,
  ).container
}

const html = '<p>Send it <strong>before</strong> Friday:</p><ul><li>the form</li><li><a href="/policy">the policy</a></li></ul><script>alert(1)</script><img src="x" onerror="alert(1)">'

describe('accordion: rich bodies', () => {
  it('contentFormat html draws the body as sanitised HTML', () => {
    const c = draw({ items: [{ id: 'a', title: 'When?', content: html }], contentFormat: 'html', openAll: true })
    const body = c.querySelector('#acc-panel-a')!
    expect(body.querySelector('strong')?.textContent).toBe('before')
    expect(body.querySelectorAll('li')).toHaveLength(2)
    expect(body.querySelector('a')?.getAttribute('href')).toBe('/policy')
    expect(body.querySelector('script')).toBeNull()
    expect(body.querySelector('img')?.getAttribute('onerror')).toBeNull()
    expect(body.textContent).not.toContain('<strong>')
  })
  it('a link in the body is written by the app router (appHref)', () => {
    const c = draw({ items: [{ id: 'a', title: 'When?', content: html }], contentFormat: 'html' }, undefined, { appHref: (p: string) => `/app${p}` })
    expect(c.querySelector('#acc-panel-a a')?.getAttribute('href')).toBe('/app/policy')
  })
  it('without contentFormat the body stays text (guard: tags are shown, never parsed)', () => {
    const c = draw({ items: [{ id: 'a', title: 'When?', content: '<b>x</b>' }], openAll: true })
    expect(c.querySelector('#acc-panel-a b')).toBeNull()
    expect(c.querySelector('#acc-panel-a')?.textContent).toContain('<b>x</b>')
  })
  it('children fill the items’ bodies in order, after any content', () => {
    const c = draw(
      { items: [{ id: 'a', title: 'One', content: 'Lead.' }, { id: 'b', title: 'Two' }] },
      [<p key="1" data-kid="1">First body</p>, <p key="2" data-kid="2">Second body</p>],
    )
    expect(c.querySelector('#acc-panel-a [data-kid="1"]')).toBeTruthy()
    expect(c.querySelector('#acc-panel-a')?.textContent).toBe('Lead.First body')
    expect(c.querySelector('#acc-panel-b [data-kid="2"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Two/ }))
    expect(screen.getByRole('button', { name: /Two/ }).getAttribute('aria-expanded')).toBe('true')
  })
})

describe('accordion: a status line per item', () => {
  it('shows the item’s status beside its title, toned, and keeps the button name the title’s', () => {
    const c = draw({ items: [{ id: 'a', title: 'Leave policy', content: 'x', status: 'Read', statusTone: 'success' }, { id: 'b', title: 'Travel', content: 'y' }] })
    const chip = c.querySelector<HTMLElement>('#acc-header-a [data-pw-accordion-status]')!
    expect(chip.textContent).toBe('Read')
    expect(chip.getAttribute('data-tone')).toBe('success')
    expect(chip.style.color).toContain('--pw-color-success')
    expect(c.querySelector('#acc-header-b [data-pw-accordion-status]')).toBeNull()
  })
})
