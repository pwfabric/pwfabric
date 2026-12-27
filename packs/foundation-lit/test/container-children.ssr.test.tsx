/**
 * The first frame of a container that holds child blocks, drawn as the build
 * draws it: on a server, with no document. (Where there is a document the
 * renderer leaves the children to the browser, so the DOM tests cannot see
 * them in the frame.)
 *
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import * as React from 'react'
import { firstFrameHtml } from './support/first-frame.js'

const Title = (): React.ReactElement => <h3 id="card-title">Seasonal menu</h3>
const card = (props: Record<string, unknown>): string =>
  firstFrameHtml([{ id: 'c', type: 'card', props, children: [{ id: 't', type: 'title' }] }], { extra: { title: Title } })

describe('a card’s first frame holds its children', () => {
  it.each([
    ['no link', {}],
    ['a link named by its heading', { href: '/menu' }],
    ['a link with a name of its own', { href: '/menu', hrefLabel: 'Open the menu' }],
  ])('%s', (_what, props) => {
    const html = card(props)
    expect(/<pw-children data-pw-for="c">(.*?)<\/pw-children>/s.exec(html)?.[1]).toContain('Seasonal menu')
    expect(html.split('Seasonal menu')).toHaveLength(2)
  })
})
