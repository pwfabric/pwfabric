/**
 * A visitor's search folds the same way everywhere: the engine's query filter
 * (contracts foldForSearch, engine 3.11), the table's filter box and the
 * widgets combobox. The fold: toLocaleLowerCase('tr'), then NFD with the
 * combining marks removed, then ı → i. So "isik" finds "Işık", "sis" finds
 * "şiş", "istanbul" finds "İstanbul".
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider, DataBoundSurfaceRenderer } from '@pwfabric/runtime'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { searchFold } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

describe('searchFold', () => {
  it.each([
    ['Işık', 'isik'],
    ['şiş', 'sis'],
    ['İstanbul', 'istanbul'],
    ['IZMIR', 'izmir'],
    ['ızgara', 'izgara'],
    ['Güneş Çiçek Öğle', 'gunes cicek ogle'],
    ['Café', 'cafe'],
  ])('%s → %s', (s, folded) => {
    expect(searchFold(s)).toBe(folded)
  })
})

describe('table search: the table asks, the page filters (5.0)', () => {
  // The full renderer reads the viewport; jsdom has no matchMedia.
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) })
  }

  it('"isik" finds "Işık", "sis" finds "şiş", "istanbul" finds "İstanbul", through state and the engine\'s search helper', async () => {
    const rows = [{ a: 'Işık Sokak' }, { a: 'şiş kebap' }, { a: 'İstanbul' }, { a: 'Ankara' }]
    const surface = {
      id: 't',
      blocks: [{ id: 't', type: 'table', layout: {}, props: { columns: [{ key: 'a', header: 'A' }], data: "{{search(state.rows, state.q, 'a')}}", filterable: true, filterStateKey: 'q', filterPlaceholder: 'Filter' } }],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { rows, q: '' } } }],
    }
    render(<DataBoundSurfaceRenderer surface={surface as never} components={{ table: TableBlock } as never} />)
    const box = screen.getByRole('searchbox')
    const shown = async (q: string): Promise<string[]> => {
      await act(async () => { fireEvent.change(box, { target: { value: q } }) })
      return [...document.querySelectorAll('tbody td')].map((td) => td.textContent ?? '')
    }
    expect(await shown('isik')).toEqual(['Işık Sokak'])
    expect(await shown('sis')).toEqual(['şiş kebap'])
    expect(await shown('istanbul')).toEqual(['İstanbul'])
    expect(await shown('ANK')).toEqual(['Ankara'])
  })

  it('without a filterStateKey the table shows no search box (it never filters by itself)', () => {
    const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
    const p = { columns: [{ key: 'a', header: 'A' }], data: [{ a: 'x' }], filterable: true, filterPlaceholder: 'Filter' }
    render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('table', p)} block={{ id: 't', type: 'table', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>,
    )
    expect(screen.queryByRole('searchbox')).toBeNull()
  })
})
