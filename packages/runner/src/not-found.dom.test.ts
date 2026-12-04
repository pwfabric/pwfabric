/**
 * The runner's own not-found page is held to the app's bar: a main landmark,
 * words in the theme's own colour, a way back at least 44px tall with a hover.
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest'
import { renderNotFound } from './not-found.js'

afterEach(() => {
  document.body.innerHTML = ''
})

function drawn(): HTMLElement {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const words: Record<string, string> = { 'notFound.title': 'Page not found', 'notFound.body': 'No such page.', 'notFound.home': 'Home' }
  renderNotFound({ container, appTitle: 'Shop', entry: 'home', toHref: (k) => `#/${k}`, messages: (key: string) => words[key] ?? '' } as never)
  return container.querySelector('[data-pw-not-found]') as HTMLElement
}

describe('renderNotFound', () => {
  it('is the main landmark, with the app words', () => {
    const page = drawn()
    expect(page.tagName).toBe('MAIN')
    expect(page.querySelector('h1')?.textContent).toBe('Page not found')
    expect(page.querySelector('a')?.getAttribute('href')).toBe('#/home')
  })

  it('fades no word: contrast is the theme text colour on its background', () => {
    for (const p of drawn().querySelectorAll('p')) expect(p.style.opacity).toBe('')
  })

  it('the way back is at least 44px tall and has a hover and a focus ring', () => {
    const page = drawn()
    const a = page.querySelector('a') as HTMLAnchorElement
    expect(a.style.minHeight).toBe('44px')
    const css = page.querySelector('style')?.textContent ?? ''
    expect(css).toContain('[data-pw-not-found] a:hover{')
    expect(css).toContain('[data-pw-not-found] a:focus-visible{')
  })
})
