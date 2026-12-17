/**
 * data.list (Lit) through the engine's renderer. Ported from foundation's
 * form-controls ("unset text shows nothing": list) plus the list's own rules
 * (markers, row fields, ordered list). No assertion changed except reading
 * the block's wrapper text without the renderer's <style> elements.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw } from './support/draw.js'
import { listItemText } from '../atoms/blocks/data/list/component.js'

afterEach(cleanup)

const list = (props: Record<string, unknown>) => draw({ id: 'l', type: 'list', props }).container
const own = (c: HTMLElement) => c.querySelector('[id="l"]') as HTMLElement

describe('list', () => {
  it('unset items show nothing to a visitor', () => {
    const c = list({})
    expect(own(c).querySelectorAll('li')).toHaveLength(0)
    expect(own(c).textContent).toBe('')
  })
  it('strings, numbers and row objects: textField (dotted), else label/name/title', () => {
    expect(listItemText({ data: { title: 'X' } }, 'data.title')).toBe('X')
    expect(listItemText({ name: 'N' })).toBe('N')
    expect(listItemText(7)).toBe('7')
    expect(listItemText(null)).toBe('')
    const items = [...own(list({ items: [{ data: { name: 'A' } }, { data: { name: 'B' } }], textField: 'data.name' })).querySelectorAll('li')].map((li) => li.textContent)
    expect(items).toEqual(['A', 'B'])
  })
  it('decimal is an <ol>; disc a <ul> with the native marker', () => {
    expect(own(list({ items: ['a'], style: 'decimal' })).tagName).toBe('OL')
    cleanup()
    const ul = own(list({ items: ['a'] }))
    expect(ul.tagName).toBe('UL')
    expect(ul.style.listStyleType).toBe('disc')
    expect(ul.style.paddingLeft).toBe('1.5em')
  })
  it('check and arrow draw their own marker; none draws none', () => {
    expect(own(list({ items: ['a'], style: 'check' })).querySelector('li span')!.textContent).toBe('\u2713')
    cleanup()
    expect(own(list({ items: ['a'], style: 'arrow' })).querySelector('li span')!.textContent).toBe('\u2192')
    cleanup()
    const none = own(list({ items: ['a'], style: 'none' }))
    expect(none.querySelectorAll('li span')).toHaveLength(1)
    expect(none.style.listStyleType).toBe('none')
  })
  it('a wrong-type items prop (an unresolved binding) is no items', () => {
    expect(own(list({ items: '{{rows}}' })).querySelectorAll('li')).toHaveLength(0)
  })
  it('updates in place when the items change', () => {
    const r = draw({ id: 'l', type: 'list', props: { items: ['a'] } })
    const ul = own(r.container)
    r.redraw([{ id: 'l', type: 'list', props: { items: ['a', 'b'] } }])
    expect(own(r.container)).toBe(ul)
    expect(ul.querySelectorAll('li')).toHaveLength(2)
  })
})
