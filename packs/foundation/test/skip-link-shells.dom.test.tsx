/**
 * Every frame offers a keyboard visitor a way past its navigation: the first
 * bar BEFORE the page (a navbar, or an app rail when no navbar leads) sets
 * `skipTo` to the main landmark's id, and only that one (one skip link per
 * page). A bottom bar comes after the page in keyboard order and needs none.
 * The app rail draws the link itself, first, at every width, in the app's word.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { applied } from '../../test-support/applied-props.js'

type Node = { id?: string; type: string; props?: Record<string, unknown>; children?: Node[] }
const PATTERNS = join(__dirname, '..', 'atoms', 'patterns')
const frames = readdirSync(PATTERNS)
  .filter((f) => /^(layout|shell)-.*\.json$/.test(f))
  .map((f) => ({ f, snippet: (JSON.parse(readFileSync(join(PATTERNS, f), 'utf8')) as { snippet: Node }).snippet }))
const inOrder = (n: Node): Node[] => [n, ...(n.children ?? []).flatMap(inOrder)]
const BARS = new Set(['navbar', 'app-rail', 'bottom-bar', 'sidebar'])

describe('every frame has a main landmark and one skip link to it', () => {
  it('there are frames to check', () => expect(frames.length).toBeGreaterThanOrEqual(20))

  it.each(frames)('$f', ({ snippet }) => {
    const order = inOrder(snippet)
    const mains = order.filter((n) => n.props?.landmark === 'main')
    expect(mains).toHaveLength(1)
    const main = mains[0]!
    expect(main.id).toMatch(/^\{\{ID\}\}-[a-z]+$/)
    const before = order.slice(0, order.indexOf(main)).filter((n) => BARS.has(n.type))
    const withSkip = order.filter((n) => typeof n.props?.skipTo === 'string')
    if (before.length === 0) {
      // A frame with no bar before the page (chrome-less): nothing to skip.
      expect(withSkip).toHaveLength(0)
      return
    }
    // One link, on the first navbar or rail before the page, naming the main landmark.
    expect(withSkip).toHaveLength(1)
    const first = before.find((n) => n.type === 'navbar' || n.type === 'app-rail')!
    expect(withSkip[0]).toBe(first)
    expect(first.props!.skipTo).toBe(main.id)
  })
})

afterEach(cleanup)

function rail(props: Record<string, unknown>, viewport: string, words?: Record<string, string>) {
  const p = { items: [{ label: 'Home', href: '/', icon: 'home' }, { label: 'Tasks', href: '/tasks', icon: 'check' }], ...props }
  const C = AppRailBlock as unknown as React.FC<Record<string, unknown>>
  const tree = (
    <BehaviorSurfaceProvider surfaceId="t">
      <C props={applied('app-rail', p)} block={{ id: 'r', type: 'app-rail', props: p, layout: {} }} context={{ interactionMode: 'live', viewport }} />
    </BehaviorSurfaceProvider>
  )
  return render(words ? <AppMessagesContext.Provider value={words}>{tree}</AppMessagesContext.Provider> : tree).container
}

describe('the app rail draws the skip link first', () => {
  it.each(['lg', 'xs'])('at %s: the first link is the skip link, in the app\'s word', (viewport) => {
    const c = rail({ skipTo: 'page' }, viewport, { 'ui.skipToContent': 'İçeriğe geç', 'ui.nav.rail': 'Uygulama' })
    const first = c.querySelector('a')!
    expect(first.hasAttribute('data-pw-skip-link')).toBe(true)
    expect(first.getAttribute('href')).toBe('#page')
    expect(first.textContent).toBe('İçeriğe geç')
  })

  it('the app\'s skipLinkLabel wins over the message', () => {
    const c = rail({ skipTo: 'page', skipLinkLabel: 'Skip the menu' }, 'lg', { 'ui.skipToContent': 'Skip' })
    expect(c.querySelector('[data-pw-skip-link]')!.textContent).toBe('Skip the menu')
  })

  it('no skipTo, a bad id or no word: no link', () => {
    expect(rail({}, 'lg', { 'ui.skipToContent': 'Skip' }).querySelector('[data-pw-skip-link]')).toBeNull()
    cleanup()
    expect(rail({ skipTo: 'bad id' }, 'lg', { 'ui.skipToContent': 'Skip' }).querySelector('[data-pw-skip-link]')).toBeNull()
    cleanup()
    expect(rail({ skipTo: 'page' }, 'lg', {}).querySelector('[data-pw-skip-link]')).toBeNull()
  })
})
