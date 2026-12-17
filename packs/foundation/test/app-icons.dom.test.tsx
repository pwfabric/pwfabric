/**
 * The app's own icons (app/icons/<name>.svg, engine 3.5 `context.icons`):
 * every block that takes an icon name draws the app's icon before the set's,
 * inside its own 24×24 svg with stroke="currentColor", so the icon takes the
 * text colour it sits in, in dark mode as in light. An unknown name still
 * falls back as before; a set name the app redraws is the app's drawing.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { ButtonBlock } from '../atoms/blocks/control/button/component.js'
import { IconBlock } from '../atoms/blocks/control/icon/component.js'
import { BottomBarBlock } from '../atoms/blocks/layout/bottom-bar/component.js'
import { AppRailBlock } from '../atoms/blocks/layout/app-rail/component.js'
import { BadgeBlock } from '../atoms/blocks/control/badge/component.js'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { ICON_PATHS, iconOf } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>

const QR = ['<rect width="5" height="5" x="3" y="3" rx="1"/>', '<rect width="5" height="5" x="16" y="3" rx="1"/>', '<path d="M21 21v.01"/>']
const HOME = ['<path d="M4 20h16"/>']
const ICONS = { qr: QR, home: HOME }
/** The text ink of a dark theme: the colour the icon must take. */
const DARK_INK = 'rgb(244, 244, 245)'

function mount(C: unknown, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}): HTMLElement {
  const Comp = C as AnyBlock
  return render(
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <div data-theme="dark" style={{ color: DARK_INK, background: 'rgb(9, 9, 11)' }}>
        <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live', colorScheme: 'dark', icons: ICONS, ...context }} />
      </div>
    </BehaviorSurfaceProvider>,
  ).container
}

/** The svg drawing the app icon, checked to be drawn like the set: strokes in currentColor, no colour of its own. */
function drawnInk(svg: SVGElement | null | undefined, drawing: readonly string[]): string {
  expect(svg).toBeTruthy()
  const el = svg as SVGElement
  expect(el.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(el.getAttribute('fill')).toBe('none')
  expect(el.getAttribute('stroke')).toBe('currentColor')
  // The drawing is the app's, element for element.
  const probe = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  probe.innerHTML = drawing.join('')
  expect(el.innerHTML).toBe(probe.innerHTML)
  // Nothing inside paints a colour of its own: it is the text ink around it.
  for (const child of el.querySelectorAll('*')) {
    expect(child.getAttribute('stroke')).toBeNull()
    expect(child.getAttribute('fill')).toBeNull()
  }
  return inkOf(el)
}

/**
 * The colour the svg's currentColor resolves to: the nearest colour set on it
 * or around it (jsdom does not resolve `inherit` or custom properties). A
 * theme token (`var(--pw-color-…)`) or the dark ground's own ink: either way
 * the theme's, so it follows dark mode.
 */
function inkOf(el: Element): string {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const color = (at as HTMLElement).style?.color
    if (color && color !== 'inherit' && color !== 'currentcolor' && color !== 'currentColor') return color
  }
  return ''
}

const THEME_INK = /^var\(--pw-color-[a-z-]+/

describe('iconOf: the app first, then the set', () => {
  it('an app icon, a set icon the app redraws, a set icon, an unknown name', () => {
    expect(iconOf('qr', ICONS)).toBe(QR)
    expect(iconOf('home', ICONS)).toBe(HOME)
    expect(iconOf('home', undefined)).toBe(ICON_PATHS.home)
    expect(iconOf('search', ICONS)).toBe(ICON_PATHS.search)
    expect(iconOf('nope', ICONS)).toBeUndefined()
    expect(iconOf('toString', ICONS)).toBeUndefined()
    expect(iconOf(undefined, ICONS)).toBeUndefined()
  })
})

describe('an app icon in the blocks that take an icon name', () => {
  it('a button draws the app icon beside its label, in the text ink of a dark theme', () => {
    const c = mount(ButtonBlock, 'button', { label: 'Scan to pay', icon: 'qr', variant: 'ghost' })
    const button = c.querySelector('button')!
    expect(button.textContent).toContain('Scan to pay')
    const ink = drawnInk(button.querySelector('svg'), QR)
    expect(ink === DARK_INK || THEME_INK.test(ink), ink).toBe(true)
    expect(ink).toBe(inkOf(button))
  })

  it('a bottom bar draws the app icon on its item, in the item ink', () => {
    const c = mount(BottomBarBlock, 'bottom-bar', { items: [{ label: 'Pay', href: '/pay', icon: 'qr' }, { label: 'Home', href: '/', icon: 'home' }], activeHref: '/' })
    const pay = [...c.querySelectorAll('a')].find((a) => a.textContent?.includes('Pay'))!
    const ink = drawnInk(pay.querySelector('svg'), QR)
    expect(ink === DARK_INK || THEME_INK.test(ink), ink).toBe(true)
    expect(ink).toBe(inkOf(pay))
    // The app's own drawing of a set name replaces the set's.
    const home = [...c.querySelectorAll('a')].find((a) => a.textContent?.includes('Home'))!
    drawnInk(home.querySelector('svg'), HOME)
  })

  it('the icon block, an app rail, a badge and a field affix draw it too', () => {
    drawnInk(mount(IconBlock, 'icon', { name: 'qr' }).querySelector('svg'), QR)
    drawnInk(mount(AppRailBlock, 'app-rail', { items: [{ label: 'Pay', href: '/pay', icon: 'qr' }] }).querySelector('a svg'), QR)
    drawnInk(mount(BadgeBlock, 'badge', { text: 'Paid', icon: 'qr' }).querySelector('svg'), QR)
    drawnInk(mount(InputBlock, 'input', { label: 'Code', leadingIcon: 'qr' }).querySelector('[data-affix="leading"] svg'), QR)
  })

  it('without app icons (an older engine) the set is drawn as before, an unknown name as a circle', () => {
    const c = mount(ButtonBlock, 'button', { label: 'Go', icon: 'qr' }, { icons: undefined })
    expect(c.querySelector('button svg')!.innerHTML).toContain('circle')
    const s = mount(ButtonBlock, 'button', { label: 'Find', icon: 'search' }, { icons: undefined })
    expect(s.querySelector('button svg')!.innerHTML).toContain('m21 21-4.34-4.34')
  })

  it('a badge draws a built-in icon inline (no mask token, so no empty gap), an unknown name as a circle', () => {
    const zap = mount(BadgeBlock, 'badge', { text: 'Streak', icon: 'zap' }, { icons: undefined })
    expect(zap.querySelector('span[class~="pw-icon"]')).toBeNull()
    drawnInk(zap.querySelector('svg'), ICON_PATHS.zap ?? [])
    const unknown = mount(BadgeBlock, 'badge', { text: 'Odd', icon: 'no-such-icon' }, { icons: undefined })
    expect(unknown.querySelector('svg')!.innerHTML).toContain('circle')
  })
})
