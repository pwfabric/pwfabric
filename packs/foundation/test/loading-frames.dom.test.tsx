/**
 * A list that is loading holds the room its content will take, so nothing
 * under it moves when the records land (CLS): the repeater's frames take the
 * items' count, height and picture shape; the table's skeleton cells take the
 * box their column draws. Neither shows its empty text while loading.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { applied } from '../../test-support/applied-props.js'

type AnyBlock = React.FC<Record<string, unknown>>
afterEach(cleanup)

function mount(Comp: unknown, type: string, props: Record<string, unknown>) {
  const C = Comp as AnyBlock
  return render(
    <BehaviorSurfaceProvider surfaceId="t">
      <C props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  ).container
}

describe('table loading frame', () => {
  const columns = [
    { key: 'pic', header: 'Picture', type: 'image', imageSize: 48 },
    { key: 'who', header: 'Owner', type: 'avatar' },
    { key: 'name', header: 'Name' },
    { key: 'go', header: '', type: 'button', buttonLabel: 'Open' },
  ]
  it('loadingRows rows; each cell is the box its column draws; no empty text', () => {
    const c = mount(TableBlock, 'table', { data: [], columns, loadingWhen: true, loadingRows: 5, emptyText: 'No rows' })
    const rows = c.querySelectorAll('tbody tr[aria-busy]')
    expect(rows.length).toBe(5)
    const img = rows[0]!.querySelector('[data-pw-table-skeleton="image"]') as HTMLElement
    expect(img.style.width).toBe('48px')
    expect(img.style.height).toBe('48px')
    const av = rows[0]!.querySelector('[data-pw-table-skeleton="avatar"]') as HTMLElement
    expect(av.style.height).toBe('28px')
    expect(av.style.borderRadius).toBe('50%')
    expect((rows[0]!.querySelector('[data-pw-table-skeleton="button"]') as HTMLElement).style.height).toBe('28px')
    expect((rows[0]!.querySelector('[data-pw-table-skeleton="text"]') as HTMLElement).style.height).toBe('12px')
    expect(c.textContent).not.toContain('No rows')
  })
})
