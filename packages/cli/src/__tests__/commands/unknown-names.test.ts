/** EXPRESSION_NAME_UNKNOWN: an expression reads a name nothing on the page provides. */
import { createExpressionContext } from '@pwfabric/runtime'
import { resolveString } from '@pwfabric/runtime/render/resolve-expressions'
import type { BlockPropsCatalog } from '@pwfabric/pack'
import { describe, expect, it } from 'vitest'
import { checkExpressionNames } from '../../commands/lib/unknown-names.js'

const CATALOG: BlockPropsCatalog = new Map([
  ['text', { atomId: 'text.text', props: [{ name: 'content' }, { name: 'items' }, { name: 'sample', bindable: false }, { name: 'posts', bindableFrom: ['state'] }] }],
])
type Doc = Record<string, unknown>
const page = (receipt: Doc, drawn: Doc = receipt, key = 'home') => ({ key, path: `app/surfaces/${key}.receipt.json`, receipt, drawn })
const sources = (...ids: string[]) => [{ capability: 'platform/persistence', config: { dataSources: ids.map((id) => ({ id, kind: 'static' })) } }]
const check = (pages: ReturnType<typeof page>[], layout?: Doc) => checkExpressionNames({ pages: pages as never, layout, layoutPath: 'app/layout.receipt.json' }, CATALOG)
const text = (content: unknown, prop = 'content'): Doc => ({ id: 't', type: 'text', props: { [prop]: content } })
const said = (content: unknown, prop?: string) => check([page({ blocks: [text(content, prop)], capabilities: sources('products', 'hero-stats') })])

describe('EXPRESSION_NAME_UNKNOWN', () => {
  it('names the place, the name and the way to write the braces', () => {
    const issues = said('Write {{Product}} here.')
    expect(issues).toEqual([{ severity: 'warning', code: 'EXPRESSION_NAME_UNKNOWN', path: 'app/surfaces/home.receipt.json', message: expect.any(String) }])
    expect(issues[0]!.message).toContain('blocks[0] (text "t"): content reads "Product" in {{Product}}')
    expect(issues[0]!.message).toContain("write {{'{{'}}Product}};")
  })

  it('the way out it names draws the braces, and is no finding', () => {
    for (const [written, drawn] of [
      ["Write {{'{{'}}Product}} here.", 'Write {{Product}} here.'],
      ["{{'{{'}}Product}}", '{{Product}}'],
      ["{{'{{'}} a.b }} and {{state.x}}", '{{ a.b }} and 1'],
    ] as const) {
      expect(resolveString(written, createExpressionContext({ state: { x: 1 } }))).toBe(drawn)
      expect(said(written)).toEqual([])
    }
  })

  it.each([
    'Hi {{Product.name}}', '{{Product}}', '{{upper(Product)}}', '{{prodcts}}', '{{a-b}}', 'n {{products.length}} of {{Total}}', '{{Product + 1}}', '{{currency(amount)}}',
  ])('warns once: %s', (content) => {
    expect(said(content)).toHaveLength(1)
  })

  it.each([
    'plain', '{{state.x}}', '{{products}}', '{{products.0.name}}', '{{hero-stats.0.text}}', '{{me.name}}', '{{item.title}}', '{{index + 1}}', '{{result.id}}',
    '{{__loading.products}}', '{{__errors.gone}}', '{{__anyError}}', "{{t('a.b', { n: products.length })}}", '{{today()}}', "{{'Product'}}", '{{true}}', '{{null}}',
    "{{map(products, 'item.price * rate', { rate: 2 })}}", '{{products.0.Product}}', "{{products[0]['Product']}}",
    // It allows for a name that is not there.
    "{{Product ?? 'x'}}", "{{Product || 'x'}}", '{{!Product}}', "{{Product ? 'a' : 'b'}}", "{{Product == 'a'}}", '{{isEmpty(Product)}}', '{{typeof(Product)}}',
    // The braces show, or a capability answers.
    '{{Product name}}', '{{gone(1)}}', 'Hi {{Product}} {{not an expression}}', '{{shop.price(state.x)}}', '{{}}',
  ])('is silent: %s', (content) => {
    expect(said(content)).toEqual([])
  })

  it('judges bindable props of known blocks only, at any depth, and the title', () => {
    expect(said('{{Product}}', 'sample')).toEqual([])
    expect(said('{{Product}}', 'posts')).toEqual([])
    expect(said('{{Product}}', 'other')).toEqual([])
    expect(check([page({ blocks: [{ id: 'x', type: 'gone', props: { content: '{{Product}}' } }] })])).toEqual([])
    expect(said([{ label: 'a {{Product}}' }], 'items')[0]!.message).toContain('items[0].label reads "Product"')
    expect(check([page({ title: 'Shop {{Product}}', blocks: [] })])[0]!.message).toMatch(/^title reads "Product"/)
    const nested = { id: 'r', type: 'gone', repeat: '{{products}}', children: [text('{{A}}')], repeatEmpty: [text('{{B}}')], repeatLoading: { when: 'x', blocks: [text('{{C}}')] } }
    expect(check([page({ blocks: [nested] })]).map((i) => /reads "(\w)"/.exec(i.message)?.[1])).toEqual(['A', 'B', 'C'])
  })

  it('a page sees the layout’s sources; the layout is told only of a name no page gives it, once', () => {
    const layout = { blocks: [text('{{products.length}} {{Brand}}')], capabilities: sources('cart') }
    const own = { blocks: [text('{{cart.length}}')], capabilities: sources('products') }
    const drawn = { ...own, capabilities: [...sources('cart'), ...sources('products')] }
    const other = { blocks: [] }
    const issues = check([page(own, drawn), page(other, { blocks: [], capabilities: sources('cart') }, 'about')], layout)
    expect(issues.map((i) => [i.path, /reads "(\w+)"/.exec(i.message)?.[1]])).toEqual([['app/layout.receipt.json', 'Brand']])
  })
})
