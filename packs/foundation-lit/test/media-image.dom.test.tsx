/**
 * media.image (Lit) through the engine's renderer. Ported from foundation's
 * placeholders-and-images (image part), blocks-3-5 (reserved size),
 * text-logo-brand (logo sized by height), form-controls (editor slot, broken
 * src).
 *
 * Changed:
 * - "container.textContent is ''" / "innerHTML is ''": read the block's
 *   wrapper without the renderer's <style> elements, and check that the mount
 *   host holds no element (a mount block that draws nothing leaves Lit's
 *   comment markers in its host, never an element).
 * - "an aligned slot sits in the alignment wrapper": the alignment wrapper is
 *   the first element in the mount host, not the test container's first child.
 * - "block.style overrides the slot": INVERTED (engine gap: no block.style in
 *   a mount block's ctx).
 * - "the first frame writes the same strings": the Lit first frame writes the
 *   HTML attribute names `srcset` / `sizes` (React's server render writes
 *   `srcSet`; HTML attribute names are case-insensitive).
 * - fireEvent.error is not wrapped in act(): the Lit block redraws itself.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup, fireEvent } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'
import { placeholderKey, readPlaceholder, reservedSize } from '../atoms/blocks/media/image/component.js'

afterEach(cleanup)

function image(props: Record<string, unknown>, o: { inert?: boolean; style?: Record<string, unknown>; id?: string } = {}) {
  const id = o.id ?? 'i'
  return draw({ id, type: 'image', props, ...(o.style ? { style: o.style } : {}) }, { inert: o.inert ?? false }).container
}
function visibleText(c: HTMLElement): string {
  const w = c.querySelector('[data-block-wrapper]')
  if (!w) return ''
  const copy = w.cloneNode(true) as HTMLElement
  copy.querySelectorAll('style').forEach((s) => s.remove())
  return copy.textContent ?? ''
}
const host = (c: HTMLElement) => c.querySelector('[data-pw-mount]') as HTMLElement

const svg = (key: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" data-pw-placeholder="${key}"><desc>pw-placeholder:${key}</desc><rect width="100%" height="100%" fill="#e5e8ec" fill-opacity=".35"/></svg>`
const urlEncoded = (key: string) => `data:image/svg+xml,${encodeURIComponent(svg(key))}`
const base64 = (key: string) => `data:image/svg+xml;base64,${btoa(svg(key))}`

describe('placeholderKey — the platform marker, read locally', () => {
  it('reads the key from a URL-encoded, a base64 and a raw placeholder', () => {
    expect(placeholderKey(urlEncoded('hero.image'))).toBe('hero.image')
    expect(placeholderKey(base64('team-1'))).toBe('team-1')
    expect(placeholderKey(`data:image/svg+xml;utf8,${svg('raw_key')}`)).toBe('raw_key')
  })
  it('is null for a real image, a data URI without the marker and a non-SVG data URI', () => {
    expect(placeholderKey('https://cdn.example.com/pw-placeholder:x.png')).toBeNull()
    expect(placeholderKey(`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}`)).toBeNull()
    expect(placeholderKey('data:image/png;base64,cHctcGxhY2Vob2xkZXI6eA==')).toBeNull()
  })
  it('reads the SVG size, or the viewBox when width/height are absent', () => {
    expect(readPlaceholder(urlEncoded('s'))).toEqual({ key: 's', width: 1200, height: 800 })
    const vb = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><desc>pw-placeholder:v</desc></svg>')}`
    expect(readPlaceholder(vb)).toEqual({ key: 'v', width: 640, height: 480 })
  })
  it('a percent-sized SVG falls through to its viewBox', () => {
    const pct = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 1200 800"><desc>pw-placeholder:p</desc></svg>')}`
    expect(readPlaceholder(pct)).toEqual({ key: 'p', width: 1200, height: 800 })
    expect((image({ src: pct }).querySelector('[data-pw-placeholder="p"]') as HTMLElement).style.aspectRatio).toBe('1200 / 800')
  })
  it('survives a malformed encoding without throwing', () => {
    expect(placeholderKey('data:image/svg+xml,%E0%A4%A')).toBeNull()
  })
})

describe('an empty src keeps its slot in the live app', () => {
  it('renders the themeable slot live, with the size it was given and no label text', () => {
    const c = image({ src: '', alt: 'Studio front', aspectRatio: '16/9' })
    const slot = c.querySelector('[data-image-placeholder]') as HTMLElement
    expect(slot.getAttribute('data-block-type')).toBe('image')
    expect(slot.style.aspectRatio).toBe('16 / 9')
    expect(slot.style.backgroundColor).toBe('var(--pw-color-card)')
    expect(visibleText(c)).toBe('')
    expect(c.querySelector('img')).toBeNull()
  })
  it('keeps the alt for screen readers', () => {
    const slot = image({ src: '', alt: 'Studio front' }).querySelector('[data-image-placeholder]') as HTMLElement
    expect(slot.getAttribute('role')).toBe('img')
    expect(slot.getAttribute('aria-label')).toBe('Studio front')
  })
  it('a slot with no alt is decorative and hidden from assistive tech', () => {
    const slot = image({ src: '' }).querySelector('[data-image-placeholder]') as HTMLElement
    expect(slot.getAttribute('aria-hidden')).toBe('true')
    expect(slot.getAttribute('role')).toBeNull()
  })
  it('keeps a fixed height when one is given', () => {
    expect((image({ src: '', height: 320 }).querySelector('[data-image-placeholder]') as HTMLElement).style.height).toBe('320px')
  })
  it('the editor still labels the slot', () => {
    expect(visibleText(image({ src: '', alt: 'Cover' }, { inert: true }))).toContain('Cover')
  })
  it('a broken src in the live app: no <img>, the quiet slot, no text', () => {
    const c = image({ src: 'https://x.test/gone.jpg', alt: 'Gone', aspectRatio: '4/3' })
    const img = c.querySelector('img') as HTMLImageElement
    expect(img.style.maxWidth).toBe('100%')
    fireEvent.error(img)
    expect(c.querySelector('img')).toBeNull()
    const slot = c.querySelector('[data-image-placeholder]') as HTMLElement
    expect(slot.style.aspectRatio).toBe('4 / 3')
    expect(visibleText(c)).toBe('')
  })
  it('a broken src with hideWhenEmpty leaves nothing', () => {
    const c = image({ src: 'https://x.test/gone.png', hideWhenEmpty: true })
    fireEvent.error(c.querySelector('img') as HTMLImageElement)
    expect(host(c).children.length).toBe(0)
  })
  it('an aligned slot sits in the alignment wrapper', () => {
    const wrapper = host(image({ src: urlEncoded('al'), align: 'right' })).firstElementChild as HTMLElement
    expect(wrapper.style.justifyContent).toBe('flex-end')
    expect(wrapper.querySelector('[data-pw-placeholder="al"]')).not.toBeNull()
  })
  it('block.style does NOT reach the slot (engine gap: no block.style in ctx)', () => {
    const slot = image({ src: '' }, { style: { borderRadius: '0px', backgroundColor: 'transparent' } }).querySelector('[data-image-placeholder]') as HTMLElement
    expect(slot.style.backgroundColor).toBe('var(--pw-color-card)')
  })
  it('hideWhenEmpty still draws nothing, live and in the editor', () => {
    for (const inert of [false, true]) {
      expect(host(image({ src: '', alt: 'Example Co. logo', hideWhenEmpty: true }, { inert })).children.length).toBe(0)
      cleanup()
    }
  })
})

describe('a platform placeholder src is a slot, not a picture', () => {
  for (const [name, value] of [['URL-encoded', urlEncoded('about.hero')], ['base64', base64('about.hero')]] as const) {
    it(`${name}: draws the themeable slot with data-pw-placeholder, never the grey SVG`, () => {
      const c = image({ src: value, alt: 'Our team' })
      expect(c.querySelector('img')).toBeNull()
      const slot = c.querySelector('[data-pw-placeholder]') as HTMLElement
      expect(slot.getAttribute('data-pw-placeholder')).toBe('about.hero')
      expect(slot.hasAttribute('data-image-placeholder')).toBe(true)
      expect(slot.getAttribute('aria-label')).toBe('Our team')
    })
  }
  it('the editor sees the same slot and key', () => {
    expect(image({ src: urlEncoded('k1') }, { inert: true }).querySelector('[data-pw-placeholder="k1"]')).not.toBeNull()
  })
  it('with no declared ratio or height, the slot takes the placeholder SVG ratio', () => {
    const slot = image({ src: urlEncoded('r') }).querySelector('[data-pw-placeholder]') as HTMLElement
    expect(slot.style.aspectRatio).toBe('1200 / 800')
    expect(slot.style.height).toBe('auto')
  })
  it('a declared aspectRatio or height wins over the SVG ratio', () => {
    expect((image({ src: urlEncoded('r1'), aspectRatio: '1/1' }).querySelector('[data-pw-placeholder]') as HTMLElement).style.aspectRatio).toBe('1 / 1')
    cleanup()
    const slot = image({ src: urlEncoded('r2'), height: 300 }).querySelector('[data-pw-placeholder]') as HTMLElement
    expect(slot.style.height).toBe('300px')
    expect(slot.style.aspectRatio).toBe('')
  })
  it('hideWhenEmpty treats a placeholder as empty', () => {
    expect(host(image({ src: urlEncoded('logo'), hideWhenEmpty: true })).children.length).toBe(0)
  })
  it('a real src is still an <img> without the attribute', () => {
    const c = image({ src: 'https://cdn.example.com/a.jpg', alt: 'A' })
    expect(c.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example.com/a.jpg')
    expect(c.querySelector('[data-pw-placeholder]')).toBeNull()
  })
})

describe('image srcSet and sizes', () => {
  const srcSet = '/media/a-480.webp 480w, /media/a.webp 1600w'
  const sizes = '(max-width: 640px) 100vw, 50vw'
  it('are written on the img', () => {
    const img = image({ src: '/media/a.webp', alt: 'A', srcSet, sizes }).querySelector('img')!
    expect(img.getAttribute('srcset')).toBe(srcSet)
    expect(img.getAttribute('sizes')).toBe(sizes)
  })
  it('the first frame writes the same strings', () => {
    const html = firstFrameHtml([{ id: 'r', type: 'image', props: { src: '/media/a.webp', alt: 'A', srcSet, sizes } }])
    expect(html).toContain(`srcset="${srcSet}"`)
    expect(html).toContain(`sizes="${sizes}"`)
  })
  it('unset, or empty, writes neither attribute', () => {
    for (const extra of [{}, { srcSet: '', sizes: '' }]) {
      const img = image({ src: '/media/a.webp', ...extra }).querySelector('img')!
      expect(img.hasAttribute('srcset')).toBe(false)
      expect(img.hasAttribute('sizes')).toBe(false)
      cleanup()
    }
  })
  it('priority: eager at high fetch priority', () => {
    const img = image({ src: '/a.webp', priority: true, loading: 'lazy' }).querySelector('img')!
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('fetchpriority')).toBe('high')
  })
})

describe("width and height attributes are the picture's proportions", () => {
  const attrs = (props: Record<string, unknown>): [string | null, string | null, string] => {
    const img = image({ src: 'https://example.com/a.jpg', alt: 'A', ...props }).querySelector('img') as HTMLImageElement
    const out: [string | null, string | null, string] = [img.getAttribute('width'), img.getAttribute('height'), img.style.width]
    cleanup()
    return out
  }
  it("from the author's pixel width and height", () => {
    expect(attrs({ width: 320, height: 200 })).toEqual(['320', '200', '320px'])
  })
  it('from aspectRatio when the CSS width is a layout size', () => {
    expect(attrs({ width: '100%', aspectRatio: '16/9' })).toEqual(['1000', '563', '100%'])
  })
  it('from aspectRatio when the CSS size is auto', () => {
    const [w, h, css] = attrs({ width: 'auto', height: 'auto', aspectRatio: '4/1' })
    expect([w, h]).toEqual(['1000', '250'])
    expect(css).toBe('auto')
  })
  it('one pixel side and a ratio give the other side', () => {
    expect(reservedSize(400, undefined, '4:3')).toEqual({ width: 400, height: 300 })
    expect(reservedSize('100%', '240px', '3/2')).toEqual({ width: 360, height: 240 })
    expect(reservedSize('100%', undefined, undefined)).toEqual({})
  })
})

describe('logo sized by height; overlay', () => {
  it('height 28 + width auto reaches the img, never a 100% width', () => {
    const img = image({ src: 'https://example.com/logo.svg', alt: 'QuickCargo', height: 28, width: 'auto', objectFit: 'contain', hideWhenEmpty: true }).querySelector('img') as HTMLImageElement
    expect(img.style.height).toBe('28px')
    expect(img.style.width).toBe('auto')
    expect(img.style.objectFit).toBe('contain')
  })
  it('overlay title and subtitle sit over the picture', () => {
    const c = image({ src: '/a.jpg', alt: 'A', overlayTitle: 'Summer', overlaySubtitle: 'New in' })
    const frame = c.querySelector('[data-block-type="image-overlay"]') as HTMLElement
    expect(frame.querySelector('img')).not.toBeNull()
    expect(frame.textContent).toBe('SummerNew in')
  })
})
