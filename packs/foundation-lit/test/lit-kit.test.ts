/** The string renderer of the Lit kit: where a container's children go in the first frame. */
import type { BlockMountContext } from '@pwfabric/contracts'
import { describe, expect, it } from 'vitest'
import { CHILDREN_PLACE, STR, childSlot, frameState } from '../atoms/lib/lit-kit.js'

const slot = childSlot(STR, {} as BlockMountContext, frameState())
const ref = STR.ref(() => {})

describe('the children’s place in markup', () => {
  it('is right after the tag it is bound on, whatever is bound beside it', () => {
    const drawn = [
      STR.html`<div ${slot}></div>`,
      STR.html`<div ${slot} ${ref}></div>`,
      STR.html`<div ${ref} ${slot}></div>`,
      STR.html`<div ${slot} ${STR.nothing}></div>`,
    ].map((m) => String(m).replace(/\s+>/, '>'))
    expect(drawn).toEqual(drawn.map(() => `<div>${CHILDREN_PLACE}</div>`))
  })

  it('waits past an attribute bound after it, and past a > in a quoted value', () => {
    expect(String(STR.html`<div ${slot} id=${'a'}><b></b></div>`)).toBe(`<div  id="a">${CHILDREN_PLACE}<b></b></div>`)
    expect(String(STR.html`<div ${slot} title="a > b"><b></b></div>`)).toBe(`<div  title="a > b">${CHILDREN_PLACE}<b></b></div>`)
  })

  it('is written once', () => {
    const html = String(STR.html`<div ${slot} ${ref}><p>${'x'}</p><p>${'y'}</p></div>`)
    expect(html.split(CHILDREN_PLACE)).toHaveLength(2)
  })
})
