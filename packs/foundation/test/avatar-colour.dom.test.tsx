/**
 * control.avatar's `backgroundColor` colours the initials circle the visitor
 * sees, not only the clipped container behind it; `fallbackColor` and the
 * hashed theme pair stay the fallbacks, and a set colour gets ink chosen against
 * that colour (black or white by its luminance), never the brand's on-colour.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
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
  it('with neither, two names may differ (theme pair)', () => {
    const bg = circle({ name: 'Ada' }).style.backgroundColor
    expect(bg).toMatch(/^var\(--pw-color-(primary|accent)\)$/)
  })
  it('the manifest tells the author when to set it', async () => {
    const m = (await import('../atoms/blocks/control/avatar/manifest.json', { with: { type: 'json' } })).default as { knowledge: Record<string, unknown> }
    expect(JSON.stringify(m.knowledge)).toMatch(/set a colour when avatars should look alike/i)
  })
})
