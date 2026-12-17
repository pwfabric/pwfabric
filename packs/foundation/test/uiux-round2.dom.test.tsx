/**
 * Findings measured on apps built with foundation 3.4.0, reproduced on 3.5.0:
 * - A19: navbar links, the brand, app-rail and bottom-bar items, language and
 *   breadcrumb links, always-underlined links and linked cards had no hover;
 * - A4: desktop navbar links (20–22px), table sort headers (20px) and
 *   language links (21px) were under 24px tall;
 * - A15: a button label never wrapped (a long Turkish word ran out of the
 *   frame at 390px); the navbar menu button was a text glyph;
 * - A2: the table's error line read 4.27:1 on its tint;
 * - A21: a required field without the app's ui.form.* word pointed at an
 *   empty message.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NAV_LINK_CSS, PRESS_CSS } from '../atoms/lib/_shared-utils.js'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { LanguageSwitchBlock } from '../atoms/blocks/control/language-switch/component.js'
import { BreadcrumbBlock } from '../atoms/blocks/control/breadcrumb/component.js'
import { LinkBlock } from '../atoms/blocks/control/link/component.js'
import { CardBlock } from '../atoms/blocks/container/card/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { ButtonBlock } from '../atoms/blocks/control/button/component.js'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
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
function html(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}): string {
  return renderToString(<BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>{node(C, type, props, context)}</BehaviorSurfaceProvider>)
}
const MANIFEST = (rel: string) => JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', rel, 'manifest.json'), 'utf8'))

describe('A19 hover and A4 24px: text links that navigate', () => {
  it('the shared rule: 24px tall without changing the text, an underline only where a pointer hovers', () => {
    expect(NAV_LINK_CSS).toContain(':where([data-pw-nav-link]) { display: inline-flex; align-items: center; min-height: 24px;')
    expect(NAV_LINK_CSS).toMatch(/@media \(hover: hover\) \{ \[data-pw-nav-link\]:hover \{ text-decoration-line: underline !important;/)
    expect(NAV_LINK_CSS).not.toMatch(/transition|font-size/)
  })
  it('navbar: every link, a menu header and the brand', () => {
    const out = html(NavbarBlock, 'navbar', {
      logoText: 'Kuzey', logoHref: '/',
      links: [{ label: 'Hizmetler', href: '/services' }, { label: 'Ekip', href: '/team', items: [{ label: 'Kurul', href: '/board' }] }],
    })
    expect(out).toContain(NAV_LINK_CSS)
    expect(out).toMatch(/<a[^>]*data-pw-nav-link=""[^>]*data-pw-nav-brand=""/)
    expect((out.match(/<a [^>]*data-pw-nav-link=""/g) ?? []).length).toBeGreaterThanOrEqual(3)
  })
  it('navbar CTA tints on hover', () => {
    const out = html(NavbarBlock, 'navbar', { logoText: 'V', showCTA: true, ctaLabel: 'Ücretsiz dene', ctaHref: '/try' })
    expect(out).toContain(PRESS_CSS)
    expect((out.match(/<a [^>]*data-pw-press=""[^>]*>Ücretsiz dene/g) ?? []).length).toBe(2)
  })
  it('language switch and breadcrumb links', () => {
    const lang = html(LanguageSwitchBlock, 'language-switch', {}, { locale: 'tr', locales: ['tr', 'en'], alternates: { tr: '/', en: '/en/' } })
    expect(lang).toContain(NAV_LINK_CSS)
    expect(lang).toMatch(/<a[^>]*data-pw-nav-link=""/)
    const crumb = html(BreadcrumbBlock, 'breadcrumb', { items: [{ label: 'Kurslarım', href: '/' }, { label: 'Döngüler' }] })
    expect(crumb).toContain(NAV_LINK_CSS)
    expect(crumb).toMatch(/<a[^>]*data-pw-crumb=""[^>]*data-pw-nav-link=""/)
  })
  it('an always-underlined link thickens its line on hover', () => {
    const out = html(LinkBlock, 'link', { text: 'Tüm yazılar', href: '/articles' })
    expect(out).toContain('data-pw-ul="always"')
    expect(out).toContain('@media (hover: hover) { [data-pw-ul="always"]:hover { text-decoration-thickness: 2px !important; } }')
  })
  it('a linked card shows a wash and a ring on hover', () => {
    const out = html(CardBlock, 'card', { href: '/transfer/' })
    expect(out).toContain('@media (hover: hover) { [data-pw-card-cover]:hover {')
    expect(out).toContain('box-shadow: inset 0 0 0 2px')
  })
  it('app-rail and bottom-bar items tint on hover', () => {
    const items = [{ label: 'Özet', href: '/', icon: 'home' }, { label: 'İşlemler', href: '/islemler', icon: 'list' }]
    const rail = html(AppRailBlock, 'app-rail', { items })
    expect((rail.match(/<a [^>]*href="\/islemler"[^>]*>/g) ?? []).every((a) => a.includes('data-pw-press=""'))).toBe(true)
    expect(rail).toContain(PRESS_CSS)
    const bar = html(BottomBarBlock, 'bottom-bar', { items })
    expect(bar).toMatch(/<a [^>]*href="\/islemler"[^>]*data-pw-press=""/)
  })
  it('table sort headers are 24px tall, the extra from the cell padding', () => {
    const out = html(TableBlock, 'table', {
      sortable: true,
      sortStateKey: 'sort',
      columns: [{ key: 'd', header: 'Tarih' }],
      data: [{ d: '2026-12-01' }],
    })
    expect(out).toMatch(/<button data-pw-press="" type="button" data-pw-hit=""[^>]*min-height:24px;margin:-2px 0/)
  })
})

describe('A15 long words', () => {
  it('a button label wraps inside the room it has and the button grows; a short one keeps its line', () => {
    const out = html(ButtonBlock, 'button', { label: 'Çekoslovakyalılaştıramadıklarımızdanmışsınızcasına', href: '/go' })
    expect(out).toMatch(/max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:center/)
    expect(out).toContain('[data-block-wrapper]:has(> [data-pw-btn-touch]) { max-width: 100%; }')
    expect(out).not.toMatch(/white-space:nowrap/)
    expect(out).not.toMatch(/[^-]height:\d/)
  })
  it('the navbar menu button is a drawn icon named by its label, no text glyph', () => {
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        {node(NavbarBlock, 'navbar', { logoText: 'K', links: [{ label: 'A', href: '/a' }] })}
      </BehaviorSurfaceProvider>,
    )
    const menu = container.querySelector('button[aria-controls]') as HTMLButtonElement
    expect(menu.textContent).toBe('')
    expect(menu.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  })
  it('the phone CTA beside the menu wraps a long label rather than run off the bar', () => {
    const out = html(NavbarBlock, 'navbar', { logoText: 'K', showCTA: true, ctaLabel: 'Bir görüşme planlayın', ctaHref: '/c' })
    expect(out).toMatch(/data-pw-nav-cta-narrow=""[^>]*white-space:normal;overflow-wrap:anywhere/)
  })
})

describe('A2 error text on the error tint', () => {
  it('the table error line mixes the error ink toward the text ink (alert block formula)', () => {
    const out = html(TableBlock, 'table', { columns: [{ key: 'a', header: 'A' }], data: [], errorWhen: 'İşlemler yüklenemedi.' })
    expect(out).toMatch(/role="alert"[^>]*color:color-mix\(in srgb, var\(--pw-color-error-ink, var\(--pw-color-error, #dc2626\)\) 55%, var\(--pw-color-text-on-card, var\(--pw-color-text\)\)\)/)
  })
})

describe('A21 a field never points at an empty message', () => {
  it('a required field declares the ui.form.* word it needs, so validation names a missing one', () => {
    expect(MANIFEST('form/input').definition.messages).toEqual([{ id: 'ui.form.required', when: 'required' }])
    expect(MANIFEST('form/textarea').definition.messages).toEqual([{ id: 'ui.form.required', when: 'required' }])
    expect(MANIFEST('form/select').definition.messages).toEqual([{ id: 'ui.form.select', when: 'required' }])
    expect(MANIFEST('form/radio').definition.messages).toEqual([{ id: 'ui.form.select', when: 'required' }])
    expect(MANIFEST('form/checkbox').definition.messages).toEqual([{ id: 'ui.form.checkbox', when: 'required' }])
  })
  it('before a submit no field is described by a message; after one, by a message with words', async () => {
    render(
      <AppMessagesContext.Provider value={{}}>
        <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
          {node(FormBlock, 'form', { submitLabel: 'Gönder' }, {}, 'f', [node(InputBlock, 'input', { name: 'name', label: 'Ad', required: true }, {}, 'n')])}
        </BehaviorSurfaceProvider>
      </AppMessagesContext.Provider>,
    )
    const field = document.querySelector('input[name="name"]') as HTMLInputElement
    expect(field.hasAttribute('aria-describedby')).toBe(false)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Gönder' }))
    })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const id = field.getAttribute('aria-describedby')
    if (id) expect(document.getElementById(id)!.textContent!.trim()).not.toBe('')
    else expect(document.querySelector('[data-pw-field-error]')).toBeNull()
  })
})
