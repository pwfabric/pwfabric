/**
 * The table on an admin screen: row actions (one with a confirm step), a
 * pager that writes the offset a source reads, status filters that write
 * state, and going back to the first page when the sort or a filter changes.
 * The table holds no words of its own: labels come from props, the rest
 * from the app's words. With none of the new props the table draws as before.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider, DataBoundSurfaceRenderer } from '@pwfabric/runtime'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { applied } from '../../test-support/applied-props.js'
import { TEST_APP_WORDS } from '../../test-support/app-words.js'

afterEach(() => cleanup())

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) })
}

const WORDS: Record<string, string> = {
  ...TEST_APP_WORDS,
  'ui.table.actions': 'Actions',
  'ui.table.cancel': 'Cancel',
  'ui.table.range': '{from}–{to} of {total}',
  'ui.pagination.label': 'Pagination',
  'ui.pagination.previous': 'Previous page',
  'ui.pagination.next': 'Next page',
}

type Ev = { type: string; blockId?: string; payload?: Record<string, unknown> }

function mount(props: Record<string, unknown>, words: Record<string, string> = WORDS): Ev[] {
  const events: Ev[] = []
  const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
  render(
    <AppMessagesContext.Provider value={words}>
      <BehaviorSurfaceProvider surfaceId="t" onEvent={(e: unknown) => void events.push(e as Ev)}>
        <Comp props={applied('table', props)} block={{ id: 'tbl', type: 'table', props, layout: {} }} context={{ interactionMode: 'live' }} />
      </BehaviorSurfaceProvider>
    </AppMessagesContext.Provider>,
  )
  return events
}

const columns = [
  { key: 'name', header: 'Name' },
  { key: 'status', header: 'Status' },
]
const rows = [
  { id: 7, name: 'Ada', status: 'open' },
  { id: 8, name: 'Bora', status: 'closed' },
]

describe('row actions', () => {
  const rowActions = [
    { id: 'edit', label: 'Edit', action: [{ type: 'setState', key: 'editing', value: '{*}' }, { type: 'showBlock', blockId: 'edit-modal' }] },
    { id: 'delete', label: 'Delete', variant: 'destructive', confirm: 'Delete {name}?', confirmLabel: 'Yes, delete', action: { type: 'write', sourceId: 'items', op: 'delete', id: '{id}' } },
  ]

  it('draws one button per action in each row, under a named actions column', () => {
    mount({ columns, data: rows, rowActions })
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(headers).toEqual(['Name', 'Status', 'Actions'])
    const body = screen.getAllByRole('row').slice(1)
    for (const tr of body) {
      expect(within(tr).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Delete'])
    }
    // Each button is named with its row, so the list of buttons is not "Edit, Edit".
    expect(within(body[0]!).getByRole('button', { name: /Edit/ }).getAttribute('aria-label')).toBe('Edit: Ada')
  })

  it('actionsHeader replaces the word', () => {
    mount({ columns, data: rows, rowActions, actionsHeader: 'İşlemler' })
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toContain('İşlemler')
  })

  it('an action without confirm emits table:row-action with the row filled into its action', () => {
    const events = mount({ columns, data: rows, rowActions })
    fireEvent.click(within(screen.getAllByRole('row')[2]!).getByRole('button', { name: /Edit/ }))
    const ev = events.find((e) => e.type === 'table:row-action')!
    expect(ev.blockId).toBe('tbl')
    expect(ev.payload).toMatchObject({ actionId: 'edit', rowIndex: 1, row: rows[1] })
    expect(ev.payload!.action).toEqual([{ type: 'setState', key: 'editing', value: rows[1] }, { type: 'showBlock', blockId: 'edit-modal' }])
  })

  it('an action with confirm asks first; cancel puts the buttons back, confirm emits with the row id', () => {
    const events = mount({ columns, data: rows, rowActions })
    const first = (): HTMLElement => screen.getAllByRole('row')[1]!
    fireEvent.click(within(first()).getByRole('button', { name: /Delete/ }))
    expect(events.filter((e) => e.type === 'table:row-action')).toHaveLength(0)
    expect(within(first()).getByText('Delete Ada?')).toBeTruthy()
    const cancel = within(first()).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.click(cancel)
    expect(within(first()).queryByText('Delete Ada?')).toBeNull()
    expect(within(first()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Delete'])

    fireEvent.click(within(first()).getByRole('button', { name: /Delete/ }))
    fireEvent.click(within(first()).getByRole('button', { name: 'Yes, delete' }))
    const ev = events.find((e) => e.type === 'table:row-action')!
    expect(ev.payload).toMatchObject({ actionId: 'delete', rowIndex: 0 })
    expect(ev.payload!.action).toEqual({ type: 'write', sourceId: 'items', op: 'delete', id: 7 })
    expect(within(first()).queryByText('Delete Ada?')).toBeNull()
  })

  it('Escape cancels a confirm; cancelLabel replaces the word', () => {
    mount({ columns, data: rows, rowActions, cancelLabel: 'Vazgeç' })
    const first = screen.getAllByRole('row')[1]!
    fireEvent.click(within(first).getByRole('button', { name: /Delete/ }))
    const cancel = within(first).getByRole('button', { name: 'Vazgeç' })
    fireEvent.keyDown(cancel, { key: 'Escape' })
    expect(within(first).queryByText('Delete Ada?')).toBeNull()
  })

  it('the skeleton, empty and error rows span the actions column too', () => {
    mount({ columns, data: [], rowActions, emptyText: 'No records yet.' })
    const td = screen.getByText('No records yet.').closest('td')!
    expect(td.getAttribute('colspan')).toBe('3')
  })
})

describe('the pager writes the offset a source reads', () => {
  it('shows nothing when everything fits on one page', () => {
    mount({ columns, data: rows, pageStateKey: 'offset', pageSize: 5, totalRows: 2 })
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('emits table:page with a setState of the offset; the range reads the app word', () => {
    const events = mount({ columns, data: rows, pageStateKey: 'offset', pageSize: 2, totalRows: 5 })
    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    expect(within(nav).getByText('1–2 of 5')).toBeTruthy()
    const prev = within(nav).getByRole('button', { name: 'Previous page' }) as HTMLButtonElement
    expect(prev.disabled).toBe(true)
    fireEvent.click(within(nav).getByRole('button', { name: 'Next page' }))
    const ev = events.find((e) => e.type === 'table:page')!
    expect(ev.payload).toMatchObject({ offset: 2, action: { type: 'setState', key: 'offset', value: 2 } })
  })

  it('without totalRows, next stays on while a page comes back full', () => {
    mount({ columns, data: rows, pageStateKey: 'offset', pageSize: 2 })
    const next = screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement
    expect(next.disabled).toBe(false)
    expect(screen.getByText('1–2')).toBeTruthy()
  })

  it('through the engine: next, a status filter and a sort, on rows in page state', async () => {
    const all = [
      { id: 1, name: 'A', status: 'open' },
      { id: 2, name: 'B', status: 'closed' },
      { id: 3, name: 'C', status: 'open' },
      { id: 4, name: 'D', status: 'open' },
      { id: 5, name: 'E', status: 'closed' },
    ]
    const surface = {
      id: 't',
      blocks: [{
        id: 'tbl', type: 'table', layout: {},
        props: {
          columns,
          data: "{{slice(sortBy(filter(state.rows, 'status', 'eq', state.status), state.sort.key, state.sort.dir), state.offset, state.offset + 2)}}",
          totalRows: "{{length(filter(state.rows, 'status', 'eq', state.status))}}",
          pageStateKey: 'offset', pageSize: 2,
          sortable: true, sortStateKey: 'sort',
          filters: [{ stateKey: 'status', label: 'Status', allLabel: 'Any status', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] }],
        },
      }],
      capabilities: [{ capability: 'platform/persistence', config: { initialState: { rows: all, offset: 0, status: '', sort: null } } }],
    }
    render(
      <AppMessagesContext.Provider value={WORDS}>
        <DataBoundSurfaceRenderer surface={surface as never} components={{ table: TableBlock } as never} />
      </AppMessagesContext.Provider>,
    )
    const names = (): string[] => [...document.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')?.textContent ?? '')
    expect(names()).toEqual(['A', 'B'])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next page' })) })
    expect(names()).toEqual(['C', 'D'])
    expect(screen.getByText('3–4 of 5')).toBeTruthy()

    // A filter goes back to the first page.
    const status = screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement
    expect([...status.options].map((o) => o.textContent)).toEqual(['Any status', 'Open', 'Closed'])
    await act(async () => { fireEvent.change(status, { target: { value: 'open' } }) })
    expect(names()).toEqual(['A', 'C'])
    expect(screen.getByText('1–2 of 3')).toBeTruthy()

    // So does a sort.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next page' })) })
    expect(names()).toEqual(['D'])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Name/ })) })
    expect(names()).toEqual(['A', 'C'])
  })
})

describe('status filters', () => {
  it('a filter is a labelled select whose first option is all; picking writes its state key', () => {
    const events = mount({ columns, data: rows, filters: [{ stateKey: 'status', label: 'Status', allLabel: 'All', options: ['open', 'closed'] }] })
    const select = screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([['', 'All'], ['open', 'open'], ['closed', 'closed']])
    fireEvent.change(select, { target: { value: 'closed' } })
    const ev = events.find((e) => e.type === 'input:change')!
    expect(ev.payload).toMatchObject({ value: 'closed', action: { type: 'setState', key: 'status', value: 'closed' } })
  })

  it('a filter without a state key draws nothing', () => {
    mount({ columns, data: rows, filters: [{ label: 'Status', options: ['open'] }] })
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('without the new props the table is as before', () => {
  it('no actions column, no pager, no filter, sort writes one action', () => {
    const events = mount({ columns, data: rows, sortable: true, sortStateKey: 'sort' })
    expect(screen.getAllByRole('columnheader')).toHaveLength(2)
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Name/ }))
    expect(events.find((e) => e.type === 'table:sort')!.payload!.action).toEqual({ type: 'setState', key: 'sort', value: { key: 'name', dir: 'asc' } })
  })

  it('with a pager, the sort also puts the offset back to 0', () => {
    const events = mount({ columns, data: rows, sortable: true, sortStateKey: 'sort', pageStateKey: 'offset', pageSize: 2 })
    fireEvent.click(screen.getByRole('button', { name: /Name/ }))
    expect(events.find((e) => e.type === 'table:sort')!.payload!.action).toEqual([
      { type: 'setState', key: 'sort', value: { key: 'name', dir: 'asc' } },
      { type: 'setState', key: 'offset', value: 0 },
    ])
  })
})

describe('table rowActions are the author\'s, never data', () => {
  it('the manifest lets rowActions bind nothing but helpers (bindableFrom [])', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'data', 'table', 'manifest.json'), 'utf8')) as { definition: { props: Array<{ name: string; bindableFrom?: string[] }> } }
    expect(m.definition.props.find((p) => p.name === 'rowActions')?.bindableFrom).toEqual([])
  })
})

describe('selectionStateKey: the selection leaves the table', () => {
  // The selection stayed inside the block, so "bulk actions" on the chosen
  // rows were not possible. With selectionStateKey every change writes the
  // chosen rows' ids (selectionField, default "id") to page state.
  const writes = (events: Ev[]) =>
    events.filter((e) => e.type === 'input:change').map((e) => (e.payload as { action?: { key?: string; value?: unknown } }).action)
  it('writes the chosen ids on each change, and all or none from the header box', () => {
    const events = mount({ columns, data: rows, selectable: true, selectionStateKey: 'chosen' })
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[2]!)
    fireEvent.click(boxes[1]!)
    fireEvent.click(boxes[2]!)
    fireEvent.click(boxes[0]!)
    fireEvent.click(boxes[0]!)
    expect(writes(events)).toEqual([
      { type: 'setState', key: 'chosen', value: [8] },
      { type: 'setState', key: 'chosen', value: [7, 8] },
      { type: 'setState', key: 'chosen', value: [7] },
      { type: 'setState', key: 'chosen', value: [7, 8] },
      { type: 'setState', key: 'chosen', value: [] },
    ])
  })
  it('selectionField names another field', () => {
    const events = mount({ columns, data: rows, selectable: true, selectionStateKey: 'chosen', selectionField: 'name' })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    expect(writes(events)).toEqual([{ type: 'setState', key: 'chosen', value: ['Ada'] }])
  })
  it('without the key nothing is written (guard)', () => {
    const events = mount({ columns, data: rows, selectable: true })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    expect(writes(events)).toEqual([])
  })
})

describe('the selection follows the rows chosen, not their positions', () => {
  // By position, a sort, a filter, a new page or a refetch moved the ticks and
  // the state key onto other records, and a bulk delete could hit rows nobody
  // chose. The selection is by selectionField now.
  const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
  const three = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }]
  const setup = (props: Record<string, unknown>) => {
    const events: Ev[] = []
    const el = (p: Record<string, unknown>) => (
      <AppMessagesContext.Provider value={WORDS}>
        <BehaviorSurfaceProvider surfaceId="t" onEvent={(e: unknown) => void events.push(e as Ev)}>
          <Comp props={applied('table', p)} block={{ id: 'tbl', type: 'table', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
        </BehaviorSurfaceProvider>
      </AppMessagesContext.Provider>
    )
    const r = render(el(props))
    const writes = () => events.filter((e) => e.type === 'input:change').map((e) => (e.payload as { action?: { value?: unknown } }).action?.value)
    const ticked = () => screen.getAllByRole('row').slice(1).filter((tr) => (within(tr).getByRole('checkbox') as HTMLInputElement).checked).map((tr) => tr.textContent)
    return { rerender: (p: Record<string, unknown>) => r.rerender(el(p)), writes, ticked }
  }
  const base = { columns: [{ key: 'name', header: 'Name' }], selectable: true, selectionStateKey: 'chosen' }

  it('a sort after choosing keeps the same records ticked and written', () => {
    const t = setup({ ...base, data: three })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!) // A (id 1)
    t.rerender({ ...base, data: [...three].reverse() })
    expect(t.ticked()).toEqual(['A'])
    expect(t.writes()).toEqual([[1]])
  })
  it('a filter that hides a chosen row drops it and writes the key again', () => {
    const t = setup({ ...base, data: three })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!) // A
    fireEvent.click(screen.getAllByRole('checkbox')[3]!) // C
    t.rerender({ ...base, data: [three[1], three[2]] })
    expect(t.ticked()).toEqual(['C'])
    expect(t.writes()).toEqual([[1], [1, 3], [3]])
  })
  it('a refetch with other rows at the same places ticks nothing of them', () => {
    const t = setup({ ...base, data: three })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!) // A at position 0
    t.rerender({ ...base, data: [{ id: 9, name: 'Z' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }] })
    expect(t.ticked()).toEqual([])
    expect(t.writes()).toEqual([[1], []])
  })
  it('a page that empties the bound key clears the ticks', () => {
    const t = setup({ ...base, data: three, selected: [] })
    fireEvent.click(screen.getAllByRole('checkbox')[1]!)
    t.rerender({ ...base, data: three, selected: [1] })
    expect(t.ticked()).toEqual(['A'])
    t.rerender({ ...base, data: three, selected: [] })
    expect(t.ticked()).toEqual([])
  })
})

describe('table security: row actions, addresses, selection, filters', () => {
  const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
  const setup = (props: Record<string, unknown>) => {
    const events: Ev[] = []
    const el = (p: Record<string, unknown>) => (
      <AppMessagesContext.Provider value={WORDS}>
        <BehaviorSurfaceProvider surfaceId="t" onEvent={(e: unknown) => void events.push(e as Ev)}>
          <Comp props={applied('table', p)} block={{ id: 'tbl', type: 'table', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
        </BehaviorSurfaceProvider>
      </AppMessagesContext.Provider>
    )
    const r = render(el(props))
    return { events, rerender: (p: Record<string, unknown>) => r.rerender(el(p)) }
  }
  const cols = [{ key: 'name', header: 'Name' }]
  const two = [{ id: 1, name: 'Ada' }, { id: 2, name: 'Bora' }]
  const del = [{ id: 'delete', label: 'Delete', confirm: 'Delete {name}?', confirmLabel: 'Yes', action: { type: 'write', sourceId: 'items', op: 'delete', id: '{id}' } }]
  const ran = (events: Ev[]) => events.filter((e) => e.type === 'table:row-action').map((e) => (e.payload as { row: { id: number } }).row.id)

  it('after a sort the question stays with its record, not its position: the yes never hits the row now at that place', () => {
    const t = setup({ columns: cols, data: two, rowActions: del })
    fireEvent.click(screen.getAllByRole('button', { name: /Delete/ })[0]!) // asks about Ada (id 1), first row
    t.rerender({ columns: cols, data: [...two].reverse(), rowActions: del })
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]!).queryByRole('alert')).toBeNull() // Bora is first now
    expect(within(rows[1]!).getByRole('alert').textContent).toBe('Delete Ada?')
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(ran(t.events)).toEqual([1])
  })
  it('a confirm follows its record when it moves, and runs on it', () => {
    const t = setup({ columns: cols, data: two, rowActions: del })
    fireEvent.click(screen.getAllByRole('button', { name: /Delete/ })[0]!)
    t.rerender({ columns: cols, data: [{ id: 0, name: 'Zed' }, ...two], rowActions: del })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('Delete Ada?')
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(ran(t.events)).toEqual([1])
  })
  it('a confirm ends when its record changes', () => {
    const t = setup({ columns: cols, data: two, rowActions: del })
    fireEvent.click(screen.getAllByRole('button', { name: /Delete/ })[0]!)
    t.rerender({ columns: cols, data: [{ id: 1, name: 'Ada Lovelace' }, two[1]], rowActions: del })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('row data in an address is encoded per segment; "." and ".." and a foreign whole address are refused', () => {
    const go = [{ id: 'open', label: 'Open', action: { type: 'navigate', url: '/items/{slug}?q={q}' } }, { id: 'jump', label: 'Jump', action: { type: 'navigate', url: '{link}' } }]
    const rows = [
      { id: 1, name: 'A', slug: 'a/../../admin', q: 'x&y=1', link: '/ok/1' },
      { id: 2, name: 'B', slug: '..', q: '', link: 'https://evil.example/x' },
      { id: 3, name: 'C', slug: 'c', q: '', link: '//evil.example' },
    ]
    const t = setup({ columns: cols, data: rows, rowActions: go })
    for (const b of screen.getAllByRole('button', { name: /^(Open|Jump)/ })) fireEvent.click(b)
    const urls = t.events.filter((e) => e.type === 'table:row-action').map((e) => (e.payload as { action?: { url?: unknown } }).action?.url)
    // A refused address drops the whole action: nothing runs for it.
    expect(urls).toEqual(['/items/a%2F..%2F..%2Fadmin?q=x%26y%3D1', '/ok/1', '/items/c?q='])
  })

  it('a refused address member drops the whole action list: no write runs at a default target', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const save = [{ id: 'save', label: 'Save', action: [{ type: 'setState', key: 'k', value: '{id}' }, { type: 'write', sourceId: 'files', op: 'update', id: '{id}', path: '/files/{folder}' }] }]
    const t = setup({ columns: cols, data: [{ id: 1, name: 'A', folder: '..' }], rowActions: save })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(t.events.filter((e) => e.type === 'table:row-action')).toEqual([])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('an empty value in the path part of an address refuses the action; in the query part it is a value', () => {
    const go = [{ id: 'open', label: 'Open', action: { type: 'navigate', url: '/items/{slug}?q={q}' } }]
    const rows = [{ id: 1, name: 'A', slug: '', q: 'x' }, { id: 2, name: 'B', slug: '  ', q: 'x' }, { id: 3, name: 'C', slug: 'c', q: '' }]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const t = setup({ columns: cols, data: rows, rowActions: go })
    for (const b of screen.getAllByRole('button', { name: /^Open/ })) fireEvent.click(b)
    const urls = t.events.filter((e) => e.type === 'table:row-action').map((e) => (e.payload as { action?: { url?: unknown } }).action?.url)
    expect(urls).toEqual(['/items/c?q='])
    warn.mockRestore()
  })

  it('a row never chooses the source, the state key or the action a row action names', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const acts = [
      { id: 'a', label: 'A', action: { type: 'write', sourceId: '{target}', op: 'delete', id: '{id}' } },
      { id: 'b', label: 'B', action: { type: 'setState', key: '{k}', value: 1 } },
      { id: 'c', label: 'C', action: { type: 'write', sourceId: 'items', op: 'delete', id: '{id}' } },
    ]
    const t = setup({ columns: cols, data: [{ id: 1, name: 'X', target: 'users', k: 'isAdmin' }], rowActions: acts })
    for (const b of screen.getAllByRole('button', { name: /^(A|B|C)/ })) fireEvent.click(b)
    expect(t.events.filter((e) => e.type === 'table:row-action').map((e) => (e.payload as { actionId: string }).actionId)).toEqual(['c'])
    warn.mockRestore()
  })

  it('row data fills only data and addresses (an allowlist): statusKeys, action positions and unknown members refuse it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const acts = [
      { id: 'sk', label: 'SK', action: { type: 'write', sourceId: 'items', op: 'delete', id: '{id}', statusKeys: { error: '{k}' } } },
      { id: 'pos', label: 'POS', action: ['{whole}'] },
      { id: 'unk', label: 'UNK', action: { type: 'navigate', url: '/x', target: '{t}' } },
      { id: 'ok', label: 'OK', action: { type: 'write', sourceId: 'items', op: 'update', id: '{id}', values: { name: '{name}' }, onSuccess: [{ type: 'setState', key: 'last', value: '{id}' }] } },
      { id: 'badnext', label: 'BN', action: { type: 'write', sourceId: 'items', op: 'update', id: '{id}', onError: [{ type: 'setState', key: '{k}', value: 1 }] } },
    ]
    const t = setup({ columns: cols, data: [{ id: 7, name: 'X', k: 'isAdmin', t: '_blank', whole: 'w' }], rowActions: acts })
    for (const b of screen.getAllByRole('button', { name: /^(SK|POS|UNK|OK|BN)/ })) fireEvent.click(b)
    const ran = t.events.filter((e) => e.type === 'table:row-action').map((e) => e.payload as { actionId: string; action: unknown })
    expect(ran.map((r) => r.actionId)).toEqual(['ok'])
    expect(ran[0]!.action).toEqual({ type: 'write', sourceId: 'items', op: 'update', id: 7, values: { name: 'X' }, onSuccess: [{ type: 'setState', key: 'last', value: 7 }] })
    warn.mockRestore()
  })

  it('a whole-value address is normalised before it is checked', () => {
    const jump = [{ id: 'jump', label: 'Jump', action: { type: 'navigate', url: '{link}' } }]
    const bad = ['/\t/evil.com', '/\x09/evil.com', '/%2e%2e/admin', '/%2E%2E%2Fadmin', '\\\\evil.com', '/\\evil.com', '/ok\n/x', '/%2fevil.com', '/%5cevil.com', '/..;/admin', '/..%3B/admin', '/..%20/admin', '/a/%00b', '/a//b', '/%252e%252e/x']
    const rows = [...bad.map((link, i) => ({ id: i + 1, name: `R${i}`, link: link.replace('\\t', '\t').replace('\\x09', '\x09').replace('\\n', '\n') })), { id: 99, name: 'Good', link: '/orders/7' }]
    const t = setup({ columns: cols, data: rows, rowActions: jump })
    for (const b of screen.getAllByRole('button', { name: /^Jump/ })) fireEvent.click(b)
    const urls = t.events.filter((e) => e.type === 'table:row-action').map((e) => (e.payload as { action?: { url?: unknown } }).action?.url)
    expect(urls).toEqual(['/orders/7'])
  })

  it('the selection starts as the bound value cut to the rows shown, and the cut list is written back', () => {
    const t = setup({ columns: cols, data: two, selectable: true, selectionStateKey: 'chosen', selected: [2, 99] })
    const ticked = screen.getAllByRole('row').slice(1).filter((tr) => (within(tr).getByRole('checkbox') as HTMLInputElement).checked).map((tr) => tr.textContent)
    expect(ticked).toEqual(['Bora'])
    const writes = t.events.filter((e) => e.type === 'input:change').map((e) => (e.payload as { action?: { value?: unknown } }).action?.value)
    expect(writes).toEqual([[2]])
  })

  it('filters bind nothing but the app’s words (bindableFrom [])', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'data', 'table', 'manifest.json'), 'utf8')) as { definition: { props: Array<{ name: string; bindableFrom?: string[] }> } }
    expect(m.definition.props.find((p) => p.name === 'filters')?.bindableFrom).toEqual([])
  })
})

describe('table: the order the page holds is drawn', () => {
  it('a bound sort draws its arrow (after a reload), and follows the page', () => {
    const cols = [{ key: 'name', header: 'Name' }, { key: 'date', header: 'Date' }]
    const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
    const el = (sort: unknown) => {
      const props = { columns: cols, data: [{ id: 1, name: 'A', date: '2026' }], sortable: true, sortStateKey: 'order', sort }
      return (
        <AppMessagesContext.Provider value={WORDS}>
          <BehaviorSurfaceProvider surfaceId="t" onEvent={() => undefined}>
            <Comp props={applied('table', props)} block={{ id: 'tbl', type: 'table', props, layout: {} }} context={{ interactionMode: 'live' }} />
          </BehaviorSurfaceProvider>
        </AppMessagesContext.Provider>
      )
    }
    const r = render(el({ key: 'date', dir: 'desc' }))
    const sorted = () => screen.getAllByRole('columnheader').map((th) => th.getAttribute('aria-sort'))
    expect(sorted()).toEqual(['none', 'descending'])
    r.rerender(el({ key: 'name', dir: 'asc' }))
    expect(sorted()).toEqual(['ascending', 'none'])
  })
})
