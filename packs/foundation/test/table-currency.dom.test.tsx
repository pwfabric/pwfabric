import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TableBlock, formatCurrencyCell } from '../atoms/blocks/data/table/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)

describe('table currency column', () => {
  it('writes the amount in its currency and the app language', () => {
    expect(formatCurrencyCell(1234.5, 'TRY', undefined, 'tr-TR')).toBe(new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(1234.5))
    expect(formatCurrencyCell(1234.5, 'eur', 0, 'de-DE')).toBe(new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(1234.5))
    expect(formatCurrencyCell(-5, 'USD', undefined, 'en-US')).toContain('−')
  })
  it('falls back to the number cell without a valid code or a number', () => {
    expect(formatCurrencyCell(12, 'XX', undefined, 'en-US')).toBe('12')
    expect(formatCurrencyCell('n/a', 'TRY', undefined, 'tr-TR')).toBe('n/a')
  })
  it('reads each row\'s own currency from currencyKey', () => {
    const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
    const p = { columns: [{ key: 'total', header: 'Total', type: 'currency', currencyKey: 'cur' }], data: [{ total: 10, cur: 'USD' }, { total: 10, cur: 'EUR' }] }
    render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('table', p)} block={{ id: 't', type: 'table', props: p, layout: {} }} context={{ locale: 'en-US' }} />
      </BehaviorSurfaceProvider>,
    )
    expect([...document.querySelectorAll('tbody td')].map((td) => td.textContent)).toEqual(['$10.00', '€10.00'])
  })
})
