/**
 * Parity for grid, section, card, tabs and accordion: the same receipt drawn
 * with foundation's React blocks and with the Lit blocks gives the same
 * accessible tree (roles, names, states) and reads the same look tokens. Plus
 * the first frame (html()) against the mounted block, and escaping.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import * as React from 'react'
import { draw } from './support/draw.js'
import { accessibleTree, expectParity } from './support/parity.js'
import { firstFrame, firstFrameHtml } from './support/first-frame.js'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const Kid = ({ props }: { props: Record<string, unknown> }) => <h3 id={`k-${String(props['text'])}`}>{String(props['text'] ?? '')}</h3>
const extra = { kid: Kid }
const kids = (...t: string[]) => t.map((text, i) => ({ id: `k${i}`, type: 'kid', props: { text } }))
const items = [
  { id: 'a', title: 'Do you deliver?', content: 'Within the city.' },
  { id: 'b', title: 'Can I pay by card?', content: 'Yes.', disabled: true },
]
const tabs = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }]

const CASES: Record<string, Parameters<typeof expectParity>[0]> = {
  'grid honest': [{ id: 'g', type: 'grid', props: { columns: 3, gap: 12 }, children: kids('One', 'Two') }],
  'grid auto-fill stretch': [{ id: 'g', type: 'grid', props: { minChildWidth: 200, alignItems: 'stretch', rowGap: 8 }, children: kids('One') }],
  'section plain': [{ id: 's', type: 'section', props: { maxWidth: 800 }, children: kids('In') }],
  'section painted landmark': [{ id: 's', type: 'section', props: { landmark: 'footer', backgroundGradient: { from: 'primary', to: 'accent' }, backdropBlur: 'md' }, children: kids('Foot') }],
  card: [{ id: 'c', type: 'card', props: { shadow: 'lg', glass: 'sm', align: 'center' }, children: kids('Title') }],
  'card selected': [{ id: 'c', type: 'card', props: { selected: true, borderColor: 'var(--pw-color-accent)' }, children: kids('Title') }],
  'card linked labelled': [{ id: 'c', type: 'card', props: { href: '/x', hrefLabel: 'Open', selected: true }, children: kids('Title') }],
  'tabs default': [{ id: 't', type: 'tabs', props: { tabs, defaultTab: 'b' }, children: kids('Panel A', 'Panel B') }],
  'tabs pills vertical': [{ id: 't', type: 'tabs', props: { tabs, variant: 'pills', orientation: 'vertical', fullWidth: true }, children: kids('Panel A', 'Panel B') }],
  accordion: [{ id: 'acc', type: 'accordion', props: { items, defaultOpen: ['a'], variant: 'separated' } }],
  'accordion bordered': [{ id: 'acc', type: 'accordion', props: { items, openAll: true, variant: 'bordered' } }],
}

describe('parity with foundation (accessible tree and look tokens)', () => {
  for (const [name, blocks] of Object.entries(CASES)) {
    it(name, () => {
      const snap = expectParity(blocks, { extra })
      expect(snap.vars.length).toBeGreaterThan(0)
    })
  }

  it('a linked card named by its heading: same name once the heading is drawn', async () => {
    const blocks = [{ id: 'c', type: 'card', props: { href: '/x' }, children: kids('Menu') }]
    const react = draw(blocks, { extra, react: true })
    const reactTree = accessibleTree(react.container)
    cleanup()
    const lit = draw(blocks, { extra })
    await new Promise((r) => setTimeout(r, 0))
    expect(accessibleTree(lit.container)).toEqual(reactTree)
    expect(reactTree).toContainEqual(expect.objectContaining({ role: 'link', name: 'Menu' }))
  })
})

describe('first frame (html()) against the mounted block', () => {
  const OWN: Record<string, Parameters<typeof expectParity>[0]> = {
    grid: [{ id: 'g', type: 'grid', props: { columns: 2 } }],
    section: [{ id: 's', type: 'section', props: { landmark: 'aside' } }],
    card: [{ id: 'c', type: 'card', props: { href: '/x', hrefLabel: 'Open' } }],
    tabs: [{ id: 't', type: 'tabs', props: { tabs } }],
    accordion: [{ id: 'acc', type: 'accordion', props: { items, defaultOpen: ['a'] } }],
  }
  for (const [name, blocks] of Object.entries(OWN)) {
    it(`${name}: the first frame shows the tree the mounted block shows`, () => {
      const still = accessibleTree(firstFrame(blocks))
      document.body.innerHTML = ''
      const live = accessibleTree(draw(blocks).container)
      expect(still).toEqual(live)
    })
  }

  it('hostile strings are escaped in every first frame', () => {
    const evil = '"><script>alert(1)</script><img src=x onerror=alert(2)>'
    const html = firstFrameHtml([
      { id: 'g', type: 'grid', props: { columns: 2, minChildWidth: evil } },
      { id: 's', type: 'section', props: { backgroundColor: evil, maxWidth: evil } },
      { id: 'c', type: 'card', props: { href: '/x', hrefLabel: evil, backgroundColor: evil } },
      { id: 't', type: 'tabs', props: { tabs: [{ id: evil, label: evil }] } },
      { id: 'acc', type: 'accordion', props: { items: [{ id: 'a', title: evil, content: evil }] } },
    ])
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    const host = document.createElement('div')
    host.innerHTML = html
    expect(host.querySelector('script, img')).toBeNull()
  })
})
