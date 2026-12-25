/**
 * control.avatar's `backgroundColor` colours the initials circle the visitor
 * sees, not only the clipped container behind it; `fallbackColor` and the
 * hashed theme pair stay the fallbacks, and a set colour gets ink chosen against
 * that colour (black or white by its luminance), never the brand's on-colour.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolveBlockExpressions } from '@pwfabric/runtime'
import { AvatarBlock } from '../atoms/blocks/control/avatar/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>
function circle(props: Record<string, unknown>): HTMLElement {
  const Comp = AvatarBlock as unknown as AnyBlock
  const c = render(
    <Comp props={applied('avatar', props)} block={{ id: 'a', type: 'avatar', props, layout: {} }} context={{ interactionMode: 'live' }} />,
  ).container
  return c.querySelector('[data-block-type="avatar"] > div') as HTMLElement
}

const drawn = (props: Record<string, unknown>): string => {
  const Comp = AvatarBlock as unknown as AnyBlock
  return renderToStaticMarkup(<Comp props={applied('avatar', props)} block={{ id: 'a', type: 'avatar', props, layout: {} }} context={{ interactionMode: 'live' }} />)
}

describe('avatar colour', () => {
  it('backgroundColor colours the initials circle', () => {
    const el = circle({ name: 'Ada Lovelace', backgroundColor: 'var(--pw-color-secondary)' })
    expect(el.style.backgroundColor).toBe('var(--pw-color-secondary)')
    // jsdom cannot parse relative colour syntax: read the declared value.
    expect(el.getAttribute('style')).toContain('color: color(from var(--pw-color-secondary) srgb-linear')
    expect(el.getAttribute('style')).not.toContain('text-on-primary')
  })
  it('initials on a light app fill (primary-subtle) are not the brand on-colour (b13: white on #f8dccc, 1.3:1)', () => {
    const el = circle({ name: 'Ayla Korkmaz', size: 'lg', backgroundColor: 'var(--pw-color-primary-subtle)' })
    expect(el.getAttribute('style')).toContain('color: color(from var(--pw-color-primary-subtle) srgb-linear calc((0.179 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000)')
  })
  it('fallbackColor alone: the ink is chosen against it', () => {
    expect(circle({ name: 'Ada', fallbackColor: 'var(--pw-color-accent)' }).getAttribute('style')).toContain('color: color(from var(--pw-color-accent) srgb-linear')
  })
  it('backgroundColor wins over fallbackColor', () => {
    const el = circle({ name: 'Ada', backgroundColor: 'var(--pw-color-accent)', fallbackColor: 'var(--pw-color-primary)' })
    expect(el.style.backgroundColor).toBe('var(--pw-color-accent)')
  })
  it('fallbackColor still applies alone', () => {
    expect(circle({ name: 'Ada', fallbackColor: 'var(--pw-color-accent)' }).style.backgroundColor).toBe('var(--pw-color-accent)')
  })
  it('fallbackColor takes the colour of a record', async () => {
    const m = (await import('../atoms/blocks/control/avatar/manifest.json', { with: { type: 'json' } })).default
    expect(m.definition.props.find((p) => p.name === 'fallbackColor')?.bindable).toBe(true)
    const row = { name: 'Ada', color: '#0a7d55' }
    const [block] = resolveBlockExpressions([{ id: 'a', type: 'avatar', props: { name: '{{item.name}}', fallbackColor: '{{item.color}}' }, layout: {} }] as never, { item: row })
    const html = drawn(block!.props as Record<string, unknown>)
    expect(html).toContain('background-color:#0a7d55')
    expect(html).toContain('color:color(from #0a7d55 srgb-linear')
  })
  it.each([
    '#abc', '#AABBCC80', 'Tomato', 'transparent', 'currentColor', 'AccentColor', 'rgb(10, 20, 30)', 'rgba(10,20,30,.5)', 'rgb(10 20 30 / 50%)', 'hsl(210deg 40% 50%)',
    'oklch(0.7 0.1 200)', 'color(display-p3 1 0.5 0)', 'var(--pw-color-accent)', 'var(--pw-color-accent, #fff)', 'var(--a, var(--b, rgb(1, 2, 3)))',
    'color-mix(in srgb, var(--pw-color-primary) 20%, white)', 'light-dark(#fff, #000)', 'rgb(from var(--pw-color-primary) r g b / 50%)', 'hsl(var(--brand-hsl))',
  ])('a colour is written: %s', (color) => {
    expect(drawn({ name: 'Ada', fallbackColor: color })).toContain(`background-color:${color};`)
  })
  it.each([
    'red; background: url(https://example.com/x)', 'red;', 'red}', 'red !important', 'url(https://example.com/x)', 'rgb(1,2,3) url(//example.com/x)', 'var(--a, url(//example.com/x))',
    'var(--a); color: red', 'color-mix(in srgb, url(x), red)', 'rgb(from url(x) r g b)', 'rgb(1, 2)', 'rgb(1,2,3', '#12', '#12345', 'banana', 'inherit', 'linear-gradient(red, blue)',
    'red/**/', 'r\\65 d', '', ' ', 'Sales', 12, true, null, { color: 'red' }, ['red'], `var(--${'a'.repeat(5000)})`,
  ])('a value that is no colour is never written, and the theme draws: %j', (value) => {
    // Drawn to text, as the build's first frame is: no browser there refuses a bad declaration.
    expect(drawn({ name: 'Ada', fallbackColor: value })).toBe(drawn({ name: 'Ada' }))
    expect(drawn({ fallbackColor: value })).toBe(drawn({}))
  })
  it('with neither, two names may differ (theme pair)', () => {
    const bg = circle({ name: 'Ada' }).style.backgroundColor
    expect(bg).toMatch(/^var\(--pw-color-(primary|accent)\)$/)
  })
  it('the manifest tells the author when to set it', async () => {
    const m = (await import('../atoms/blocks/control/avatar/manifest.json', { with: { type: 'json' } })).default as { knowledge: Record<string, unknown> }
    expect(JSON.stringify(m.knowledge)).toMatch(/set a colour when avatars should look alike/i)
  })
})
