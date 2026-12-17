import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { toCommonJs } from '@pwfabric/compiler'
import { moduleShims } from '../../dev/module-shims.js'

describe('shared module files (kind: module)', () => {
  it('builds lit-html with its directives into one file, with its licence', async () => {
    const shims = await moduleShims()
    expect([...shims.keys()]).toEqual(['lit-html.mjs'])
    const lit = shims.get('lit-html.mjs')!
    for (const name of ['html', 'svg', 'render', 'nothing', 'noChange', 'classMap', 'styleMap', 'repeat', 'ifDefined', 'live', 'ref', 'createRef']) {
      expect(lit.browser, name).toMatch(new RegExp(`\\b${name}\\b`))
    }
    expect(lit.browser).not.toMatch(/unsafeHTML/)
    expect(lit.licence).toMatchObject({ name: 'lit-html', version: '3.3.3', spdx: 'BSD-3-Clause' })
    expect(lit.licence.text).toMatch(/Google/)
    // Small: well under the size of one React block bundle's host imports.
    expect(lit.browser.length).toBeLessThan(20_000)
  })

  it('is the same bytes on every build', async () => {
    const a = (await moduleShims()).get('lit-html.mjs')!
    const { moduleShims: again } = await import('../../dev/module-shims.js?again' as string)
    const b = ((await again()) as Map<string, { browser: string }>).get('lit-html.mjs')!
    expect(b.browser).toBe(a.browser)
  })

  it('the server build loads without a DOM and renders nothing to the page there', async () => {
    const lit = (await moduleShims()).get('lit-html.mjs')!
    const body = await toCommonJs(lit.node)
    const context = vm.createContext({ globalThis: undefined as unknown, console })
    ;(context as { globalThis: unknown }).globalThis = context
    const module = { exports: {} as Record<string, unknown> }
    const fn = vm.runInContext(`(function (require, module, exports) {\n${body}\n})`, context) as (r: unknown, m: typeof module, e: unknown) => void
    fn(() => { throw new Error('no require') }, module, module.exports)
    expect(typeof module.exports['html']).toBe('function')
    expect(typeof module.exports['render']).toBe('function')
  })
})
