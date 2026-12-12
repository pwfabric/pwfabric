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
