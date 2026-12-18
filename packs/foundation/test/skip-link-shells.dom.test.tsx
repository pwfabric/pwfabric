/**
 * The app rail draws its skip link (the frames that set skipTo moved with
 * the shells to the PhiWebs patterns pack). The app rail draws the link itself, first, at every width, in the app's word.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { applied } from '../../test-support/applied-props.js'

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
