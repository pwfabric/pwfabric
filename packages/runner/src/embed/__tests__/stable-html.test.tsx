// @vitest-environment jsdom
/**
 * Raw HTML a block writes keeps its nodes through the update the runner
 * applies after hydration (pwapp-format §2.5): payments-api-docs' prose
 * paragraph and every inline SVG icon were thrown away and parsed again.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import { renderToString } from 'react-dom/server'
import { renderFat } from '../fat.js'
import { createSurfaceElement } from '../render-core.js'
import { blockJsxRuntime, blockReact, stableHtml, stableHtmlProps, STABLE_HTML_MAX } from '../stable-html.js'
import type { RenderableSurface } from '@pwfabric/contracts'
import type { BlockComponentProps } from '@pwfabric/runtime'

/**
 * Runs `work` inside React's `act`, so the hydration or update it starts has
 * committed when this resolves. A fixed sleep here was not enough on a busy
 * machine: an update still pending looked like "the nodes were kept".
 */
async function committed(work: () => void): Promise<void> {
  const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const before = g.IS_REACT_ACT_ENVIRONMENT
  g.IS_REACT_ACT_ENVIRONMENT = true
  try {
    await React.act(async () => {
      work()
    })
  } finally {
    g.IS_REACT_ACT_ENVIRONMENT = before
  }
}

const surface = (content: string): RenderableSurface =>
  ({ id: 'srf_html', blocks: [{ id: 'p1', type: 'prose', props: { content }, layout: { span: { xs: 4 } } }] }) as unknown as RenderableSurface

/** A prose-like block: builds its `{ __html }` in render, as packs do. */
function proseWith(jsx: typeof ReactJsxRuntime.jsx) {
  return function Prose({ props }: BlockComponentProps): React.ReactElement {
    return jsx('div', { 'data-prose': '', dangerouslySetInnerHTML: { __html: `<p>${String(props.content)}</p>` } }) as React.ReactElement
  }
}

let container: HTMLDivElement | null = null
afterEach(() => container?.remove())

async function hydrateThenUpdate(
  component: (p: BlockComponentProps) => React.ReactElement,
  updatedContent = 'Hello'
): Promise<{ kept: boolean; text: string }> {
  container = document.createElement('div')
  document.body.appendChild(container)
  const opts = { surface: surface('Hello'), components: { prose: component }, interactionMode: 'inert' as const }
  container.innerHTML = renderToString(createSurfaceElement(opts))
  const painted = container.querySelector('[data-prose] p')
  let handle!: ReturnType<typeof renderFat>
  await committed(() => {
    handle = renderFat(container!, { ...opts, hydrate: true })
  })
  // The visit's own inputs, as the runner applies them: a new surface object, the same content.
  await committed(() => handle.update({ ...opts, surface: surface(updatedContent) }))
  const now = container.querySelector('[data-prose] p')
  handle.unmount()
  return { kept: painted !== null && now === painted, text: now?.textContent ?? '' }
}

describe('raw HTML a block writes', () => {
  it('keeps the painted nodes through the update after hydration (block React)', async () => {
    const runtime = blockJsxRuntime(ReactJsxRuntime)
    const result = await hydrateThenUpdate(proseWith(runtime.jsx))
    expect(result).toEqual({ kept: true, text: 'Hello' })
  })

  it('React 19.3 itself keeps it for a new object with the same text (the block React is a second guard)', async () => {
    // React 19.2 wrote innerHTML for every new `{ __html }` object, which is why the
    // block React exists. 19.3 compares the previous `__html` text first
    // ("Avoid setting innerHTML when it hasn't changed", react 19.3.0 notes).
    const result = await hydrateThenUpdate(proseWith(ReactJsxRuntime.jsx))
    expect(result).toEqual({ kept: true, text: 'Hello' })
  })

  it('still rewrites it when the text changed', async () => {
    const result = await hydrateThenUpdate(proseWith(ReactJsxRuntime.jsx), 'Changed')
    expect(result).toEqual({ kept: false, text: 'Changed' })
  })

  it('createElement on the block React does the same, and the namespace is its own default', () => {
    const R = blockReact(React)
    const a = R.createElement('div', { dangerouslySetInnerHTML: { __html: '<b>x</b>' } })
    const b = R.createElement('div', { dangerouslySetInnerHTML: { __html: '<b>x</b>' } })
    expect((a.props as { dangerouslySetInnerHTML: unknown }).dangerouslySetInnerHTML).toBe(
      (b.props as { dangerouslySetInnerHTML: unknown }).dangerouslySetInnerHTML
    )
    expect((R as unknown as { default: unknown }).default).toBe(R)
    expect(R.useState).toBe(React.useState)
  })

  it('leaves every other prop and an unusual raw-HTML value alone', () => {
    const plain = { id: 'x' }
    expect(stableHtmlProps(plain)).toBe(plain)
    const extra = { dangerouslySetInnerHTML: { __html: 'a', other: 1 } }
    expect(stableHtmlProps(extra)).toBe(extra)
    const notText = { dangerouslySetInnerHTML: { __html: 3 } }
    expect(stableHtmlProps(notText)).toBe(notText)
    expect(stableHtmlProps(null)).toBe(null)
    const once = stableHtmlProps({ title: 't', dangerouslySetInnerHTML: { __html: 'q' } })
    expect(once).toEqual({ title: 't', dangerouslySetInnerHTML: { __html: 'q' } })
    expect(stableHtmlProps(once)).toBe(once)
  })

  it('remembers a bounded number of strings', () => {
    const first = stableHtml('first-of-many')
    for (let i = 0; i <= STABLE_HTML_MAX; i++) stableHtml(`s${i}`)
    expect(stableHtml('first-of-many')).not.toBe(first)
    expect(stableHtml('first-of-many')).toEqual(first)
  })
})
