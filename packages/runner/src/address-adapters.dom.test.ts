/**
 * Address adapters — where a hosted app's address lives (memory, hash, path, or nested under a host's address).
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashAddress, memoryAddress, pathAddress, prefixedAddress } from './address-adapters.js'

afterEach(() => {
  history.replaceState(null, '', '/')
})

describe('memoryAddress', () => {
  it('reads what was written and tells subscribers', () => {
    const a = memoryAddress('/')
    const seen = vi.fn()
    a.subscribe(seen)
    a.write('/orders?x=1', 'push')
    expect(a.read()).toBe('/orders?x=1')
    expect(seen).toHaveBeenCalledTimes(1)
  })
  it('writes no location, history or title', () => {
    const before = location.href
    const title = document.title
    memoryAddress('/').write('/a', 'push')
    expect(location.href).toBe(before)
    expect(document.title).toBe(title)
  })
  it('hrefs are #/ forms and parse back', () => {
    const a = memoryAddress('/')
    expect(a.href('/orders')).toBe('#/orders')
    expect(a.parse('#/orders?x=1')).toBe('/orders?x=1')
    expect(a.parse('https://x.example/')).toBeNull()
    expect(a.parse('#anchor')).toBeNull()
  })
})

describe('hashAddress', () => {
  it('reads the part of the hash under its prefix', () => {
    history.replaceState(null, '', '/#/shop/orders?x=1')
    const a = hashAddress('/shop')
    expect(a.read()).toBe('/orders?x=1')
  })
  it('an address outside its prefix reads as the entry', () => {
    history.replaceState(null, '', '/#/other/page')
    expect(hashAddress('/shop').read()).toBe('/')
  })
  it('writes under its prefix without touching the title', () => {
    const a = hashAddress('/shop')
    a.write('/orders', 'push')
    expect(location.hash).toBe('#/shop/orders')
  })
})

describe('pathAddress', () => {
  it('reads the path below base and prefix', () => {
    history.replaceState(null, '', '/shop/orders?x=1#top')
    expect(pathAddress('', '/shop').read()).toBe('/orders?x=1#top')
  })
  it('writes below base and prefix', () => {
    pathAddress('', '/shop').write('/orders?x=1', 'push')
    expect(location.pathname + location.search).toBe('/shop/orders?x=1')
  })
  it('parse refuses another origin and a path outside the prefix', () => {
    const a = pathAddress('', '/shop')
    expect(a.parse('https://elsewhere.example/shop/x')).toBeNull()
    expect(a.parse('/other/x')).toBeNull()
    expect(a.parse('/shop/x?y=1')).toBe('/x?y=1')
  })
})

describe('prefixedAddress', () => {
  it('strips and adds the prefix and keeps ? and # content intact', () => {
    const outer = memoryAddress('/shop/orders?a=b%26c#x')
    const inner = prefixedAddress(outer, '/shop')
    expect(inner.read()).toBe('/orders?a=b%26c#x')
    inner.write('/notices?q=1%232', 'replace')
    expect(outer.read()).toBe('/shop/notices?q=1%232')
  })
  it('subscribes through the outer address', () => {
    const outer = memoryAddress('/')
    const inner = prefixedAddress(outer, '/shop')
    const seen = vi.fn()
    inner.subscribe(seen)
    outer.write('/shop/x', 'push')
    expect(seen).toHaveBeenCalled()
  })
})

describe('address adapters: hrefs, subscriptions from outside, parse', () => {
  it('hashAddress builds hrefs under its prefix and parses them back', () => {
    const a = hashAddress('/shop')
    expect(a.href('/orders?x=1')).toBe('#/shop/orders?x=1')
    expect(a.href('/')).toBe('#/shop')
    expect(a.parse('#/shop/orders?x=1')).toBe('/orders?x=1')
    expect(a.parse('#/other/orders')).toBeNull()
    expect(a.parse('/shop/orders')).toBeNull()
  })
  it('hashAddress reads the entry when the hash names no address', () => {
    history.replaceState(null, '', '/#anchor')
    expect(hashAddress('/shop').read()).toBe('/')
  })
  it('hashAddress write with replace keeps the history length and tells subscribers; the entry is written without a path', () => {
    const a = hashAddress('/shop')
    const seen = vi.fn()
    const off = a.subscribe(seen)
    const length = history.length
    a.write('/orders', 'replace')
    expect(history.length).toBe(length)
    expect(location.hash).toBe('#/shop/orders')
    a.write('/', 'replace')
    expect(location.hash).toBe('#/shop')
    expect(seen).toHaveBeenCalledTimes(2)
    off()
    a.write('/x', 'replace')
    expect(seen).toHaveBeenCalledTimes(2)
  })
  it('hashAddress tells subscribers when the page hash or history changes from outside, once listeners are installed', () => {
    const a = hashAddress('')
    const seen = vi.fn()
    a.subscribe(seen)
    a.subscribe(() => undefined) // a second subscriber does not install the window listeners again
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(seen).toHaveBeenCalledTimes(2)
  })
  it('pathAddress builds hrefs below base and prefix and writes with replace', () => {
    const a = pathAddress('/base/', '/shop')
    expect(a.href('/orders?x=1')).toBe('/base/shop/orders?x=1')
    expect(a.href('/')).toBe('/base/shop')
    const seen = vi.fn()
    a.subscribe(seen)
    a.subscribe(() => undefined)
    a.write('/orders', 'replace')
    expect(location.pathname).toBe('/base/shop/orders')
    expect(a.read()).toBe('/orders')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(seen).toHaveBeenCalledTimes(2)
  })
  it('pathAddress reads the entry outside its prefix and refuses a href that is no URL', () => {
    history.replaceState(null, '', '/elsewhere')
    const a = pathAddress('', '/shop')
    expect(a.read()).toBe('/')
    expect(a.parse('http://[bad')).toBeNull()
  })
  it('a pathAddress with no base and no prefix is the root', () => {
    expect(pathAddress('').href('/')).toBe('/')
  })
  it('prefixedAddress builds hrefs and parses them through the outer address', () => {
    const outer = memoryAddress('/')
    const inner = prefixedAddress(outer, '/shop')
    expect(inner.href('/orders')).toBe('#/shop/orders')
    expect(inner.href('/')).toBe('#/shop')
    expect(inner.parse('#/shop/orders?x=1')).toBe('/orders?x=1')
    expect(inner.parse('#/other/orders')).toBeNull()
    expect(inner.parse('https://x.example/')).toBeNull()
    inner.write('/', 'push')
    expect(outer.read()).toBe('/shop')
    expect(inner.read()).toBe('/')
  })
  it('memoryAddress normalises an empty address, a bare query and a bare anchor to the entry', () => {
    expect(memoryAddress('').read()).toBe('/')
    expect(memoryAddress('?a=1').read()).toBe('/?a=1')
    expect(memoryAddress('#top').read()).toBe('/#top')
  })
  it('an unsubscribed memory listener is no longer told', () => {
    const a = memoryAddress('/')
    const seen = vi.fn()
    a.subscribe(seen)()
    a.write('/x', 'push')
    expect(seen).not.toHaveBeenCalled()
  })
})
