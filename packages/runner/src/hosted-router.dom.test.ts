/**
 * The hosted router: a RouterHandle over an AddressAdapter and a root element.
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryAddress } from './address-adapters.js'
import { addressTable } from '@pwfabric/contracts/app-locales'
import { createHostedRouter } from './hosted-router.js'

const PAGES = ['home', 'orders', 'haber']
let stops: Array<() => void> = []
afterEach(() => {
  for (const s of stops) s()
  stops = []
  document.body.innerHTML = ''
})

function setup(initial = '/') {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const address = memoryAddress(initial)
  const router = createHostedRouter(address, PAGES, 'home', root)
  const onChange = vi.fn()
  router.start(onChange)
  stops.push(() => router.stop?.())
  return { root, address, router, onChange }
}

describe('hosted router: links to sibling apps', () => {
  it('a link the host takes goes to the host, not to the app\'s own address', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const address = memoryAddress('/orders')
    const taken: string[] = []
    const router = createHostedRouter(address, PAGES, 'home', root, undefined, (href) => (href.startsWith('/b/') ? (taken.push(href), true) : false))
    router.start(() => undefined)
    stops.push(() => router.stop?.())
    root.innerHTML = '<a id="x" href="/b/akis">x</a><a id="y" href="/haber">y</a>'
    ;(root.querySelector('#x') as HTMLElement).click()
    expect(taken).toEqual(['/b/akis'])
    expect(address.read()).toBe('/orders')
    ;(root.querySelector('#y') as HTMLElement).click()
    expect(address.read()).toBe('/haber')
  })
})

describe('hosted router', () => {
  it('names the entry for /, a page for its address, null for an unknown one', () => {
    const { address, router } = setup()
    expect(router.current()).toBe('home')
    address.write('/orders', 'push')
    expect(router.current()).toBe('orders')
    address.write('/nope', 'push')
    expect(router.current()).toBeNull()
  })
  it('reads the query and writes it without a change event', () => {
    const { address, router, onChange } = setup('/haber?id=4')
    expect(router.query()).toBe('id=4')
    router.writeQuery('id=5', 'replace')
    expect(address.read()).toBe('/haber?id=5')
    expect(onChange).not.toHaveBeenCalled()
  })
  it('an outside address change fires onChange, queryOnly for the same page', () => {
    const { address, onChange } = setup('/haber?id=4')
    address.write('/haber?id=5', 'push')
    expect(onChange).toHaveBeenLastCalledWith({ queryOnly: true })
    address.write('/orders', 'push')
    expect(onChange).toHaveBeenLastCalledWith({})
  })
  it('a click on a link of the app inside the root is followed, not navigated', () => {
    const { root, address, onChange } = setup()
    root.innerHTML = '<a id="l" href="#/orders">x</a>'
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    root.querySelector('a')!.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(address.read()).toBe('/orders')
    expect(onChange).toHaveBeenCalledTimes(1)
  })
  it('a link the app authored as an absolute path is the app\'s own address, not a navigation of the page', () => {
    const { root, address } = setup()
    root.innerHTML = '<a href="/orders?x=1">x</a><a href="https://other.example/">o</a>'
    const [own, other] = Array.from(root.querySelectorAll('a'))
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    own!.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(address.read()).toBe('/orders?x=1')
    const ev2 = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    other!.dispatchEvent(ev2)
    expect(ev2.defaultPrevented).toBe(false)
  })
  it('a click outside the root is ignored', () => {
    const { address } = setup()
    document.body.insertAdjacentHTML('beforeend', '<a id="o" href="#/orders">x</a>')
    document.getElementById('o')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(address.read()).toBe('/')
  })
  it('toHref builds the adapter form; follow takes an app href and refuses others', () => {
    const { router, address } = setup()
    expect(router.toHref('orders')).toBe('#/orders')
    expect(router.follow('#/orders')).toBe(true)
    expect(address.read()).toBe('/orders')
    expect(router.follow('https://example.org/')).toBe(false)
  })
  it('stop removes the listeners', () => {
    const { root, address, router, onChange } = setup()
    router.stop?.()
    root.innerHTML = '<a href="#/orders">x</a>'
    root.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    address.write('/haber', 'push')
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('hosted router: anchors, scroll and keys', () => {
  it('a click on an in-page anchor scrolls to the element in the root and does not change the address', () => {
    const { root, address, onChange } = setup()
    root.innerHTML = '<a id="l" href="#rsvp">x</a><section id="rsvp"></section>'
    const target = root.querySelector('#rsvp') as HTMLElement
    const scroll = vi.fn()
    target.scrollIntoView = scroll
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    root.querySelector('a')!.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(scroll).toHaveBeenCalled()
    expect(address.read()).toBe('/')
    expect(onChange).not.toHaveBeenCalled()
  })
  it('follow of an anchor is handled in the page even when the element is missing', () => {
    const { router } = setup()
    expect(router.follow('#nowhere')).toBe(true)
  })
  it('clicks with a modifier, another button, a target, a download or from a prevented event are left alone', () => {
    const { root, address } = setup()
    root.innerHTML =
      '<a id="a" href="#/orders">a</a><a id="b" href="#/orders" target="_blank">b</a><a id="c" href="#/orders" download>c</a>'
    const fire = (id: string, init: MouseEventInit): MouseEvent => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
      root.querySelector(`#${id}`)!.dispatchEvent(ev)
      return ev
    }
    expect(fire('a', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(fire('a', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(fire('a', { button: 1 }).defaultPrevented).toBe(false)
    expect(fire('b', {}).defaultPrevented).toBe(false)
    expect(fire('c', {}).defaultPrevented).toBe(false)
    expect(address.read()).toBe('/')
    // an event someone already handled
    root.addEventListener('click', (e) => e.preventDefault(), true)
    fire('a', {})
    expect(address.read()).toBe('/')
  })
  it('an anchor in the address is scrolled to when the page is drawn, else the root is brought into view when it is off screen', () => {
    const { root, address, router } = setup('/orders#sec')
    root.innerHTML = '<div id="sec"></div>'
    const sec = root.querySelector('#sec') as HTMLElement
    sec.scrollIntoView = vi.fn()
    router.applyScroll()
    expect(sec.scrollIntoView).toHaveBeenCalled()
    expect(router.anchored()).toBe(sec)

    address.write('/haber', 'push') // a move: the root is above the viewport in jsdom (top 0 is on screen), so nothing to scroll
    root.scrollIntoView = vi.fn()
    root.getBoundingClientRect = () => ({ top: -50 }) as DOMRect
    router.applyScroll()
    expect(root.scrollIntoView).toHaveBeenCalled()
    expect(router.anchored()).toBeNull()
  })
  it('keyOf names the page a href leads to, null for a foreign href or an unknown page', () => {
    const { router } = setup()
    expect(router.keyOf?.('#/orders')).toBe('orders')
    expect(router.keyOf?.('/haber?id=1')).toBe('haber')
    expect(router.keyOf?.('#/nope')).toBeNull()
    expect(router.keyOf?.('https://other.example/')).toBeNull()
  })
  it('writeQuery keeps the path and anchor and drops the query when empty', () => {
    const { address, router } = setup('/haber?id=4#top')
    router.writeQuery('id=5', 'push')
    expect(address.read()).toBe('/haber?id=5#top')
    router.writeQuery('', 'replace')
    expect(address.read()).toBe('/haber#top')
  })
  it('follow of an href that is a page of the app goes there; the host\'s refusal falls through to the app', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const address = memoryAddress('/')
    const router = createHostedRouter(address, PAGES, 'home', root, undefined, (href) => href === '/sibling')
    router.start(() => undefined)
    stops.push(() => router.stop?.())
    expect(router.follow('/sibling')).toBe(true)
    expect(address.read()).toBe('/')
    expect(router.follow('/orders')).toBe(true)
    expect(address.read()).toBe('/orders')
  })
  it('with locales, hrefs and the shown locale follow the address', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const declaration = { locales: ['en', 'de'], defaultLocale: 'en' }
    const { addresses } = addressTable(declaration, PAGES, 'home', (k) => (k === 'orders' ? { de: 'bestellungen' } : undefined))
    const address = memoryAddress('/')
    const router = createHostedRouter(address, PAGES, 'home', root, { declaration, addresses })
    router.start(() => undefined)
    stops.push(() => router.stop?.())
    expect(router.locale()).toBe('en')
    address.write('/de/bestellungen', 'push')
    expect(router.current()).toBe('orders')
    expect(router.locale()).toBe('de')
    expect(router.hrefIn('en', 'orders')).toBe('#/orders')
    expect(router.toHref('orders')).toBe('#/de/bestellungen')
  })
})
