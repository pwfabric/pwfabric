import { describe, expect, it } from 'vitest'
import { assembleIntoLayout, layoutSlotProblems, PAGE_SLOT_TYPE } from '../app-layout.js'

const layout = {
  blocks: [
    { id: 'nav', type: 'navbar', props: { links: [] } },
    { id: 'main', type: 'section', children: [{ type: PAGE_SLOT_TYPE }] },
    { id: 'foot', type: 'footer', props: { text: '(c) Example' } },
  ],
}

const page = {
  title: 'About',
  blocks: [
    { id: 'intro', type: 'text', props: { content: 'About us' } },
    { id: 'more', type: 'text', props: { content: 'More' } },
  ],
}

const navMarks = (type: string): boolean => type === 'navbar'

describe('layoutSlotProblems (receipt §4, the page slot)', () => {
  it('accepts exactly one bare slot, at any depth', () => {
    expect(layoutSlotProblems(layout)).toEqual([])
    expect(layoutSlotProblems({ blocks: [{ type: PAGE_SLOT_TYPE, id: 'slot' }] })).toEqual([])
  })

  it('refuses no slot, two slots, a slot that carries more, and a slot inside a repeat', () => {
    expect(layoutSlotProblems({ blocks: [{ id: 'nav', type: 'navbar' }] })).toHaveLength(1)
    expect(layoutSlotProblems({ blocks: [{ type: PAGE_SLOT_TYPE }, { type: PAGE_SLOT_TYPE }] }).join()).toMatch(/2/)
    expect(layoutSlotProblems({ blocks: [{ type: PAGE_SLOT_TYPE, props: {} }] }).join()).toMatch(/props/)
    expect(
      layoutSlotProblems({ blocks: [{ id: 'r', type: 'repeater', repeat: '{{state.tabs}}', children: [{ type: PAGE_SLOT_TYPE }] }] }).join()
    ).toMatch(/repeat/)
    expect(layoutSlotProblems({ blocks: [{ id: 'nav', type: 'navbar' }, { type: PAGE_SLOT_TYPE, visibleWhen: '{{x}}' }] }).join()).toMatch(/visibleWhen/)
  })

  it('refuses a layout that is not a receipt', () => {
    expect(layoutSlotProblems('x')).toHaveLength(1)
    expect(layoutSlotProblems({})).toHaveLength(1)
  })
})

describe('assembleIntoLayout (receipt §4, assembling a page)', () => {
  it('puts the page blocks in place of the slot, in order, the slot itself not drawn', () => {
    const { receipt, problems } = assembleIntoLayout(layout, page, { currentHref: '/about' })
    expect(problems).toEqual([])
    expect(receipt.blocks.map((b) => b.id)).toEqual(['nav', 'main', 'foot'])
    expect(receipt.blocks[1]?.children?.map((b) => b.id)).toEqual(['intro', 'more'])
    expect(receipt.title).toBe('About')
  })

  it('puts them at the top level for a slot at the top level', () => {
    const { receipt } = assembleIntoLayout({ blocks: [{ id: 'nav', type: 'navbar' }, { type: PAGE_SLOT_TYPE }] }, page, { currentHref: '/about' })
    expect(receipt.blocks.map((b) => b.id)).toEqual(['nav', 'intro', 'more'])
  })

  it('draws a page that opts out, and every page without a layout, as it is', () => {
    const own = { ...page, layout: false }
    expect(assembleIntoLayout(layout, own, { currentHref: '/about' }).receipt).toBe(own)
    expect(assembleIntoLayout(undefined, page, { currentHref: '/about' }).receipt).toBe(page)
  })

  it('does not change the layout or the page it was handed', () => {
    const before = JSON.stringify(layout)
    assembleIntoLayout(layout, page, { currentHref: '/about', marksCurrent: navMarks })
    expect(JSON.stringify(layout)).toBe(before)
  })

  it('gives a layout block that marks the current page the page address, and keeps one the layout writes', () => {
    const marked = assembleIntoLayout(layout, page, { currentHref: '/about', marksCurrent: navMarks }).receipt
    expect(marked.blocks[0]?.props?.['activeHref']).toBe('/about')
    expect(marked.blocks[2]?.props?.['activeHref']).toBeUndefined()
    const written = { blocks: [{ id: 'nav', type: 'navbar', props: { activeHref: '/docs' } }, { type: PAGE_SLOT_TYPE }] }
    expect(assembleIntoLayout(written, page, { currentHref: '/about', marksCurrent: navMarks }).receipt.blocks[0]?.props?.['activeHref']).toBe('/docs')
    // The not-found page marks no item.
    expect(assembleIntoLayout(layout, page, { currentHref: '', marksCurrent: navMarks }).receipt.blocks[0]?.props?.['activeHref']).toBe('')
  })

  it('does not fill activeHref on the page blocks', () => {
    const withNav = { blocks: [{ id: 'pnav', type: 'navbar', props: {} }] }
    const r = assembleIntoLayout(layout, withNav, { currentHref: '/about', marksCurrent: navMarks }).receipt
    expect(r.blocks[1]?.children?.[0]?.props?.['activeHref']).toBeUndefined()
  })

  it('joins the capabilities: persistence sources and behaviors concatenated, initialState merged, others added unless the page binds them', () => {
    const l = {
      ...layout,
      capabilities: [
        { capability: 'platform/persistence', config: { dataSources: [{ id: 'Menu', kind: 'rest' }], behaviors: [{ id: 'b1' }], initialState: { open: false, tab: 'a' } } },
        { capability: 'platform/analytics', config: { from: 'layout' } },
        { capability: 'platform/search', config: { from: 'layout' } },
      ],
    }
    const p = {
      ...page,
      capabilities: [
        { capability: 'platform/persistence', config: { dataSources: [{ id: 'Product', kind: 'rest' }], behaviors: [{ id: 'b2' }], initialState: { tab: 'b' } } },
        { capability: 'platform/search', config: { from: 'page' } },
      ],
    }
    const { receipt, problems } = assembleIntoLayout(l, p, { currentHref: '/about' })
    expect(problems).toEqual([])
    const caps = receipt.capabilities ?? []
    const persistence = caps.find((c) => c.capability === 'platform/persistence')?.config as Record<string, unknown>
    expect((persistence['dataSources'] as { id: string }[]).map((s) => s.id)).toEqual(['Menu', 'Product'])
    expect((persistence['behaviors'] as { id: string }[]).map((s) => s.id)).toEqual(['b1', 'b2'])
    expect(persistence['initialState']).toEqual({ open: false, tab: 'b' })
    expect(caps.find((c) => c.capability === 'platform/analytics')?.config).toEqual({ from: 'layout' })
    expect(caps.filter((c) => c.capability === 'platform/search').map((c) => c.config)).toEqual([{ from: 'page' }])
  })

  it('reports a block id and a source id the page repeats, and never shares the source', () => {
    const l = {
      blocks: [{ id: 'intro', type: 'navbar' }, { type: PAGE_SLOT_TYPE }],
      capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'Product', kind: 'rest', endpoint: '/layout' }] } }],
    }
    const p = { ...page, capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'Product', kind: 'rest', endpoint: '/page' }] } }] }
    const { receipt, problems } = assembleIntoLayout(l, p, { currentHref: '/about' })
    expect(problems.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(['block:intro', 'source:Product'])
    const sources = (receipt.capabilities?.[0]?.config as { dataSources: { endpoint: string }[] }).dataSources
    expect(sources.map((s) => s.endpoint)).toEqual(['/page'])
  })
})

describe('assembleIntoLayout — the frame root decides its own widths', () => {
  const frame = (layout?: Record<string, unknown>) => ({
    blocks: [
      {
        id: 'frame',
        type: 'container',
        ...(layout ? { layout } : {}),
        children: [
          { id: 'bar', type: 'navbar' },
          { id: 'main', type: 'container', style: { maxWidth: 'var(--pw-layout-container-max-width)' }, children: [{ type: PAGE_SLOT_TYPE }] },
        ],
      },
    ],
  })

  it('draws a frame root that states no widthScope at the viewport width', () => {
    const { receipt } = assembleIntoLayout(frame(), page, { currentHref: '/about' })
    expect(receipt.blocks[0]?.['layout']).toEqual({ widthScope: { xs: 'viewport' } })
    // Its children, the page's blocks among them, are left as written.
    expect(receipt.blocks[0]?.children?.[0]).toEqual({ id: 'bar', type: 'navbar' })
    expect(receipt.blocks[0]?.children?.[1]?.children?.map((b) => b.id)).toEqual(['intro', 'more'])
  })

  it('keeps the rest of its layout member and a widthScope it states', () => {
    expect(assembleIntoLayout(frame({ span: 12 }), page, { currentHref: '/' }).receipt.blocks[0]?.['layout']).toEqual({
      span: 12,
      widthScope: { xs: 'viewport' },
    })
    expect(assembleIntoLayout(frame({ widthScope: 'container' }), page, { currentHref: '/' }).receipt.blocks[0]?.['layout']).toEqual({
      widthScope: 'container',
    })
  })

  it('leaves a layout with more than one top-level block as written', () => {
    const { receipt } = assembleIntoLayout(layout, page, { currentHref: '/about' })
    expect(receipt.blocks.every((b) => b['layout'] === undefined)).toBe(true)
  })

  it('does not change the layout it was given', () => {
    const given = frame()
    assembleIntoLayout(given, page, { currentHref: '/' })
    expect(given.blocks[0]).not.toHaveProperty('layout')
  })
})

describe('assembleIntoLayout — form bindings of the layout (4.5)', () => {
  const entities = (formBindings: unknown[], extra: Record<string, unknown> = {}) => ({ capability: 'platform/entities', config: { ...extra, formBindings } })
  const slotLayout = (capabilities: unknown[]) => ({ blocks: [{ id: 'nav', type: 'navbar' }, { type: PAGE_SLOT_TYPE }], capabilities }) as never

  it('joins the layout\'s bindings to the page\'s, the layout\'s first', () => {
    const { receipt } = assembleIntoLayout(
      slotLayout([entities([{ formId: 'signup', sourceId: 'signups' }])]),
      { ...page, capabilities: [entities([{ formId: 'contact', sourceId: 'messages' }])] } as never,
      { currentHref: '/about' }
    )
    const caps = receipt.capabilities as { config: { formBindings: { formId: string }[] } }[]
    expect(caps).toHaveLength(1)
    expect(caps[0]?.config.formBindings.map((b) => b.formId)).toEqual(['signup', 'contact'])
  })

  it('keeps the page\'s own binding of a form id both declare, and the page\'s other settings', () => {
    const { receipt } = assembleIntoLayout(
      slotLayout([entities([{ formId: 'f', sourceId: 'fromLayout' }, { formId: 'g', sourceId: 'g1' }], { other: 'layout' })]),
      { ...page, capabilities: [entities([{ formId: 'f', sourceId: 'fromPage' }], { other: 'page' })] } as never,
      { currentHref: '/about' }
    )
    const cfg = (receipt.capabilities as { config: { other: string; formBindings: { formId: string; sourceId: string }[] } }[])[0]!.config
    expect(cfg.other).toBe('page')
    expect(cfg.formBindings).toEqual([{ formId: 'g', sourceId: 'g1' }, { formId: 'f', sourceId: 'fromPage' }])
  })

  it('adds the layout\'s entities capability whole when the page binds none', () => {
    const { receipt } = assembleIntoLayout(slotLayout([entities([{ formId: 'signup', sourceId: 'signups' }])]), page as never, { currentHref: '/about' })
    expect((receipt.capabilities as { config: { formBindings: unknown[] } }[])[0]?.config.formBindings).toHaveLength(1)
  })
})

describe('the page nodes of an assembled tree say which page they are of (5.3)', () => {
  it('each top-level page node is marked with pageKey; the layout nodes are not', async () => {
    const { assembleIntoLayout, PAGE_OF } = await import('../app-layout.js')
    const layout = { blocks: [{ id: 'bar', type: 'navbar' }, { type: 'pw:page' }] }
    const page = { blocks: [{ id: 'clock', type: 'clock', children: [{ id: 'x', type: 'text' }] }] }
    const { receipt } = assembleIntoLayout(layout as never, page as never, { currentHref: '/one', pageKey: 'one' })
    const blocks = receipt.blocks as Record<string, unknown>[]
    expect(blocks.find((b) => b['id'] === 'bar')?.[PAGE_OF]).toBeUndefined()
    const clock = blocks.find((b) => b['id'] === 'clock') as Record<string, unknown>
    expect(clock[PAGE_OF]).toBe('one')
    expect((clock['children'] as Record<string, unknown>[])[0]?.[PAGE_OF]).toBeUndefined()
    expect((page.blocks[0] as Record<string, unknown>)[PAGE_OF]).toBeUndefined() // the page itself is not changed
  })
})
