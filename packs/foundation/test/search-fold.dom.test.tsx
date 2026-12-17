/**
 * A visitor's search folds the same way everywhere: the engine's query filter
 * (contracts foldForSearch, engine 3.11), the table's filter box and the
 * widgets combobox. The fold: toLocaleLowerCase('tr'), then NFD with the
 * combining marks removed, then ı → i. So "isik" finds "Işık", "sis" finds
 * "şiş", "istanbul" finds "İstanbul".
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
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

describe('table filter uses the fold', () => {
  it('"isik" finds "Işık", "sis" finds "şiş", "istanbul" finds "İstanbul"', () => {
    const rows = [{ a: 'Işık Sokak' }, { a: 'şiş kebap' }, { a: 'İstanbul' }, { a: 'Ankara' }]
    const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
    const p = { columns: [{ key: 'a', header: 'A' }], data: rows, filterable: true, filterPlaceholder: 'Filter' }
    render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('table', p)} block={{ id: 't', type: 'table', props: p, layout: {} }} context={{}} />
      </BehaviorSurfaceProvider>,
    )
    const box = screen.getByRole('searchbox')
    const shown = (q: string): string[] => {
      fireEvent.change(box, { target: { value: q } })
      return [...document.querySelectorAll('tbody td')].map((td) => td.textContent ?? '')
    }
    expect(shown('isik')).toEqual(['Işık Sokak'])
    expect(shown('sis')).toEqual(['şiş kebap'])
    expect(shown('istanbul')).toEqual(['İstanbul'])
    expect(shown('ANK')).toEqual(['Ankara'])
  })
})
