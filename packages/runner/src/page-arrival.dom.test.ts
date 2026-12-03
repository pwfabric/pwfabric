/**
 * @vitest-environment jsdom
 *
 * After client-side navigation focus moves to the new page (WCAG 2.4.3) and
 * its title is said in a polite live region (4.1.3). Measured before (lab,
 * engine 3.11.0): focus stayed on the followed link, or fell to <body>.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANNOUNCER_ATTR, announceTitle, arrivalTarget, arrive } from './page-arrival.js'

let root: HTMLElement
beforeEach(() => {
  root = document.createElement('div')
  root.id = 'app'
  document.body.appendChild(root)
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  document.head.innerHTML = ''
  document.title = ''
})

const page = (html: string): void => {
  root.innerHTML = html
}
const region = (): HTMLElement | null => document.querySelector(`[${ANNOUNCER_ATTR}][aria-live]`)

describe('arrivalTarget', () => {
  it('is the main landmark’s first h1, else (on the last try) the landmark, else the root', () => {
    page('<header><h1>Brand</h1></header><main id="m"><p>x</p><h1 id="t">Team</h1></main>')
    expect(arrivalTarget(root, null, false)?.id).toBe('t')
    page('<main id="m"><p>loading</p></main>')
    expect(arrivalTarget(root, null, false)).toBeNull()
    expect(arrivalTarget(root, null, true)?.id).toBe('m')
    page('<div><h1 id="t">Page</h1></div>')
    expect(arrivalTarget(root, null, false)?.id).toBe('t')
    page('<div>nothing</div>')
    expect(arrivalTarget(root, null, true)).toBe(root)
  })

  it('an anchored element wins', () => {
    page('<main><h1>Team</h1><section id="prices"></section></main>')
    const anchored = root.querySelector<HTMLElement>('#prices')
    expect(arrivalTarget(root, anchored, false)).toBe(anchored)
  })
})

describe('arrive', () => {
  it('focuses the new page’s heading without scrolling, and says the title politely', async () => {
    vi.useFakeTimers()
    const link = document.createElement('a')
    link.href = '#/team'
    document.body.appendChild(link)
    link.focus()
    page('<main><h1 id="old">Home</h1></main>')
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    arrive({ doc: document, root, anchored: () => null, current: () => true })
    // The renderer commits the new page after the call.
    page('<main><h1 id="new">Team</h1></main>')
    document.title = 'Team · Café'
    await vi.advanceTimersByTimeAsync(0)
    const h1 = root.querySelector('#new') as HTMLElement
    expect(document.activeElement).toBe(h1)
    expect(h1.getAttribute('tabindex')).toBe('-1')
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(region()?.getAttribute('aria-live')).toBe('polite')
    await vi.advanceTimersByTimeAsync(300)
    expect(region()?.textContent).toBe('Team · Café')
  })

  it('does not take the page being left: waits for the new one, then settles for the landmark', async () => {
    vi.useFakeTimers()
    page('<main id="m"><h1 id="old">Home</h1></main>')
    arrive({ doc: document, root, anchored: () => null, current: () => true, wait: 500 })
    await vi.advanceTimersByTimeAsync(0)
    expect(document.activeElement).toBe(document.body)
    page('<main id="m2"><p>loading</p></main>')
    await vi.advanceTimersByTimeAsync(500)
    expect(document.activeElement?.id).toBe('m2')
  })

  it('leaves focus alone when the visitor moved it, or another page was asked for', async () => {
    vi.useFakeTimers()
    page('<main><h1>Old</h1></main>')
    let current = true
    arrive({ doc: document, root, anchored: () => null, current: () => current })
    current = false
    page('<main><h1 id="a">A</h1></main>')
    await vi.advanceTimersByTimeAsync(2000)
    expect(document.activeElement).toBe(document.body)

    arrive({ doc: document, root, anchored: () => null, current: () => true })
    const field = document.createElement('input')
    document.body.appendChild(field)
    field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    field.focus()
    page('<main><h1 id="b">B</h1></main>')
    await vi.advanceTimersByTimeAsync(2000)
    expect(document.activeElement).toBe(field)
  })

  it('overrides focus moved by script while the page was drawn (the renderer’s focus keeper)', async () => {
    vi.useFakeTimers()
    page('<main><h1>Old</h1></main>')
    arrive({ doc: document, root, anchored: () => null, current: () => true })
    page('<main><a id="cta" href="#/x">Go</a><h1 id="new">New</h1></main>')
    ;(root.querySelector('#cta') as HTMLElement).focus()
    await vi.advanceTimersByTimeAsync(0)
    expect(document.activeElement?.id).toBe('new')
  })

  it('says the same title twice when visited twice', async () => {
    vi.useFakeTimers()
    document.title = 'Menu'
    announceTitle(document)
    await vi.advanceTimersByTimeAsync(300)
    expect(region()?.textContent).toBe('Menu')
    announceTitle(document)
    expect(region()?.textContent).toBe('')
    await vi.advanceTimersByTimeAsync(300)
    expect(region()?.textContent).toBe('Menu')
    expect(document.querySelectorAll(`[${ANNOUNCER_ATTR}][aria-live]`)).toHaveLength(1)
  })
})
