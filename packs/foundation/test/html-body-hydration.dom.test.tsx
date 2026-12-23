/**
 * A block that draws markup (`prose`, an `accordion` with
 * `contentFormat: "html"`) shows the visitor's value after hydration, not the
 * build's. The static first paint is drawn at build, so `{{today()}}` in the
 * body is the build day there; the hydrating render resolves it again. React
 * never patches markup set with dangerouslySetInnerHTML during hydration: it
 * kept the build day's body until the content changed again.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ProseBlock } from '../atoms/blocks/text/prose/component.js'
import { AccordionBlock } from '../atoms/blocks/container/accordion/component.js'
import { applied } from '../../test-support/applied-props.js'

type AnyBlock = React.FC<Record<string, unknown>>
let roots: Root[] = []
afterEach(() => {
  for (const r of roots) act(() => r.unmount())
  roots = []
  document.body.innerHTML = ''
})

function block(C: unknown, type: string, props: Record<string, unknown>): React.ReactElement {
  const Comp = C as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}

/** Paints `built` as the build did, then hydrates it with `visited`. */
async function hydrate(built: React.ReactElement, visited: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  host.innerHTML = renderToString(built)
  document.body.appendChild(host)
  await act(async () => {
    roots.push(hydrateRoot(host, visited, { onRecoverableError: () => undefined }))
  })
  return host
}

describe('a markup body hydrates to the visitor\'s value', () => {
  it('prose', async () => {
    const host = await hydrate(
      block(ProseBlock, 'prose', { content: 'Open on 2026-12-01.' }),
      block(ProseBlock, 'prose', { content: 'Open on 2026-12-23.' }),
    )
    expect(host.querySelector('[data-prose-id]')!.textContent).toContain('2026-12-23')
    expect(host.textContent).not.toContain('2026-12-01')
  })

  it('prose with the same body is left as painted', async () => {
    const props = { content: '## Hours\n\nOpen today.' }
    const host = await hydrate(block(ProseBlock, 'prose', props), block(ProseBlock, 'prose', props))
    const body = host.querySelector('[data-prose-id]')!
    const heading = body.querySelector('h2')
    await act(async () => undefined)
    expect(body.querySelector('h2')).toBe(heading)
  })

  it('an accordion with an HTML body', async () => {
    const items = (day: string) => [{ id: 'a', title: 'When?', content: `<p>Open on ${day}.</p>` }]
    const host = await hydrate(
      block(AccordionBlock, 'accordion', { items: items('2026-12-01'), contentFormat: 'html', openAll: true }),
      block(AccordionBlock, 'accordion', { items: items('2026-12-23'), contentFormat: 'html', openAll: true }),
    )
    expect(host.textContent).toContain('2026-12-23')
    expect(host.textContent).not.toContain('2026-12-01')
  })
})
