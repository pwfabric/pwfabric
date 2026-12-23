/**
 * table-of-contents: the items can be the headings of a body.
 *
 * An article or a policy kept as one HTML (or Markdown) field has its h2/h3
 * only once it is drawn, and an expression cannot read HTML, so the page could
 * not hand the table of contents its items. With `content` bound to the same
 * field its prose block draws, the block lists that body's headings, linked to
 * the anchors prose writes for them (a heading without an id gets one from its
 * text). Both read the same text, so the first frame already draws the list.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TableOfContentsBlock } from '../atoms/blocks/layout/table-of-contents/component.js'
import { ProseBlock } from '../atoms/blocks/text/prose/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())
type AnyBlock = React.FC<Record<string, unknown>>

function draw(C: unknown, type: string, props: Record<string, unknown>): HTMLElement {
  const Comp = C as AnyBlock
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: type, type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  ).container
}

const links = (c: HTMLElement) => [...c.querySelectorAll<HTMLAnchorElement>('[data-pw-toc] a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('data-pw-level')])
const proseIds = (c: HTMLElement) => [...c.querySelectorAll('h2[id], h3[id]')].map((h) => h.id)

const HTML = '<h1>Leave policy</h1><p>Intro</p><h2>Who may &amp; when</h2><p>x</p><h3>Part-time staff</h3><h2 id="own-anchor">Asking</h2><h2>Who may &amp; when</h2><h4>Deep</h4>'
const MD = '# Guide\n\n## Getting started\n\n```md\n## not a heading\n```\n\n### Install `pwf`\n\n## Options\n\n## Options'

describe('table-of-contents from a body', () => {
  it('lists the h2/h3 of an HTML body, with the anchors prose gives them', () => {
    const toc = draw(TableOfContentsBlock, 'table-of-contents', { title: 'On this page', content: HTML })
    expect(links(toc)).toEqual([
      ['Who may & when', '#who-may-when', '2'],
      ['Part-time staff', '#part-time-staff', '3'],
      ['Asking', '#own-anchor', '2'],
      ['Who may & when', '#who-may-when-2', '2'],
    ])
    cleanup()
    const prose = draw(ProseBlock, 'prose', { content: HTML })
    expect(proseIds(prose)).toEqual(['who-may-when', 'part-time-staff', 'own-anchor', 'who-may-when-2'])
  })
  it('and of a Markdown body, skipping fenced code; github anchors as prose writes them', () => {
    const toc = draw(TableOfContentsBlock, 'table-of-contents', { title: 'On this page', content: MD, anchors: 'github' })
    expect(links(toc).map((l) => l[1])).toEqual(['#getting-started', '#install-pwf', '#options', '#options-1'])
    cleanup()
    const prose = draw(ProseBlock, 'prose', { content: MD, anchors: 'github' })
    expect(proseIds(prose)).toEqual(['getting-started', 'install-pwf', 'options', 'options-1'])
  })
  it('items, when given, win over content (guard)', () => {
    const toc = draw(TableOfContentsBlock, 'table-of-contents', { title: 'T', content: HTML, items: [{ label: 'Only', href: '#only' }] })
    expect(links(toc)).toEqual([['Only', '#only', '2']])
  })
  it('levels picks which headings are listed', () => {
    const toc = draw(TableOfContentsBlock, 'table-of-contents', { title: 'T', content: HTML, levels: [2] })
    expect(links(toc).map((l) => l[0])).toEqual(['Who may & when', 'Asking', 'Who may & when'])
  })
  it('a body without headings draws nothing', () => {
    const toc = draw(TableOfContentsBlock, 'table-of-contents', { title: 'T', content: '<p>Only text</p>' })
    expect(toc.querySelector('[data-pw-toc]')).toBeNull()
  })
})
