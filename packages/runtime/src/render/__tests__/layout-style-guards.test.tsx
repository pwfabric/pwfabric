/**
 * Guards for four layout/style behaviours whose absence shows up as silent
 * page breakage:
 *
 *  1. Hoisted style keys (margin/flex/max-min-width) must NOT reach the
 *     component a second time — a marginTop used to apply on the wrapper AND
 *     the inner root (measured: -40% became -335px + -256px).
 *  2. Grid items get a default min-width:0 so nowrap/max-content children
 *     cannot leak intrinsic width into track sizing (measured: a marquee
 *     pushed the page 63px). Flex children keep min-width:auto — zeroing it
 *     there broke equal-distribution rows (a highlighted word stretched to
 *     half the row).
 *  3. The surface root ships overflow-x:clip — reference pages protect
 *     themselves with body{overflow-x:hidden}; a surface must not rely on
 *     its host for that.
 *  4. A child that EXPLICITLY declares layout.span keeps it inside a grid
 *     parent (parentOwnsLayout used to swallow it, forcing authors into
 *     unschema'd responsive-map gridColumn hacks).
 */
import { describe, it, expect } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SurfaceRenderer } from '../renderer.js'
import type { BlockComponent } from '../types.js'

const StyleEcho: BlockComponent = ({ block }) => (
  <span data-echo style={(block.style ?? {}) as React.CSSProperties}>x</span>
)
const Box: BlockComponent = ({ children }) => <div data-box>{children}</div>

const Chip: BlockComponent = () => <span data-chip>chip</span>
Chip.sizing = 'intrinsic'

const Bar: BlockComponent = () => <div data-bar style={{ width: '100%' }} />
Bar.sizing = 'fill'

const components = { echo: StyleEcho, grid: Box, container: Box, chip: Chip, bar: Bar }

function wrapperStyle(html: string, id: string): string {
  const m = html.match(new RegExp('<div style="([^"]*)"[^>]*data-block-id="' + id + '"'))
  return m?.[1] ?? ''
}

function render(blocks: unknown[]): string {
  return renderToStaticMarkup(
    <SurfaceRenderer
      surface={{ id: 's1', blocks } as never}
      components={components as never}
    />
  )
}

describe('hoisted-style stripping (double-margin fix)', () => {
  it('keeps hoisted keys on the wrapper and strips them from the component block', () => {
    const html = render([
      { id: 'a', type: 'echo', props: {}, style: { marginTop: '-40%', color: 'red' } },
    ])
    // wrapper carries the hoisted margin…
    expect(html).toContain('margin-top:-40%')
    // …and the inner element (the echo span) must NOT repeat it, while
    // non-hoisted keys still reach the component untouched.
    const inner = html.slice(html.indexOf('data-echo'))
    expect(inner).not.toContain('margin-top')
    expect(inner).toContain('color:red')
  })

  it('passes the block through untouched when no hoisted key is present', () => {
    const html = render([{ id: 'a', type: 'echo', props: {}, style: { color: 'blue' } }])
    const inner = html.slice(html.indexOf('data-echo'))
    expect(inner).toContain('color:blue')
  })
})

describe('positioning keys belong to the wrapper (sticky)', () => {
  it('hoists position, the offsets, zIndex and alignSelf to the wrapper and keeps them off the inner element', () => {
    const html = render([
      {
        id: 'nav', type: 'echo', props: {},
        style: { position: 'sticky', top: '0', insetInlineStart: '0', zIndex: '20', alignSelf: 'start', color: 'red' },
      },
    ])
    // A sticky element sticks inside its containing block: on the inner
    // element that is the wrapper, as tall as the block, so it never sticks.
    const wrapper = wrapperStyle(html, 'nav')
    expect(wrapper).toContain('position:sticky')
    expect(wrapper).toContain('top:0')
    expect(wrapper).toContain('inset-inline-start:0')
    expect(wrapper).toContain('z-index:20')
    expect(wrapper).toContain('align-self:start')
    const inner = html.slice(html.indexOf('data-echo'))
    expect(inner).not.toMatch(/position|top:|inset|z-index|align-self/)
    expect(inner).toContain('color:red')
  })
})

describe('grid-item min-width guard', () => {
  it('zeroes min-width on children of a grid parent', () => {
    const html = render([
      {
        id: 'g', type: 'grid', props: {},
        children: [{ id: 'c', type: 'echo', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'c')).toContain('min-width:0')
  })

  it('leaves flex children (container parent) at min-width:auto', () => {
    const html = render([
      {
        id: 'r', type: 'container', props: { direction: 'row' },
        children: [{ id: 'c', type: 'echo', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'c')).not.toContain('min-width:0')
  })
})

describe('surface-root horizontal overflow guard', () => {
  it('ships overflow-x:clip in the base CSS', () => {
    const html = render([{ id: 'a', type: 'echo', props: {} }])
    expect(html).toContain('[data-pw-surface]{overflow-x:clip}')
  })
})

describe('a block that asks to take room fills the room its wrapper takes', () => {
  it('marks the wrapper of a growing or stretching block, never a plain row cell', () => {
    const html = render([
      {
        id: 'frame', type: 'container', props: { direction: 'column' },
        children: [
          { id: 'grows', type: 'echo', props: {}, style: { flex: '1 0 auto' } },
          { id: 'grows-later', type: 'echo', props: {}, style: { flex: { xs: '0 0 auto', md: '1 1 0' } } },
          { id: 'stretches', type: 'echo', props: {}, style: { alignSelf: 'stretch' } },
          { id: 'keeps', type: 'echo', props: {}, style: { flex: '0 0 auto' } },
          { id: 'row', type: 'container', props: { direction: 'row' }, children: [{ id: 'cell', type: 'echo', props: {} }] },
        ],
      },
    ])
    const marked = (id: string) => new RegExp(`<div[^>]*data-block-wrapper="${id}"[^>]*data-pw-fill=""`).test(html)
    expect(['grows', 'grows-later', 'stretches'].map(marked)).toEqual([true, true, true])
    expect(['keeps', 'cell', 'row'].map(marked)).toEqual([false, false, false])
    expect(html).toContain(':where([data-pw-surface] [data-pw-fill]){display:flex;flex-direction:column}')
  })
})

describe('a block that renders nothing takes no room', () => {
  it('hides an empty wrapper, so a row gap is not spent on it', () => {
    const Nothing: BlockComponent = () => null
    const html = renderToStaticMarkup(
      <SurfaceRenderer
        surface={{ id: 's1', blocks: [{ id: 'r', type: 'container', props: { direction: 'row' }, children: [{ id: 'logo', type: 'nothing', props: {} }, { id: 'name', type: 'echo', props: {} }] }] } as never}
        components={{ ...components, nothing: Nothing } as never}
      />
    )
    expect(html).toContain('[data-pw-surface] [data-block-wrapper]:empty{display:none}')
    expect(html).toMatch(/<div[^>]*data-block-wrapper="logo"[^>]*><\/div>/)
  })
})

describe('explicit layout.span inside a grid parent', () => {
  it('emits gridColumn for a child that declares span', () => {
    const html = render([
      {
        id: 'g', type: 'grid', props: {},
        children: [{ id: 'c', type: 'echo', props: {}, layout: { span: { xs: 7 } } }],
      },
    ])
    expect(wrapperStyle(html, 'c')).toContain('grid-column:span 7 / span 7')
  })

  it('still lets the grid own layout for span-less children', () => {
    const html = render([
      {
        id: 'g', type: 'grid', props: {},
        children: [{ id: 'c', type: 'echo', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'c')).not.toContain('grid-column')
  })
})

describe('component-declared intrinsic sizing in a row', () => {
  it('gives a sizing:intrinsic block flex 0 0 auto instead of the equal share', () => {
    const html = render([
      {
        id: 'r', type: 'container', props: { direction: 'row' },
        children: [{ id: 'c', type: 'chip', props: {} }, { id: 't', type: 'echo', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'c')).toContain('flex-grow:0')
    expect(wrapperStyle(html, 'c')).toContain('flex-basis:auto')
    // the block beside it still takes the fluid share
    expect(wrapperStyle(html, 't')).toContain('flex-grow:1')
  })

  it('lets an authored flex hint on the instance win over the declaration', () => {
    const html = render([
      {
        id: 'r', type: 'container', props: { direction: 'row' },
        children: [{ id: 'c', type: 'chip', props: {}, style: { flex: '1 1 0' } }],
      },
    ])
    expect(wrapperStyle(html, 'c')).toContain('flex:1 1 0')
  })
})

describe('instance-declared fixed width in a row', () => {
  // An image is fluid by type (no `sizing` static), so only the instance can
  // say "I am 56px". That statement must keep the slot at 56px.
  const row = (child: Record<string, unknown>) =>
    render([
      {
        id: 'r', type: 'container', props: { direction: 'row' },
        children: [{ id: 'img', type: 'echo', ...child }, { id: 't', type: 'echo', props: {} }],
      },
    ])

  it('keeps a numeric props.width (image 56) at flex 0 0 auto', () => {
    const html = row({ props: { width: 56, height: 56 } })
    const s = wrapperStyle(html, 'img')
    expect(s).toContain('flex-grow:0')
    expect(s).toContain('flex-shrink:0')
    expect(s).toContain('flex-basis:auto')
    expect(s).not.toContain('flex-basis:0')
    // the text beside it takes the rest
    expect(wrapperStyle(html, 't')).toContain('flex-grow:1')
  })

  it('treats a px string width (props or style) as fixed too', () => {
    expect(wrapperStyle(row({ props: { width: '56px' } }), 'img')).toContain('flex-basis:auto')
    expect(wrapperStyle(row({ props: {}, style: { width: '56px' } }), 'img')).toContain('flex-basis:auto')
  })

  it('leaves a block without a width on the equal share', () => {
    const s = wrapperStyle(row({ props: {} }), 'img')
    expect(s).toContain('flex-grow:1')
    expect(s).toContain('flex-basis:0')
  })

  it('does not treat a relative width (100%, auto) as fixed', () => {
    expect(wrapperStyle(row({ props: { width: '100%' } }), 'img')).toContain('flex-grow:1')
    expect(wrapperStyle(row({ props: { width: 'auto' } }), 'img')).toContain('flex-grow:1')
  })

  it('lets an authored style.flex win over the fixed width', () => {
    const s = wrapperStyle(row({ props: { width: 56 }, style: { flex: '2 1 0' } }), 'img')
    expect(s).toContain('flex:2 1 0')
    expect(s).not.toContain('flex-basis:auto')
  })

  it('does not change a fixed-width block outside a row', () => {
    const html = render([
      {
        id: 'r', type: 'container', props: { direction: 'column' },
        children: [{ id: 'img', type: 'echo', props: { width: 56 } }],
      },
    ])
    expect(wrapperStyle(html, 'img')).not.toContain('flex-basis')
  })
})

// ============================================================
// ROW STACKING LAW — xs turns a fluid row into a column
// ============================================================
const PropsEcho: BlockComponent = ({ block, children }) => (
  <div data-dir={String((block.props as Record<string, unknown>).direction)} data-stacked={String((block.props as Record<string, unknown>).stackedFromRow ?? '')}>
    {children}
  </div>
)
const stackComponents = { container: PropsEcho, echo: StyleEcho, chip: Chip }
const L12 = { span: 12, order: 0 }
function rowSurface(props: Record<string, unknown>, kids: { type: string; span?: number }[]) {
  return {
    id: 's',
    blocks: [
      {
        id: 'row',
        type: 'container',
        layout: L12,
        props: { direction: 'row', ...props },
        children: kids.map((k, i) => ({ id: `k${i}`, type: k.type, layout: { span: k.span ?? 12, order: i }, props: {} })),
      },
    ],
  }
}
const renderAt = (surface: unknown, viewport: 'xs' | 'lg') =>
  renderToStaticMarkup(<SurfaceRenderer surface={surface as never} components={stackComponents as never} viewport={viewport} />)

describe('row stacking law (xs)', () => {
  it('a row with two fluid children renders as a column at xs and keeps the row at lg', () => {
    const s = rowSurface({}, [{ type: 'echo', span: 6 }, { type: 'echo', span: 6 }])
    expect(renderAt(s, 'xs')).toContain('data-dir="column"')
    expect(renderAt(s, 'xs')).toContain('data-stacked="true"')
    expect(renderAt(s, 'lg')).toContain('data-dir="row"')
  })
  it('stacked cells do not inherit column-mode partial-span widths', () => {
    const html = renderAt(rowSurface({}, [{ type: 'echo', span: 6 }, { type: 'echo', span: 6 }]), 'xs')
    expect(wrapperStyle(html, 'k0')).not.toMatch(/width:\s*50%/)
    expect(wrapperStyle(html, 'k0')).not.toMatch(/flex-basis/)
  })
  it('keepRow: true and wrap: true opt out', () => {
    expect(renderAt(rowSurface({ keepRow: true }, [{ type: 'echo' }, { type: 'echo' }]), 'xs')).toContain('data-dir="row"')
    expect(renderAt(rowSurface({ wrap: true }, [{ type: 'echo' }, { type: 'echo' }]), 'xs')).toContain('data-dir="row"')
  })
  it('a wrap: true row gives its equal-share cells a minimum basis, so they can wrap', () => {
    for (const viewport of ['xs', 'lg'] as const) {
      for (const props of [{ wrap: true }, { wrap: true, keepRow: true }]) {
        const html = renderAt(rowSurface(props, [{ type: 'echo' }, { type: 'echo' }, { type: 'echo' }]), viewport)
        const style = wrapperStyle(html, 'k0')
        expect(style).toContain('flex-grow:1')
        expect(style).toContain('flex-shrink:1')
        expect(style).toContain('flex-basis:12rem')
      }
    }
  })
  it('a row without wrap keeps equal shares from 0 (one line); a breakpoint map of wrap is read per width', () => {
    const plain = renderAt(rowSurface({ keepRow: true }, [{ type: 'echo' }, { type: 'echo' }]), 'xs')
    expect(wrapperStyle(plain, 'k0')).toContain('flex-basis:0')
    const mapped = rowSurface({ wrap: { xs: true, lg: false } }, [{ type: 'echo' }, { type: 'echo' }])
    expect(wrapperStyle(renderAt(mapped, 'xs'), 'k0')).toContain('flex-basis:12rem')
    expect(wrapperStyle(renderAt(mapped, 'lg'), 'k0')).toContain('flex-basis:0')
  })
  it('in a wrap: true row an intrinsic cell keeps its own width', () => {
    const html = renderAt(rowSurface({ wrap: true }, [{ type: 'chip' }, { type: 'echo' }]), 'lg')
    expect(wrapperStyle(html, 'k0')).toContain('flex-basis:auto')
    expect(wrapperStyle(html, 'k1')).toContain('flex-basis:12rem')
  })
  it('a content row (intrinsic children, or one fluid child) keeps its direction', () => {
    expect(renderAt(rowSurface({}, [{ type: 'chip' }, { type: 'chip' }, { type: 'echo' }]), 'xs')).toContain('data-dir="row"')
    expect(renderAt(rowSurface({}, [{ type: 'echo' }]), 'xs')).toContain('data-dir="row"')
  })
})

// ============================================================
// A MAX-WIDTH BLOCK FILLS UP TO ITS MAX WIDTH, AND IS CENTRED ONLY WHEN ASKED
// ============================================================
// At 1280 px a shell content column `{width:'100%', maxWidth,
// marginInline:'auto'}` inside a flex column got `margin: 0 auto` on its
// wrapper but no width — auto margins cancel `stretch`, the wrapper shrank
// to its content (307 px) and a two-pane layout stacked. And `margin: 0 auto`
// was added to every max-width wrapper, so a left-aligned column had to undo
// it with `margin: '0'`.
describe('max-width wrapper', () => {
  const column = (child: Record<string, unknown>) => [
    { id: 'col', type: 'container', props: { direction: 'column' }, children: [child] },
  ]

  it('is not centred unless the block style says so', () => {
    const html = render(column({ id: 'c', type: 'echo', props: {}, style: { width: '100%', maxWidth: '1200px' } }))
    const style = wrapperStyle(html, 'c')
    expect(style).not.toContain('margin')
    expect(style).toContain('max-width:1200px')
    expect(style).toMatch(/(^|;)width:100%/)
  })

  it('an authored centring reaches the wrapper, in either spelling', () => {
    const a = render(column({ id: 'c', type: 'echo', props: {}, style: { maxWidth: '640px', margin: '0 auto' } }))
    expect(wrapperStyle(a, 'c')).toContain('margin:0 auto')
    const b = render(column({ id: 'c', type: 'echo', props: {}, style: { maxWidth: '640px', marginInline: 'auto' } }))
    expect(wrapperStyle(b, 'c')).toContain('margin-inline:auto')
    expect(b.slice(b.indexOf('data-echo'))).not.toContain('margin-inline')
  })

  it('fills when the block declares no width at all', () => {
    const html = render(column({ id: 'c', type: 'echo', props: {}, style: { maxWidth: '640px' } }))
    expect(wrapperStyle(html, 'c')).toMatch(/(^|;)width:100%/)
  })

  it('leaves blocks that keep their own width shrink-wrapped', () => {
    // intrinsic block (button, badge)
    const chip = render(column({ id: 'c', type: 'chip', props: {}, style: { maxWidth: '200px' } }))
    expect(wrapperStyle(chip, 'c')).not.toMatch(/(^|;)width:/)
    // authored fixed width
    const fixed = render(column({ id: 'c', type: 'echo', props: {}, style: { width: '320px', maxWidth: '640px' } }))
    expect(wrapperStyle(fixed, 'c')).not.toMatch(/(^|;)width:/)
    // row cell — its flex basis is its width
    const row = render([
      { id: 'r', type: 'container', props: { direction: 'row' }, children: [{ id: 'c', type: 'echo', props: {}, style: { maxWidth: '640px' } }] },
    ])
    expect(wrapperStyle(row, 'c')).not.toMatch(/(^|;)width:/)
  })
})

describe('grid placement goes on the grid item (the wrapper)', () => {
  it('puts a flat style.gridColumn on the wrapper, not on the component', () => {
    const html = render([
      { id: 'g', type: 'grid', props: {}, children: [{ id: 'c', type: 'echo', props: {}, style: { gridColumn: 'span 4', gridRow: 'span 2', color: 'red' } }] },
    ])
    const wrapper = wrapperStyle(html, 'c')
    expect(wrapper).toContain('grid-column:span 4')
    expect(wrapper).toContain('grid-row:span 2')
    const inner = html.slice(html.indexOf('data-echo'))
    expect(inner).not.toContain('grid-column')
    expect(inner).not.toContain('grid-row')
    expect(inner).toContain('color:red')
  })

  it('a top-level block keeps its authored gridColumn over the layout span', () => {
    const html = render([{ id: 'c', type: 'echo', props: {}, style: { gridArea: 'main' } }])
    expect(wrapperStyle(html, 'c')).toContain('grid-area:main')
  })
})

describe('component-declared fill sizing', () => {
  // A bar has no content width. In a centred column its wrapper shrank to 0
  // and the bar's own width:100% resolved against nothing — the track vanished.
  it('the wrapper of a sizing:fill block fills a column', () => {
    const html = render([
      {
        id: 'col', type: 'container', props: { direction: 'column', align: 'center' },
        children: [{ id: 'b', type: 'bar', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'b')).toContain('width:100%')
  })

  it('leaves a fluid block without the declaration as it was', () => {
    const html = render([
      {
        id: 'col', type: 'container', props: { direction: 'column' },
        children: [{ id: 'e', type: 'echo', props: {} }],
      },
    ])
    expect(wrapperStyle(html, 'e')).not.toContain('width')
  })

  it('a row share and an authored width still win', () => {
    const html = render([
      { id: 'r', type: 'container', props: { direction: 'row' }, children: [{ id: 'b1', type: 'bar', props: {} }] },
      { id: 'c', type: 'container', props: { direction: 'column' }, children: [{ id: 'b2', type: 'bar', props: {}, style: { width: '120px' } }] },
    ])
    expect(wrapperStyle(html, 'b1')).not.toContain('width:100%')
    expect(wrapperStyle(html, 'b1')).toContain('flex-grow:1')
    expect(wrapperStyle(html, 'b2')).not.toContain('width:100%')
  })
})

describe('sizing declared as a function of the props', () => {
  // A progress draws a bar (fills the line) or a ring (keeps its content width).
  const Meter: BlockComponent = () => <span data-meter>m</span>
  Meter.sizing = (props) => (props['shape'] === 'ring' ? 'intrinsic' : 'fill')
  const Broken: BlockComponent = () => <span data-broken>b</span>
  Broken.sizing = () => { throw new Error('no') }
  const withMeter = { ...components, meter: Meter, broken: Broken }
  const draw = (blocks: unknown[]): string =>
    renderToStaticMarkup(<SurfaceRenderer surface={{ id: 's1', blocks } as never} components={withMeter as never} />)

  it('reads the declaration per instance', () => {
    const html = draw([
      {
        id: 'r', type: 'container', props: { direction: 'row' },
        children: [{ id: 'ring', type: 'meter', props: { shape: 'ring' } }, { id: 't', type: 'echo', props: {} }],
      },
      { id: 'col', type: 'container', props: { direction: 'column', align: 'center' }, children: [{ id: 'bar', type: 'meter', props: { shape: 'bar' } }] },
    ])
    expect(wrapperStyle(html, 'ring')).toContain('flex-grow:0')
    expect(wrapperStyle(html, 'bar')).toContain('width:100%')
  })

  it('a declaration that throws counts as none', () => {
    const html = draw([{ id: 'col', type: 'container', props: { direction: 'column' }, children: [{ id: 'x', type: 'broken', props: {} }] }])
    expect(wrapperStyle(html, 'x')).not.toContain('width')
  })
})

describe('minHeight is carried to the wrapper (a scroller shrinks to its track)', () => {
  it('puts the block\'s minHeight on the wrapper as well as on the block, minWidth on the wrapper only', () => {
    const html = render([
      { id: 'a', type: 'echo', props: {}, style: { minHeight: '0', minWidth: '0', color: 'red' } },
    ])
    expect(wrapperStyle(html, 'a')).toContain('min-height:0')
    expect(wrapperStyle(html, 'a')).toContain('min-width:0')
    const inner = html.slice(html.indexOf('data-echo'))
    expect(inner).toContain('min-height:0')
    expect(inner).not.toContain('min-width')
  })

  it('leaves a block without minHeight alone', () => {
    const html = render([{ id: 'a', type: 'echo', props: {}, style: { color: 'red' } }])
    expect(wrapperStyle(html, 'a')).not.toContain('min-height')
  })
})

describe('a scroller is the containing block of its positioned children', () => {
  it('gives the root of a block with overflow auto or scroll position:relative, the wrapper keeps the authored position', () => {
    const html = render([
      { id: 'a', type: 'echo', props: {}, style: { overflow: 'auto' } },
      { id: 'b', type: 'echo', props: {}, style: { overflowY: 'scroll', position: 'sticky', top: '0' } },
      { id: 'c', type: 'echo', props: {}, style: { overflow: 'hidden' } },
      { id: 'd', type: 'echo', props: {}, style: { color: 'red' } },
    ])
    const echoOf = (id: string): string => {
      const from = html.indexOf(`data-block-id="${id}"`)
      const at = html.indexOf('data-echo', from)
      return html.slice(html.lastIndexOf('<span', at), html.indexOf('</span>', at))
    }
    expect(echoOf('a')).toContain('position:relative')
    expect(echoOf('b')).toContain('position:relative')
    expect(wrapperStyle(html, 'b')).toContain('position:sticky')
    expect(echoOf('c')).not.toContain('position')
    expect(echoOf('d')).not.toContain('position')
  })
})

describe('style order, display none and a font-relative maxWidth act on the wrapper (5.3)', () => {
  const Text = ({ block }: { block: { id: string } }) => <p>{block.id}</p>
  const surface = {
    blocks: [
      { id: 'first', type: 'text', layout: { span: 12 }, props: {}, style: { order: 2 } },
      { id: 'gone', type: 'text', layout: { span: 12 }, props: {}, style: { display: { xs: 'none', md: 'block' } } },
      { id: 'big', type: 'text', layout: { span: 12 }, props: {}, style: { fontSize: '48px', maxWidth: '20ch' } },
    ],
  }
  const html = (vp: 'xs' | 'lg') => renderToStaticMarkup(<SurfaceRenderer surface={surface as never} components={{ text: Text } as never} viewport={vp} />)
  it('order is on the wrapper, the flex item', () => {
    expect(wrapperStyle(html('xs'), 'first'), html('xs')).toMatch(/order:\s*2/)
  })
  it('display none hides the wrapper where it applies (no gap left), and not where it does not', () => {
    expect(wrapperStyle(html('xs'), 'gone')).toMatch(/display:\s*none/)
    expect(wrapperStyle(html('lg'), 'gone')).not.toMatch(/display:\s*none/)
  })
  it('a ch max width is measured by the block root: the wrapper is as wide as the root (own-font-max-width.browser.test.tsx)', () => {
    const w = wrapperStyle(html('lg'), 'big')
    expect(w).toMatch(/--pw-own-measure:\s*20ch/)
    expect(w).toMatch(/max-width:\s*max-content/)
    expect(w).not.toMatch(/font-size/)
    expect(html('lg')).toMatch(/<div[^>]*data-pw-own-measure=""[^>]*data-block-wrapper="big"/)
    expect(html('xs')).toMatch(/<div[^>]*data-pw-own-measure=""[^>]*data-block-wrapper="big"/)
  })
  it.each([
    ['with children', { children: [{ id: 'in', type: 'text', props: {} }] }, /max-width:\s*20ch.*font-size:\s*48px/],
    ['of a stated width', { style: { maxWidth: '20ch', width: '300px' } }, /max-width:\s*20ch/],
    ['in pixels', { style: { maxWidth: '640px' } }, /max-width:\s*640px/],
    ['that also reads the space around it', { style: { maxWidth: 'min(20ch, 50%)' } }, /max-width:\s*min\(20ch, 50%\)/],
  ])('a max width of a block %s stays the wrapper’s', (_name, more, expected) => {
    const page = { blocks: [{ id: 'a', type: 'text', props: {}, style: { fontSize: '48px', maxWidth: '20ch' }, ...more }] }
    const out = renderToStaticMarkup(<SurfaceRenderer surface={page as never} components={{ text: Text } as never} viewport="lg" />)
    expect(wrapperStyle(out, 'a')).toMatch(expected)
    expect(out).not.toContain('data-pw-own-measure=""')
  })
})

describe("a child of a block's own layout gets no default span (5.3)", () => {
  const Own = ({ children }: { children?: React.ReactNode }) => <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>{children}</div>
  const Text = ({ block }: { block: { id: string } }) => <p>{block.id}</p>
  const surface = (span?: number) => ({
    blocks: [{ id: 'own', type: 'my-grid', layout: { span: 12 }, props: {}, children: [{ id: 'a', type: 'text', props: {}, ...(span ? { layout: { span } } : {}) }, { id: 'b', type: 'text', props: {} }] }],
  })
  const html = (span?: number) => renderToStaticMarkup(<SurfaceRenderer surface={surface(span) as never} components={{ 'my-grid': Own, text: Text } as never} viewport="lg" />)
  it('no grid-column on the children of a block the engine does not lay out', () => {
    expect(wrapperStyle(html(), 'a')).not.toMatch(/grid-column/)
    expect(wrapperStyle(html(), 'b')).not.toMatch(/grid-column/)
  })
  it('a span the receipt writes is kept; a top-level block keeps the surface span (guards)', () => {
    expect(wrapperStyle(html(6), 'a')).toMatch(/grid-column:/)
    expect(wrapperStyle(html(), 'own')).toMatch(/grid-column:\s*span 12/)
  })
})
