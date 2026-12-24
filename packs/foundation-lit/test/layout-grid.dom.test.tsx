/**
 * layout.grid (Lit) through the engine's renderer. Ported from foundation's
 * builder-findings (F2 equal cards), logo-font-select-grid (columnsXs),
 * uiux-round3 (7 grid spans) and wrong-type-props (grid).
 *
 * Changed assertions:
 * - The grid's rules are read from the drawn grid box (or the first frame),
 *   not from the first <style> of the render: the engine's renderer draws its
 *   own <style> elements first.
 * - F2: the fill rule also names the mount host (`>[data-pw-mount]>`), so a
 *   Lit child block fills its cell too; foundation's rule is kept as well.
 * - Not ported: "a child that declares layout.span turns the phone collapse
 *   off" (engine gap: ctx carries no block.children; here the grid always
 *   collapses span-less). An unauthored default `columns` (2) is no ceiling
 *   (ctx carries applied props only).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { draw, rootOf } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'
import { spanRules } from '../atoms/blocks/layout/grid/component.js'

afterEach(cleanup)

const Cell = ({ props }: { props: Record<string, unknown> }) => <p data-cell="">{String(props['text'] ?? '')}</p>
const extra = { cell: Cell }
const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, type: 'cell', props: { text: `Cell ${i}` } }))
const gridCss = (props: Record<string, unknown>) => {
  const r = draw({ id: 'b', type: 'grid', props, children: cells(3) }, { extra })
  const css = [...rootOf(r.container, 'b').querySelectorAll('style')].map((s) => s.textContent).join('')
  return { r, css }
}

describe('grid draws its children as cells', () => {
  it("children are the grid box's children, after its own rules", () => {
    const { r } = gridCss({ columns: 3 })
    const box = rootOf(r.container, 'b')
    expect(box.style.display).toBe('grid')
    expect(box.style.gridTemplateColumns).toBe('repeat(3, minmax(0px, 1fr))')
    expect(box.querySelectorAll(':scope > [data-block-wrapper] [data-cell]')).toHaveLength(3)
  })
  it('rowGap and columnGap override gap', () => {
    const box = rootOf(gridCss({ columns: 2, gap: 4, rowGap: 10, columnGap: 20 }).r.container, 'b')
    expect(box.style.rowGap).toBe('10px')
    expect(box.style.columnGap).toBe('20px')
  })
  it('minChildWidth: auto-fill tracks; an authored columns is the ceiling', () => {
    expect(rootOf(gridCss({ minChildWidth: 240 }).r.container, 'b').style.gridTemplateColumns).toBe('repeat(auto-fill, minmax(min(240px, 100%), 1fr))')
    cleanup()
    expect(rootOf(gridCss({ minChildWidth: 240, columns: 4 }).r.container, 'b').style.gridTemplateColumns).toMatch(/calc\(\(100% - 3 \* [^)]+\)\) \/ 4\)/)
  })
})

describe('F2 equal cards', () => {
  it("alignItems stretch: each cell's block fills its cell", () => {
    const html = firstFrameHtml([{ id: 'b', type: 'grid', props: { columns: 3, alignItems: 'stretch' } }])
    expect(html).toContain(':where([data-block-id="b"][data-block-type="grid"]>[data-block-wrapper]){display:flex;flex-direction:column}')
    expect(html).toContain('>[data-block-wrapper]>:not(style)){flex:1 1 auto}')
    expect(html).toContain('>[data-block-wrapper]>[data-pw-mount]>:not(style)){flex:1 1 auto}')
  })
  it('unset: blocks keep their own height', () => {
    expect(gridCss({ columns: 3 }).css).not.toContain('flex:1 1 auto')
  })
})

describe('columnsXs sets the phone column count', () => {
  it('columnsXs: 2 keeps two columns at 640px and below', () => {
    expect(gridCss({ columns: 4, columnsXs: 2 }).css).toMatch(/@media \(max-width: 640px\)\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
  })
  it('without columnsXs the phone still collapses to one column', () => {
    expect(gridCss({ columns: 3 }).css).toMatch(/@media \(max-width: 640px\)\{[^}]*grid-template-columns:1fr/)
  })
  it('three or more columns step down to two on a tablet', () => {
    expect(gridCss({ columns: 4 }).css).toContain('@media (min-width: 641px) and (max-width: 1024px){[data-block-id="b"][data-block-type="grid"]{grid-template-columns:repeat(2,minmax(0,1fr)) !important}}')
  })
  it('the manifest declares columnsXs', () => {
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'layout', 'grid', 'manifest.json'), 'utf8')) as { definition: { props: { name: string }[] } }
    expect(m.definition.props.map((p) => p.name)).toContain('columnsXs')
  })
})

describe('7 grid spans, bento and a wide footer', () => {
  const sel = '[data-block-id="g"][data-block-type="grid"]'
  it('a number spans from a tablet up, capped by the tracks drawn there; a phone stacks', () => {
    const css = spanRules(sel, [{ colSpan: 3, rowSpan: 2 }, null, { colSpan: { xs: 2, md: 1 } }], { xs: 2, md: 2, lg: 4 })
    expect(css).toContain(`@media (min-width: 1025px){${sel}>:nth-child(1 of [data-block-wrapper]){grid-column:span 3;grid-row:span 2}`)
    expect(css).toContain(`@media (min-width: 641px) and (max-width: 1024px){${sel}>:nth-child(1 of [data-block-wrapper]){grid-column:span 2;grid-row:span 2}`)
    expect(css).toContain(`@media (max-width: 640px){${sel}>:nth-child(3 of [data-block-wrapper]){grid-column:span 2}`)
    // CHANGED: each rule has a twin for the first frame, where the children sit in the <pw-children> place.
    expect(css).toContain(`${sel}>[data-pw-for]>:nth-child(3 of [data-block-wrapper]){grid-column:span 2}}`)
    expect(css).not.toMatch(/max-width: 640px\)\{[^@]*nth-child\(1 of/)
    expect(css).not.toContain('nth-child(2 of')
  })
  it('the grid writes the rules for its own children, scoped to itself', () => {
    const out = firstFrameHtml([{ id: 'g', type: 'grid', props: { columns: 4, spans: [{ colSpan: 2, rowSpan: 2 }] } }])
    expect(out).toContain('nth-child(1 of [data-block-wrapper]){grid-column:span 2;grid-row:span 2}')
  })
})

describe('wrong-type props', () => {
  it('no throw when props arrive as another JSON type', () => {
    for (const bad of [{ columns: 'x', spans: 'nope', gap: {}, minChildWidth: [] }, { columns: null, rows: 'two', alignItems: 7 }]) {
      expect(() => draw({ id: 'b', type: 'grid', props: bad, children: cells(1) }, { extra })).not.toThrow()
      cleanup()
    }
  })
})
