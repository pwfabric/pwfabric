/** text.text's `color` takes a binding, and only a colour reaches the page. */
import { describe, expect, it } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolveBlockExpressions } from '@pwfabric/runtime'
import { TextBlock } from '../atoms/blocks/text/text/component.js'
import manifest from '../atoms/blocks/text/text/manifest.json' with { type: 'json' }

const drawn = (props: Record<string, unknown>): string => {
  const Comp = TextBlock as unknown as React.FC<Record<string, unknown>>
  return renderToStaticMarkup(<Comp props={{ content: 'x', ...props }} block={{ id: 't', type: 'text', props, layout: {} }} context={{ interactionMode: 'live' }} />)
}

describe('text colour', () => {
  it('follows the row it is bound to', () => {
    expect(manifest.definition.props.find((p) => p.name === 'color')?.bindable).toBe(true)
    const props = { content: '{{item.change}}', color: "{{item.change < 0 ? 'var(--pw-color-error)' : 'var(--pw-color-success)'}}" }
    const of = (change: number): string => {
      const [block] = resolveBlockExpressions([{ id: 't', type: 'text', props, layout: {} }] as never, { item: { change } })
      return drawn(block!.props as Record<string, unknown>)
    }
    expect(of(-2)).toContain('color:var(--pw-color-error)')
    expect(of(3)).toContain('color:var(--pw-color-success)')
  })
  it('draws the theme colour for a value that is no colour, and writes nothing of it', () => {
    for (const color of [undefined, null, '', 3, 'redd', 'red;position:fixed', 'url(https://x.test/a)']) {
      const html = drawn({ color })
      expect(html).toContain('color:var(--pw-color-text)')
      expect(html).not.toMatch(/position:fixed|url\(/)
    }
  })
  it('keeps what a page may write', () => {
    for (const color of ['#0a7d55', 'inherit', 'currentColor', 'rgb(0 0 0 / 50%)', 'var(--pw-color-text-muted, #666)', 'color-mix(in srgb, var(--pw-color-text) 60%, transparent)']) expect(drawn({ color })).toContain(`color:${color}`)
  })
})
