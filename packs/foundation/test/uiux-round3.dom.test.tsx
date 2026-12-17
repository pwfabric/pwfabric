/**
 * Findings measured on apps built with foundation 3.5.0. Each block of tests names the
 * finding it closes; "SIDE EFFECT" means builders removed a feature to pass
 * the check because the block itself fell short.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, cleanup, act } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TableBlock, TABLE_TOUCH_CSS } from '../atoms/blocks/data/table/component.js'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { ButtonBlock } from '../atoms/blocks/control/button/component.js'
import { HeadingBlock } from '../atoms/blocks/text/heading/component.js'
import { ProseBlock } from '../atoms/blocks/text/prose/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { barLabelStyle, turkishSoftHyphens } from '../atoms/lib/_shared-utils.js'
import { SegmentedControlBlock } from '../atoms/blocks/form/segmented-control/component.js'
import { ChipBlock } from '../atoms/blocks/control/chip/component.js'
import { GridBlock, spanRules } from '../atoms/blocks/layout/grid/component.js'
import { CardBlock } from '../atoms/blocks/container/card/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)
type AnyBlock = React.FC<Record<string, unknown>>

function node(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}, id = 'b', children?: React.ReactNode): React.ReactElement {
  const Comp = C as AnyBlock
  return (
    <div key={id} data-block-wrapper={id}>
      <Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live', ...context }}>
        {children}
      </Comp>
    </div>
  )
}
function wrap(el: React.ReactElement): React.ReactElement {
  return <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>{el}</BehaviorSurfaceProvider>
}
function html(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}, children?: React.ReactNode): string {
  return renderToString(wrap(node(C, type, props, context, 'b', children)))
}
function dom(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}, children?: React.ReactNode): HTMLElement {
  return render(wrap(node(C, type, props, context, 'b', children))).container
}
export const MANIFEST = (rel: string) => JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', rel, 'manifest.json'), 'utf8'))
export const PATTERN = (name: string) => JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'patterns', `${name}.json`), 'utf8'))
export { html, dom }

describe('1 table on touch (SIDE EFFECT ×8: sort or search removed to pass touch44)', () => {
  const rows = [{ ad: 'Ada', dosya: 'rapor-2026.pdf', url: '/f/1' }, { ad: 'Bora', dosya: 'not.pdf', url: '/f/2' }]
  const columns = [
    { key: 'ad', header: 'Ad' },
    { key: 'dosya', header: 'Dosya', type: 'link', hrefKey: 'url', linkLabel: 'İndir' },
  ]

  it('sort buttons, the filter box and link cells are their own 44px box on a phone or touch, 24px elsewhere', () => {
    expect(TABLE_TOUCH_CSS).toContain('@media (max-width: 640px), (pointer: coarse) { [data-pw-table-sort], [data-pw-table-link], [data-pw-table-filter] { min-height: 44px !important; }')
    const c = dom(TableBlock, 'table', { sortable: true, sortStateKey: 'sort', filterable: true, filterStateKey: 'q', filterPlaceholder: 'Ara', columns, data: rows })
    expect(c.querySelector('style')!.textContent).toContain(TABLE_TOUCH_CSS)
    const sorts = c.querySelectorAll<HTMLButtonElement>('th button[data-pw-table-sort]')
    expect(sorts).toHaveLength(2)
    for (const b of sorts) expect(b.style.minHeight).toBe('24px')
    const filter = c.querySelector<HTMLInputElement>('input[type="search"][data-pw-table-filter]')!
    expect(filter.style.minHeight).toBe('24px')
    const links = c.querySelectorAll<HTMLAnchorElement>('a[data-pw-table-link]')
    expect(links).toHaveLength(2)
    for (const a of links) {
      expect(a.style.minHeight).toBe('24px')
      expect(a.style.display).toBe('inline-flex')
    }
  })

  it('link cells answer hover (a thicker underline) and focus (the theme ring)', () => {
    expect(TABLE_TOUCH_CSS).toMatch(/@media \(hover: hover\) \{ \[data-pw-table-link\]:hover \{ text-decoration-thickness: 3px !important; \} \}/)
    expect(TABLE_TOUCH_CSS).toMatch(/\[data-pw-table-link\]:focus-visible \{ outline: var\(--pw-focus-ring-width, 2px\) solid/)
  })

  it('linkLabel: every row shows the same word, a screen reader hears it with the row value', () => {
    const c = dom(TableBlock, 'table', { columns, data: rows })
    const links = [...c.querySelectorAll<HTMLAnchorElement>('a[data-pw-table-link]')]
    expect(links.map((a) => a.textContent)).toEqual(['İndir', 'İndir'])
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['İndir: rapor-2026.pdf', 'İndir: not.pdf'])
    expect(links[0]!.getAttribute('href')).toBe('/f/1')
    // Without it the cell value is the link text, unchanged.
    const plain = dom(TableBlock, 'table', { columns: [{ key: 'dosya', header: 'Dosya', type: 'link', hrefKey: 'url' }], data: rows })
    expect(plain.querySelector('a[data-pw-table-link]')!.textContent).toBe('rapor-2026.pdf')
    expect(plain.querySelector('a[data-pw-table-link]')!.hasAttribute('aria-label')).toBe(false)
    expect(MANIFEST('data/table').definition.props.find((p: { name: string }) => p.name === 'columns').jsonSchema.items.properties.linkLabel.type).toBe('string')
  })

  it('a table that scrolls sideways (phoneLayout rows) is a named keyboard stop; one that fits is not', () => {
    const sw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth')
    const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    let wide = 900
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return (this as HTMLElement).hasAttribute('data-pw-table-scroll') ? wide : 0 } })
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return (this as HTMLElement).hasAttribute('data-pw-table-scroll') ? 390 : 0 } })
    try {
      const c = dom(TableBlock, 'table', { phoneLayout: 'rows', label: 'Saatlik tahmin', columns, data: rows })
      const box = c.querySelector<HTMLElement>('[data-pw-table-scroll]')!
      expect(box.getAttribute('tabindex')).toBe('0')
      expect(box.getAttribute('role')).toBe('region')
      expect(box.getAttribute('aria-label')).toBe('Saatlik tahmin')
      expect(c.querySelector('table')!.getAttribute('aria-label')).toBe('Saatlik tahmin')
      cleanup()
      // No label: the region is named by the column headers.
      const d = dom(TableBlock, 'table', { phoneLayout: 'rows', columns, data: rows })
      expect(d.querySelector('[data-pw-table-scroll]')!.getAttribute('aria-label')).toBe('Ad, Dosya')
      cleanup()
      wide = 390
      const e = dom(TableBlock, 'table', { phoneLayout: 'rows', columns, data: rows })
      const fits = e.querySelector<HTMLElement>('[data-pw-table-scroll]')!
      expect(fits.hasAttribute('tabindex')).toBe(false)
      expect(fits.hasAttribute('role')).toBe(false)
    } finally {
      if (sw) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', sw)
      if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw)
    }
    void act
  })
})

describe('2 form: its own buttons wrap a long label (A15, 5 apps)', () => {
  const long = 'Başvurumuzutamamlayıpgönderiyorumgerçekten'
  it('submit, secondary and reset wrap inside the row and grow taller, like the button block', () => {
    const c = dom(FormBlock, 'form', { submitLabel: long, secondaryLabel: long, showReset: true, resetLabel: long })
    const submit = c.querySelector<HTMLButtonElement>('button[type="submit"]')!
    const second = c.querySelector<HTMLButtonElement>('button[type="button"]')!
    const reset = c.querySelector<HTMLButtonElement>('button[type="reset"]')!
    for (const b of [submit, second, reset]) {
      expect(b.style.whiteSpace).toBe('normal')
      expect(b.style.overflowWrap).toBe('anywhere')
      expect(b.style.maxWidth).toBe('100%')
      expect(['0', '0px']).toContain(b.style.minWidth)
      expect(b.style.minHeight).toBe('44px')
      expect(b.style.height).toBe('')
    }
    expect((submit.parentElement as HTMLElement).style.flexWrap).toBe('wrap')
  })
  it('the browser-labelled submit (no submitLabel) wraps too', () => {
    const c = dom(FormBlock, 'form', {})
    const input = c.querySelector<HTMLInputElement>('input[type="submit"]')!
    expect(input.style.whiteSpace).toBe('normal')
  })
})

describe('3 icon-only button: always an accessible name (e4d)', () => {
  it('ariaLabel names it', () => {
    const c = dom(ButtonBlock, 'button', { icon: 'shopping-cart', ariaLabel: 'Sepete ekle' })
    expect(c.querySelector('button')!.getAttribute('aria-label')).toBe('Sepete ekle')
    const a = dom(ButtonBlock, 'button', { icon: 'shopping-cart', ariaLabel: 'Sepet', href: '/sepet' })
    expect(a.querySelector('a')!.getAttribute('aria-label')).toBe('Sepet')
  })
  it('without ariaLabel an icon-only button still has a name (the icon name), never none', () => {
    const c = dom(ButtonBlock, 'button', { icon: 'shopping-cart' })
    expect(c.querySelector('button')!.getAttribute('aria-label')).toBe('shopping cart')
  })
  it('a labelled button keeps its label as its name unless ariaLabel adds to it', () => {
    const c = dom(ButtonBlock, 'button', { label: 'Seç' })
    expect(c.querySelector('button')!.hasAttribute('aria-label')).toBe(false)
    const d = dom(ButtonBlock, 'button', { label: 'Seç', ariaLabel: 'Seç: Pazartesi' })
    expect(d.querySelector('button')!.getAttribute('aria-label')).toBe('Seç: Pazartesi')
  })
  it('the manifest declares ariaLabel and the knowledge says an icon-only button needs it', () => {
    const m = MANIFEST('control/button')
    expect(m.definition.props.some((p: { name: string }) => p.name === 'ariaLabel')).toBe(true)
    expect(m.knowledge.antiPatterns.join(' ')).toMatch(/icon-only button .* without ariaLabel/)
  })
})

describe('5 headings: long words fit the phone instead of hyphenating', () => {
  it('a heading does not hyphenate; overflow-wrap stays the last resort', () => {
    const c = dom(HeadingBlock, 'heading', { text: 'Bulaşık makinesi değişikliği', level: 'h2' }, { locale: 'tr-TR' })
    const h = c.querySelector<HTMLElement>('h2')!
    expect(h.style.hyphens).toBe('manual')
    expect(h.style.overflowWrap).toBe('anywhere')
    expect(h.textContent).not.toContain('­')
    expect(dom(HeadingBlock, 'heading', { text: 'Rennwagen', level: 'h2', lang: 'de' }).querySelector('h2')!.getAttribute('lang')).toBe('de')
  })
  it('h1–h3 step down so the longest word fits the phone; the theme size wins on a desktop', () => {
    const out = html(HeadingBlock, 'heading', { text: 'Haftalık etkinlikler', level: 'h1' })
    expect(out).toContain('max(18px, calc((100vw - 2rem) / 6.82))')
    expect(out).toContain('var(--pw-font-size-h1-fluid, calc(1.25rem + 6vw))')
    expect(html(HeadingBlock, 'heading', { text: 'Kısa söz', level: 'h1' })).not.toContain('100vw - 2rem')
    expect(html(HeadingBlock, 'heading', { text: 'Değişikliklerimiz', level: 'h4' })).toContain('font-size:var(--pw-font-size-h4, var(--pw-font-size-xl, 20px))')
  })
  it("the block's own size is wrapped too", () => {
    const H = HeadingBlock as unknown as React.FC<Record<string, unknown>>
    const props = { text: 'Seçeceğinizden', level: 'h2' }
    const out = renderToString(wrap(<H props={applied('heading', props)} block={{ id: 'b', type: 'heading', props, layout: {}, style: { fontSize: 'var(--pw-font-size-5xl)' } }} context={{ interactionMode: 'live' }} />))
    expect(out).toContain('min(var(--pw-font-size-5xl), max(18px, calc((100vw - 2rem) / 8.68)))')
  })
  it('prose headings do not hyphenate either', () => {
    expect(html(ProseBlock, 'prose', { content: '## Değişikliğimizdir' })).toMatch(/:is\(h1, h2, h3, h4\) \{ hyphens: manual;/)
  })
})

describe('9 heading srOnly (e4d: a visually hidden h1 needed text, not a heading)', () => {
  it('is in the outline, not drawn', () => {
    const h = dom(HeadingBlock, 'heading', { text: 'Koku', level: 'h1', srOnly: true, accentBar: true }).querySelector<HTMLElement>('h1')!
    expect(h.textContent).toBe('Koku')
    expect(h.style.position).toBe('absolute')
    expect(html(HeadingBlock, 'heading', { text: 'Koku', level: 'h1', srOnly: true })).toContain('clip:rect(0 0 0 0)')
    expect(h.style.width).toBe('1px')
    expect(MANIFEST('text/heading').definition.props.some((p: { name: string }) => p.name === 'srOnly')).toBe(true)
  })
})

describe('10 phone bar labels fit their slot, never a silent ellipsis (e1i "Öğretmenler")', () => {
  const items = [
    { label: 'Ana sayfa', href: '/', icon: 'home' },
    { label: 'Öğretmenler', href: '/ogretmen', icon: 'users' },
    { label: 'Öğrenciler', href: '/ogrenci', icon: 'users' },
    { label: 'Duyurular', href: '/duyuru', icon: 'bell' },
  ]
  it('the size steps down with the longest word, floored at 10px; then two hyphenated lines', () => {
    const s = barLabelStyle('Öğretmenler')
    expect(s.fontSize).toBe('max(10px, min(var(--pw-font-size-xs, 12px), calc(100cqi / 6.60)))')
    expect(s.whiteSpace).toBe('normal')
    expect(s.hyphens).toBe('auto')
    expect(s.WebkitLineClamp).toBe(2)
    expect(s.textOverflow).toBeUndefined()
  })
  it('bottom-bar: labels are fitted, slots are size containers', () => {
    const c = dom(BottomBarBlock, 'bottom-bar', { items })
    const labels = [...c.querySelectorAll<HTMLElement>('[data-pw-bar-label]')]
    expect(labels.map((l) => l.textContent)).toEqual(items.map((i) => i.label))
    for (const l of labels) {
      expect(l.style.whiteSpace).toBe('normal')
      expect(l.style.textOverflow).toBe('')
    }
    const slot = labels[1]!.closest('a')!
    expect(slot.getAttribute('style')).toContain('container-type: inline-size')
  })
  it('app-rail on a phone (bottom form): the same', () => {
    const c = dom(AppRailBlock, 'app-rail', { items }, { viewport: 'xs' })
    const label = [...c.querySelectorAll<HTMLElement>('[data-pw-bar-label]')].find((l) => l.textContent === 'Öğretmenler')!
    expect(label.style.whiteSpace).toBe('normal')
    expect(label.style.textOverflow).toBe('')
    expect(label.closest('a')!.getAttribute('style')).toContain('container-type: inline-size')
  })
})

describe('8 segmented control and chip fit a long label (e5e, e1h swapped them for a select)', () => {
  it('a pill is never wider than its row and its label wraps and hyphenates', () => {
    const c = dom(SegmentedControlBlock, 'segmented-control', { label: 'Sınıf', options: [{ value: 'a', label: 'Ortaöğretimdekiler' }, { value: 'b', label: 'Tümü' }], value: 'a' })
    for (const b of c.querySelectorAll<HTMLButtonElement>('[role="radio"]')) {
      expect(b.style.whiteSpace).toBe('normal')
      expect(b.style.maxWidth).toBe('100%')
      expect(b.style.overflowWrap).toBe('break-word')
      expect(b.style.hyphens).toBe('auto')
    }
  })
  it('a chip label wraps instead of an ellipsis', () => {
    const c = dom(ChipBlock, 'chip', { label: 'Laboratuvarçalışmaları' })
    const span = [...c.querySelectorAll<HTMLElement>('span')].filter((e) => e.textContent === 'Laboratuvarçalışmaları').pop()!
    expect(span.style.whiteSpace).toBe('normal')
    expect(span.style.textOverflow).toBe('')
    expect(span.style.overflowWrap).toBe('break-word')
  })
})

describe('7 grid spans, bento and a wide footer (e2d, b2: style.gridColumn by hand)', () => {
  const sel = '[data-block-id="g"][data-block-type="grid"]'
  it('a number spans from a tablet up, capped by the tracks drawn there; a phone stacks', () => {
    const css = spanRules(sel, [{ colSpan: 3, rowSpan: 2 }, null, { colSpan: { xs: 2, md: 1 } }], { xs: 2, md: 2, lg: 4 })
    expect(css).toContain(`@media (min-width: 1025px){${sel}>:nth-child(1 of [data-block-wrapper]){grid-column:span 3;grid-row:span 2}`)
    expect(css).toContain(`@media (min-width: 641px) and (max-width: 1024px){${sel}>:nth-child(1 of [data-block-wrapper]){grid-column:span 2;grid-row:span 2}`)
    expect(css).toContain(`@media (max-width: 640px){${sel}>:nth-child(3 of [data-block-wrapper]){grid-column:span 2}}`)
    expect(css).not.toMatch(/max-width: 640px\)\{[^@]*nth-child\(1 of/)
    expect(css).not.toContain('nth-child(2 of')
  })
  it('the grid writes the rules for its own children, scoped to itself', () => {
    const out = renderToString(wrap(
      <div data-block-wrapper="g">
        {React.createElement(GridBlock as unknown as AnyBlock, { props: applied('grid', { columns: 4, spans: [{ colSpan: 2, rowSpan: 2 }] }), block: { id: 'g', type: 'grid', props: { columns: 4 }, layout: {} }, context: { interactionMode: 'live' } })}
      </div>,
    ))
    expect(out).toContain('nth-child(1 of [data-block-wrapper]){grid-column:span 2;grid-row:span 2}')
    expect(MANIFEST('layout/grid').definition.props.some((p: { name: string }) => p.name === 'spans')).toBe(true)
  })
})

describe('11 pattern bugs', () => {
  it('layout-docs: the content row stacks on a phone and stretches the main column (e1f)', () => {
    const docs = PATTERN('layout-docs')
    const content = docs.snippet.children.find((c: { id: string }) => c.id === '{{ID}}-content')
    // A row stacks into a column on a phone (the row stacking law; no keepRow),
    // and stretch makes that column's children, the main column included, as
    // wide as the screen: align start shrank it to its content and clipped code.
    expect(content.props.direction).toBe('row')
    expect(content.props.keepRow).toBeUndefined()
    expect(content.props.align).toBe('stretch')
    // The sidebar keeps its own top alignment beside the page (sticky).
    expect(content.children[0].style.alignSelf).toEqual({ xs: 'stretch', md: 'start' })
  })
  it('shell-none-flow has its empty main node (MAIN is filled by shape, like every shell)', () => {
    const shell = PATTERN('shell-none-flow')
    const main = shell.snippet.children.find((c: { id: string }) => c.id === '{{ID}}-content').children[0]
    expect(main.id).toBe('{{ID}}-main')
    expect(main.children).toEqual([])
  })
})

describe('12 card selected (b10 could not show a chosen card)', () => {
  it('a bound selected draws a brand edge and tint and keeps the card size', () => {
    const out = html(CardBlock, 'card', { selected: '{{x}}' === '' ? false : true, shadow: 'none' })
    expect(out).toContain('box-shadow:inset 0 0 0 2px var(--pw-color-primary-ink, var(--pw-color-primary))')
    expect(out).toContain('data-pw-selected=""')
    expect(out).toContain('background-color:color-mix(in srgb, var(--pw-color-primary) 8%, var(--pw-color-card))')
    const plain = html(CardBlock, 'card', {})
    expect(plain).not.toContain('data-pw-selected')
  })
  it('a linked card that is selected says aria-current', () => {
    const out = html(CardBlock, 'card', { selected: true, href: '/plan/pro' })
    expect(out).toMatch(/<a [^>]*aria-current="true"/)
    expect(MANIFEST('container/card').definition.props.find((p: { name: string }) => p.name === 'selected').bindable).toBe(true)
  })
})

describe('5b Turkish syllable breaks written in (desktop Chrome has no tr hyphenation dictionary)', () => {
  const show = (t: string) => t.replace(/­/g, '-')
  it('words of 8+ letters get soft hyphens at Turkish syllable boundaries, 3+ letters each side', () => {
    expect(show(turkishSoftHyphens('Koşucularımızdan', 'tr-TR'))).toBe('Koşu-cu-la-rı-mız-dan')
    expect(show(turkishSoftHyphens('değişikliğimizdir', 'tr'))).toBe('deği-şik-li-ği-miz-dir')
    expect(show(turkishSoftHyphens('Bulaşık makinesi', 'tr'))).toBe('Bulaşık maki-nesi')
    expect(show(turkishSoftHyphens('Öğretmenler', 'tr'))).toBe('Öğret-men-ler')
  })
  it('other languages and short words are unchanged; a letter run between marks is its own word', () => {
    expect(turkishSoftHyphens('Internationalization', 'en')).toBe('Internationalization')
    expect(turkishSoftHyphens('Koşucularımızdan', undefined)).toBe('Koşucularımızdan')
    expect(turkishSoftHyphens('Ev', 'tr')).toBe('Ev')
    expect(show(turkishSoftHyphens("İstanbul'dakiler", 'tr'))).toBe("İstan-bul'dakiler")
  })
  it('a heading carries none: it fits its longest word instead', () => {
    const c = dom(HeadingBlock, 'heading', { text: 'Koşucularımızdan', level: 'h1' }, { locale: 'tr-TR' })
    expect(c.querySelector('h1')!.textContent).toBe('Koşucularımızdan')
  })
  it('a phone bar label in a Turkish app carries them', () => {
    const c = dom(BottomBarBlock, 'bottom-bar', { items: [{ label: 'Öğretmenler', href: '/o', icon: 'users' }] }, { locale: 'tr' })
    expect(c.querySelector('[data-pw-bar-label]')!.textContent).toBe('Öğ­ret­men­ler'.replace('Öğ­ret', 'Öğret'))
  })
})
