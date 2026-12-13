// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { documentAddress } from '../address.js'

afterEach(() => history.replaceState(null, '', '/'))

describe('documentAddress and pw-locationchange', () => {
  it('a query write fires it once with the new href; an unchanged write fires nothing', () => {
    const seen: string[] = []
    const on = (e: Event): void => {
      seen.push((e as CustomEvent<{ href: string }>).detail.href)
    }
    window.addEventListener('pw-locationchange', on)
    const address = documentAddress()
    address.writeQuery?.({ q: 'a' }, 'push')
    address.writeQuery?.({ q: 'a' }, 'push')
    window.removeEventListener('pw-locationchange', on)
    expect(seen).toEqual([`${location.origin}/?q=a`])
  })
})
