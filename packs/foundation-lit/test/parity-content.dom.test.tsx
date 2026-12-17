/**
 * Parity for the content blocks (heading, text, alert, link, badge, image,
 * list, progress): the same receipt drawn with foundation's React block and
 * with the Lit block gives the same accessible tree (roles, names, states)
 * and reads the same look tokens (CSS variables). And the first frame
 * (html(), drawn by the engine's static paint) shows the same accessible tree
 * as the mounted block, with every value escaped.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { accessibleTree, expectParity, snapshotOf } from './support/parity.js'
import { firstFrame, firstFrameHtml } from './support/first-frame.js'
import type { Placed } from './support/draw.js'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const IMG = 'https://example.com/a.jpg'
const PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><desc>pw-placeholder:hero</desc></svg>')}`

const CASES: Record<string, Placed[]> = {
  'heading h1': [{ id: 'h', type: 'heading', props: { text: 'Welcome home', level: 'h1' } }],
  'heading level number, link, lang': [{ id: 'h', type: 'heading', props: { text: 'Read on', level: 3, href: '/blog', lang: 'en' } }],
  'heading rich, accent bar, uppercase': [{ id: 'h', type: 'heading', props: { text: 'A **bold** and ==marked== title', rich: true, accentBar: true, uppercase: true } }],
  'heading gradient, srOnly': [{ id: 'h', type: 'heading', props: { text: 'Hidden title', level: 'h1', srOnly: true, gradient: { enabled: true, from: 'var(--pw-color-primary)', to: 'var(--pw-color-accent)', direction: 'to-r' } } }],
  'heading empty': [{ id: 'h', type: 'heading', props: { text: '' } }],
  'text plain': [{ id: 't', type: 'text', props: { content: 'Line one\nLine two', fontWeight: 'semibold', maxLines: 2 } }],
  'text quote': [{ id: 't', type: 'text', props: { content: 'It just worked.', quote: true } }],
  'text date': [{ id: 't', type: 'text', props: { content: '2026-10-01', format: 'date' } }],
  'text hidden when set': [{ id: 't', type: 'text', props: { content: 'Brand', hideWhenSet: 'logo.svg' } }],
  'alert info': [{ id: 'a', type: 'alert', props: { title: 'Heads up', message: 'Something happened' } }],
  'alert error closeable': [{ id: 'a', type: 'alert', props: { message: 'Failed', variant: 'error', closeable: true, showIcon: false } }],
  'link always': [{ id: 'l', type: 'link', props: { text: 'Docs', href: '/docs' } }],
  'link external current bold': [{ id: 'l', type: 'link', props: { text: 'GitHub', href: 'https://github.com', external: true, current: true, fontWeight: 'bold', underline: 'hover' } }],
  'link label (no href)': [{ id: 'l', type: 'link', props: { text: 'Just text' } }],
  'link icon only': [{ id: 'l', type: 'link', props: { text: '', icon: 'phone', href: 'tel:+90', ariaLabel: 'Call us' } }],
  'link icon + text': [{ id: 'l', type: 'link', props: { text: '+90 212', icon: 'phone', href: 'tel:+90212', display: 'block' } }],
  'badge default': [{ id: 'b', type: 'badge', props: { text: 'New' } }],
  'badge status map': [{ id: 'b', type: 'badge', props: { text: 'Kayıt açık', variantMap: { 'KAYIT AÇIK': 'success' }, rounded: true, size: 'lg' } }],
  'badge dismissible icon': [{ id: 'b', type: 'badge', props: { text: 'Vegan', icon: 'leaf', dismissible: true, variant: 'primary' } }],
  'image plain': [{ id: 'i', type: 'image', props: { src: IMG, alt: 'A chair', width: 320, height: 200 } }],
  'image priority srcset': [{ id: 'i', type: 'image', props: { src: IMG, alt: 'Hero', priority: true, srcSet: 'a-480.jpg 480w, a.jpg 1600w', sizes: '100vw', aspectRatio: '16/9' } }],
  'image overlay aligned': [{ id: 'i', type: 'image', props: { src: IMG, alt: '', overlayTitle: 'Summer', overlaySubtitle: 'New in', align: 'center' } }],
  'image empty slot with alt': [{ id: 'i', type: 'image', props: { src: '', alt: 'Team photo' } }],
  'image empty decorative': [{ id: 'i', type: 'image', props: { src: '' } }],
  'image placeholder': [{ id: 'i', type: 'image', props: { src: PLACEHOLDER, alt: 'Hero' } }],
  'list disc': [{ id: 'l', type: 'list', props: { items: ['One', 'Two', 3] } }],
  'list decimal rows': [{ id: 'l', type: 'list', props: { items: [{ title: 'A' }, { data: { name: 'B' } }], textField: 'data.name', style: 'decimal' } }],
  'list check': [{ id: 'l', type: 'list', props: { items: ['Fast', 'Safe'], style: 'check', iconColor: 'var(--pw-color-success)' } }],
  'progress bar': [{ id: 'p', type: 'progress', props: { value: 30, label: 'Upload', showLabel: true } }],
  'progress bar value labelledBy': [{ id: 'p', type: 'progress', props: { value: 3, max: 8, labelFormat: 'value', labelledBy: 'cap', color: 'success', animated: true } }],
  'progress ring': [{ id: 'p', type: 'progress', props: { value: 75, shape: 'ring', size: 'lg', showLabel: true, thickness: 8 } }],
  'progress unnamed': [{ id: 'p', type: 'progress', props: { value: 120 } }],
}

describe('parity with foundation: accessible tree and look tokens', () => {
  for (const [name, blocks] of Object.entries(CASES)) {
    it(name, () => {
      expectParity(blocks)
    })
  }
  it('inert image slot shows its marker in both', () => {
    expectParity([{ id: 'i', type: 'image', props: { src: '', alt: 'Team' } }], { inert: true })
  })
  it('Turkish date and words', () => {
    expectParity([{ id: 't', type: 'text', props: { content: '2026-10-01', format: 'date' } }], { locale: 'tr-TR' })
  })
})

describe('first frame (html()) equals the mounted block', () => {
  for (const [name, blocks] of Object.entries(CASES)) {
    it(name, () => {
      const mounted = snapshotOf(blocks).tree
      const frame = accessibleTree(firstFrame(blocks))
      expect(frame).toEqual(mounted)
    })
  }

  it('every value is escaped in the first frame', () => {
    const evil = `<script>alert("x")</script>"&'`
    const blocks: Placed[] = [
      { id: 'h', type: 'heading', props: { text: evil, href: `/a?b="c"&d=<e>` } },
      { id: 't', type: 'text', props: { content: evil } },
      { id: 'a', type: 'alert', props: { title: evil, message: evil, closeable: true } },
      { id: 'l', type: 'link', props: { text: evil, href: '/x', ariaLabel: evil } },
      { id: 'b', type: 'badge', props: { text: evil, dismissible: true } },
      { id: 'i', type: 'image', props: { src: `https://e.com/"><script>`, alt: evil, overlayTitle: evil } },
      { id: 'li', type: 'list', props: { items: [evil] } },
      { id: 'p', type: 'progress', props: { value: 10, label: evil } },
    ]
    const html = firstFrameHtml(blocks)
    expect(html).not.toContain('<script>')
    const host = firstFrame(blocks)
    expect(host.querySelector('script')).toBeNull()
    expect(host.querySelector('h2')!.textContent).toBe(evil)
    expect(host.querySelector('p[data-block-type="text"]')!.textContent).toBe(evil)
    expect(host.querySelector('a[data-block-type="link"]')!.getAttribute('aria-label')).toBe(evil)
    expect(host.querySelector('img')!.getAttribute('alt')).toBe(evil)
    expect(host.querySelector('img')!.getAttribute('src')).toBe(`https://e.com/"><script>`)
    expect(host.querySelector('li')!.textContent).toBe(evil)
    expect(host.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe(evil)
    expect(host.querySelector('[data-block-type="badge"] button')!.getAttribute('aria-label')).toContain(evil)
  })
})
