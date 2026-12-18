/**
 * The shells' account trigger: named by the app's `ui.account.menu` word plus
 * the signed-in name (on a phone the avatar is all it shows — axe button-name
 * critical), never an English fallback; trigger and menu rows
 * answer hover (only where a pointer hovers), show the focus ring and are 44px
 * on touch; each shell declares the word under the runner-injected `account`.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { accountMenuName } from '../atoms/lib/_shared-account-menu.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>
function el(C: unknown, type: string, props: Record<string, unknown>, messages?: Record<string, string>) {
  const Comp = C as AnyBlock
  const block = (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live', viewport: 'xs' }} />
    </BehaviorSurfaceProvider>
  )
  return messages ? <AppMessagesContext.Provider value={messages}>{block}</AppMessagesContext.Provider> : block
}

const account = { state: 'signed-in', name: 'Ayşe Yılmaz', profileHref: '/profil' }
const shells: Array<[string, unknown, Record<string, unknown>]> = [
  ['navbar', NavbarBlock, { logoText: 'Kafe' }],
  ['app-rail', AppRailBlock, { items: [{ label: 'Ana sayfa', href: '/' }] }],
  ['bottom-bar', BottomBarBlock, { items: [{ label: 'Ana sayfa', href: '/' }] }],
]

describe('account trigger: named by the app’s word and the signed-in name', () => {
  it.each(shells)('%s: a word without {name} gets the name after it', (type, C, props) => {
    render(el(C, type, { ...props, account }, { 'ui.account.menu': 'Hesap menüsü' }))
    expect(screen.getAllByRole('button', { name: 'Hesap menüsü, Ayşe Yılmaz' }).length).toBeGreaterThan(0)
  })

  it.each(shells)('%s: a word placing {name} is used as is', (type, C, props) => {
    render(el(C, type, { ...props, account }, { 'ui.account.menu': '{name} hesabı' }))
    expect(screen.getAllByRole('button', { name: 'Ayşe Yılmaz hesabı' }).length).toBeGreaterThan(0)
  })

  it.each(shells)('%s: with no word the trigger is still named — by the name, never English', (type, C, props) => {
    render(el(C, type, { ...props, account }, {}))
    const triggers = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pw-account="signed-in"] > button'))
    expect(triggers.length).toBeGreaterThan(0)
    for (const t of triggers) expect(t.getAttribute('aria-label')).toBe('Ayşe Yılmaz')
    expect(document.body.innerHTML).not.toMatch(/account menu|Account/)
  })

  it('accountMenuName joins word and name', () => {
    expect(accountMenuName('Hesap', 'Ada')).toBe('Hesap, Ada')
    expect(accountMenuName('Ada hesabı', 'Ada')).toBe('Ada hesabı')
    expect(accountMenuName('', 'Ada')).toBe('Ada')
    expect(accountMenuName('Hesap', '')).toBe('Hesap')
  })
})

describe('account trigger and menu rows: hover, focus ring, touch targets', () => {
  it.each(shells)('%s: the control carries the hover/focus/touch rules', async (type, C, props) => {
    render(el(C, type, { ...props, account }, { 'ui.account.menu': 'Hesap menüsü', 'ui.account.signOut': 'Çıkış yap', 'ui.account.profile': 'Profil' }))
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n')
    expect(css).toMatch(/@media \(hover: hover\) \{ \[data-pw-account\] > button:hover, \[data-pw-account\] \[role="menuitem"\]:hover \{ background-image: linear-gradient\(color-mix\(in srgb, currentColor 10%, transparent\) 0 0\) !important/)
    expect(css).toContain('[data-pw-account] > button:focus-visible, [data-pw-account] [role="menuitem"]:focus-visible { outline: var(--pw-focus-ring-width, 2px) solid')
    expect(css).toMatch(/\(pointer: coarse\) \{ \[data-pw-account\] > button, \[data-pw-account\] > a \{ min-height: 44px; min-width: 44px;/)
    expect(css).toContain('[data-pw-account] [role="menuitem"] { min-height: 44px !important; }')

    const trigger = screen.getAllByRole('button', { name: 'Hesap menüsü, Ayşe Yılmaz' })[0] as HTMLButtonElement
    await act(async () => fireEvent.click(trigger))
    const rows = screen.getAllByRole('menuitem')
    expect(rows.map((r) => r.textContent)).toEqual(['Profil', 'Çıkış yap'])
    // The tint is CSS (hover-gated), not painted from mouse events on a touch screen.
    for (const r of rows) {
      fireEvent.mouseEnter(r)
      expect(r.style.backgroundColor).toBe('transparent')
      expect(r.closest('[data-pw-account]')).not.toBeNull()
    }
  })
})

describe('each shell declares ui.account.menu under the injected account prop', () => {
  it.each(['navbar', 'app-rail', 'bottom-bar'])('%s', (type) => {
    const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'layout', type, 'manifest.json'), 'utf8'))
    expect(manifest.definition.messages).toContainEqual({ id: 'ui.account.menu', when: 'account' })
    expect(manifest.definition.props.some((p: { name: string }) => p.name === 'account')).toBe(true)
  })
})
