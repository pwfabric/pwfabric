/**
 * Two binding fixes from the example apps: a select whose bound value
 * arrives before its bound options keeps the choice, and a table's column
 * headers can be bound (translated with t()).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { SelectBlock } from '../atoms/blocks/form/select/component.js'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

function view(C: unknown, id: string, type: string, props: Record<string, unknown>): React.ReactElement {
  const Comp = C as React.FC<Record<string, unknown>>
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>
  )
}

describe('select: a bound value that arrives before its options', () => {
  it('is kept until the options contain it, then shown', () => {
    const { rerender } = render(view(SelectBlock, 's', 'select', { name: 'clinic', defaultValue: '', options: [] }))
    // The value resolves first…
    rerender(view(SelectBlock, 's', 'select', { name: 'clinic', defaultValue: 'north', options: [] }))
    // …then the options.
    rerender(view(SelectBlock, 's', 'select', { name: 'clinic', defaultValue: 'north', options: [{ value: 'south', label: 'South' }, { value: 'north', label: 'North' }] }))
    expect((document.getElementById('s-select') as HTMLSelectElement).value).toBe('north')
  })

  it('a multi-select keeps its bound set the same way', () => {
    const { rerender } = render(view(SelectBlock, 'm', 'select', { name: 'm', multiple: true, defaultValue: 'a,c', options: [] }))
    rerender(view(SelectBlock, 'm', 'select', { name: 'm', multiple: true, defaultValue: 'a,c', options: ['a', 'b', 'c'] }))
    const sel = document.getElementById('m-select') as HTMLSelectElement
    expect(Array.from(sel.selectedOptions, (o) => o.value)).toEqual(['a', 'c'])
  })

  it("the visitor's own choice survives options that re-arrive unchanged", () => {
    const opts = ['a', 'b', 'c']
    const { rerender } = render(view(SelectBlock, 's', 'select', { name: 's', defaultValue: 'a', options: opts }))
    const sel = document.getElementById('s-select') as HTMLSelectElement
    fireEvent.change(sel, { target: { value: 'c' } })
    rerender(view(SelectBlock, 's', 'select', { name: 's', defaultValue: 'a', options: [...opts] }))
    expect((document.getElementById('s-select') as HTMLSelectElement).value).toBe('c')
  })
})

describe('table: column headers can be bound', () => {
  it('the manifest declares columns bindable', () => {
    const m = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'blocks', 'data', 'table', 'manifest.json'), 'utf8'))
    expect(m.definition.props.find((p: { name: string }) => p.name === 'columns').bindable).toBe(true)
  })

  it('a resolved header is drawn as text, in the header row and the phone row labels; a non-text one does not break the table', () => {
    render(
      view(TableBlock, 't', 'table', {
        columns: [{ key: 'name', header: 'Hasta' }, { key: 'n', header: 7 }, { key: 'x', header: { bad: true } }],
        data: [{ name: 'Ada', n: 1, x: 2 }],
      }),
    )
    const heads = [...document.querySelectorAll('#t th')].map((th) => th.textContent)
    expect(heads).toEqual(['Hasta', '7', ''])
    expect([...document.querySelectorAll('#t td')].map((td) => td.getAttribute('data-label'))).toEqual(['Hasta', '7', ''])
  })
})

/**
 * A row can say an option is not available: `disabledKey` names the row field
 * that, when truthy, draws that option disabled (a sold-out size).
 */
describe('select disabledKey', () => {
  const rows = [
    { id: 's', name: 'S', soldOut: false },
    { id: 'm', name: 'M', soldOut: true },
    { id: 'l', name: 'L', stock: { out: 1 } },
  ]
  const opts = (props: Record<string, unknown>): HTMLOptionElement[] => {
    const Comp = SelectBlock as unknown as React.FC<Record<string, unknown>>
    const p = { label: 'Size', options: rows, valueKey: 'id', labelKey: 'name', ...props }
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('select', p)} block={{ id: 'size', type: 'select', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>,
    )
    return [...container.querySelectorAll('option')].filter((o) => o.value !== '')
  }

  it('a truthy field disables its option; the others stay choosable', () => {
    expect(opts({ disabledKey: 'soldOut' }).map((o) => [o.value, o.disabled])).toEqual([['s', false], ['m', true], ['l', false]])
  })

  it('a dotted path reaches a nested field', () => {
    expect(opts({ disabledKey: 'stock.out' }).map((o) => o.disabled)).toEqual([false, false, true])
  })

  it('unset, no option is disabled', () => {
    expect(opts({}).some((o) => o.disabled)).toBe(false)
  })

  it('the manifest declares it beside labelKey and valueKey', () => {
    const m = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'blocks', 'form', 'select', 'manifest.json'), 'utf8')) as { definition: { props: { name: string; bindable?: boolean }[] } }
    const names = m.definition.props.map((x) => x.name)
    const d = m.definition.props.find((x) => x.name === 'disabledKey')
    expect(d?.bindable).toBe(m.definition.props.find((x) => x.name === 'valueKey')?.bindable)
    expect(names.indexOf('disabledKey')).toBe(names.indexOf('valueKey') + 1)
  })
})

/**
 * The mirror of disabledKey: `enabledKey` names the row field that must be
 * truthy, so a shop disables a size by its stock (0, null or missing) without
 * keeping a soldOut flag beside it.
 */
describe('select enabledKey', () => {
  const rows = [
    { id: 's', name: 'S', stock: 3, inv: { n: 0 } },
    { id: 'm', name: 'M', stock: 0, inv: { n: 2 } },
    { id: 'l', name: 'L', stock: null, inv: { n: 1 } },
    { id: 'xl', name: 'XL' },
  ]
  const opts = (props: Record<string, unknown>): [string, boolean][] => {
    const Comp = SelectBlock as unknown as React.FC<Record<string, unknown>>
    const p = { label: 'Size', options: rows, valueKey: 'id', labelKey: 'name', ...props }
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('select', p)} block={{ id: 'size', type: 'select', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>,
    )
    const out = [...container.querySelectorAll('option')].filter((o) => o.value !== '').map((o): [string, boolean] => [o.value, o.disabled])
    cleanup()
    return out
  }

  it('stock 3 is enabled; stock 0, null or missing is disabled', () => {
    expect(opts({ enabledKey: 'stock' })).toEqual([['s', false], ['m', true], ['l', true], ['xl', true]])
  })

  it('a dotted path reaches a nested field', () => {
    expect(opts({ enabledKey: 'inv.n' })).toEqual([['s', true], ['m', false], ['l', false], ['xl', true]])
  })

  it('with disabledKey too, either one disables', () => {
    const both = [{ id: 'a', name: 'A', stock: 2, hidden: true }, { id: 'b', name: 'B', stock: 0 }, { id: 'c', name: 'C', stock: 1 }]
    expect(opts({ options: both, enabledKey: 'stock', disabledKey: 'hidden' })).toEqual([['a', true], ['b', true], ['c', false]])
  })

  it('the manifest declares it beside disabledKey, bound like it', () => {
    const m = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'blocks', 'form', 'select', 'manifest.json'), 'utf8')) as { definition: { props: { name: string; bindable?: boolean }[] } }
    const names = m.definition.props.map((x) => x.name)
    expect(names.indexOf('enabledKey')).toBe(names.indexOf('disabledKey') + 1)
    expect(m.definition.props.find((x) => x.name === 'enabledKey')?.bindable).toBe(m.definition.props.find((x) => x.name === 'disabledKey')?.bindable)
  })
})

/** A disabled option says why in the app's words, not only by looking faded. */
describe('select disabledSuffix', () => {
  const rows = [{ id: 's', name: 'S', stock: 3 }, { id: 'm', name: 'M', stock: 0 }]
  const labels = (props: Record<string, unknown>): string[] => {
    const Comp = SelectBlock as unknown as React.FC<Record<string, unknown>>
    const p = { label: 'Size', options: rows, valueKey: 'id', labelKey: 'name', enabledKey: 'stock', ...props }
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('select', p)} block={{ id: 'size', type: 'select', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>,
    )
    const out = [...container.querySelectorAll('option')].filter((o) => o.value !== '').map((o) => o.textContent ?? '')
    cleanup()
    return out
  }

  it('is appended to every disabled option, and only to them', () => {
    expect(labels({ disabledSuffix: ' — Tükendi' })).toEqual(['S', 'M — Tükendi'])
  })

  it('unset, no word is added (the block writes none)', () => {
    expect(labels({})).toEqual(['S', 'M'])
  })

  it('the manifest declares it after enabledKey, with no default words', () => {
    const m = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'blocks', 'form', 'select', 'manifest.json'), 'utf8')) as { definition: { props: { name: string; default?: unknown }[] } }
    const names = m.definition.props.map((x) => x.name)
    expect(names.indexOf('disabledSuffix')).toBe(names.indexOf('enabledKey') + 1)
    expect(m.definition.props.find((x) => x.name === 'disabledSuffix')?.default).toBe('')
  })
})
