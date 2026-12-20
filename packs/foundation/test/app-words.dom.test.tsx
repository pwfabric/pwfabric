/**
 * Every word a block draws or reads out is the app's: on a page in another
 * language the block uses that page's words, with no word set it writes none
 * of its own, and its manifest declares each one so `pwf validate` asks for it.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FileDropzoneBlock } from '../atoms/blocks/form/file-dropzone/component.js'
import { AvatarBlock } from '../atoms/blocks/control/avatar/component.js'
import { ChipBlock } from '../atoms/blocks/control/chip/component.js'
import { PaginationBlock } from '../atoms/blocks/control/pagination/component.js'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
import { DateInputBlock } from '../atoms/blocks/form/date-input/component.js'
import { FormBlock } from '../atoms/blocks/form/form/component.js'
import { SidebarBlock } from '../atoms/blocks/layout/sidebar/component.js'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { SplitViewBlock } from '../atoms/blocks/layout/split-view/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(cleanup)

const TR = {
  'ui.file.drop': 'Dosyayı buraya bırakın',
  'ui.file.maxSize': 'En çok {size} MB',
  'ui.file.tooLarge': '{name}: {size} MB sınırını aşıyor',
  'ui.file.wrongType': '{name}: bu tür kabul edilmiyor',
  'ui.remove': '{name} süzgecini kaldır',
  'ui.pagination.page': 'Sayfa {n}',
  'ui.nav.search': 'Ara…',
  'ui.splitView.list': 'Kayıtlar',
}

function mount(C: unknown, type: string, props: Record<string, unknown>, messages: Record<string, string> = TR): HTMLElement {
  const Comp = C as React.FC<Record<string, unknown>>
  return render(
    <AppMessagesContext.Provider value={messages}>
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        <Comp props={applied(type, props)} block={{ id: 'b', type, props, layout: {} }} context={{ interactionMode: 'live', locale: 'tr' }} />
      </BehaviorSurfaceProvider>
    </AppMessagesContext.Provider>
  ).container
}
const declared = (atom: string): { id: string; prop?: string; when?: string }[] =>
  JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', atom, 'manifest.json'), 'utf8')).definition.messages

describe('file-dropzone', () => {
  const props = { name: 'f', accept: 'image/png,application/pdf', maxSizeMb: 1.5 }
  const drop = (zone: Element, file: File): boolean => fireEvent.drop(zone, { dataTransfer: { files: [file] } })
  it('reads its words, and writes sizes and lists the way the page does', () => {
    const c = mount(FileDropzoneBlock, 'file-dropzone', props)
    const zone = screen.getByRole('button', { name: 'Dosyayı buraya bırakın' })
    expect(zone.textContent).toContain('En çok 1,5 MB · PNG veya PDF')
    drop(zone, new File(['x'], 'not.txt', { type: 'text/plain' }))
    expect(screen.getByRole('alert').textContent).toBe('not.txt: bu tür kabul edilmiyor')
    drop(zone, new File([new Uint8Array(2 * 1024 * 1024)], 'b.png', { type: 'image/png' }))
    expect(screen.getByRole('alert').textContent).toBe('b.png: 1,5 MB sınırını aşıyor')
    expect(c.textContent).not.toMatch(/Max|larger|accepted| or |Drop/)
  })
  it('a label of its own wins; with no word set only the file is named', () => {
    const c = mount(FileDropzoneBlock, 'file-dropzone', { ...props, label: 'Fotoğraf' }, {})
    const zone = screen.getByRole('button', { name: 'Fotoğraf' })
    drop(zone, new File(['x'], 'not.txt', { type: 'text/plain' }))
    expect(screen.getByRole('alert').textContent).toBe('not.txt')
    expect(c.textContent).not.toMatch(/Max|accepted/)
  })
  it('a family of types has no name to list', () => {
    expect(mount(FileDropzoneBlock, 'file-dropzone', { ...props, accept: 'image/*,.pdf' }).textContent).toContain('En çok 1,5 MB')
    expect(document.body.textContent).not.toMatch(/PDF|images/)
  })
})

it('pagination names its page buttons', () => {
  mount(PaginationBlock, 'pagination', { totalPages: 3 })
  expect(screen.getByRole('button', { name: 'Sayfa 2' })).toBeTruthy()
})
it('navbar names its search field', () => {
  mount(NavbarBlock, 'navbar', { logoText: 'A', showSearch: true })
  expect(screen.getAllByPlaceholderText('Ara…').length).toBeGreaterThan(0)
  expect(document.body.innerHTML).not.toContain('Search')
})
it('split-view names its list', () => {
  mount(SplitViewBlock, 'split-view', { items: [{ id: '1', title: 'Bir' }] })
  expect(screen.getByRole('listbox', { name: 'Kayıtlar' })).toBeTruthy()
})
it('a removable chip says what it removes', () => {
  mount(ChipBlock, 'chip', { label: 'Mavi', removable: true })
  expect(screen.getByRole('button', { name: 'Mavi süzgecini kaldır' })).toBeTruthy()
})
it('an avatar is named by the person; with no name it is decoration', () => {
  mount(AvatarBlock, 'avatar', { name: 'Ada Lovelace' })
  expect(screen.getByRole('img', { name: 'Ada Lovelace' })).toBeTruthy()
  cleanup()
  const c = mount(AvatarBlock, 'avatar', {})
  expect(screen.queryByRole('img')).toBeNull()
  expect(c.querySelector('#b')!.getAttribute('aria-hidden')).toBe('true')
})

it('each manifest declares its words, so validate asks for them', () => {
  expect(declared('form/file-dropzone')).toEqual([
    { id: 'ui.file.drop', prop: 'label' },
    { id: 'ui.file.maxSize', when: 'maxSizeMb' },
    { id: 'ui.file.tooLarge', when: 'maxSizeMb' },
    { id: 'ui.file.wrongType', when: 'accept' },
  ])
  expect(declared('control/pagination')).toContainEqual({ id: 'ui.pagination.page' })
  expect(declared('layout/navbar')).toContainEqual({ id: 'ui.nav.search', prop: 'searchPlaceholder', when: 'showSearch' })
  expect(declared('layout/split-view')).toEqual([{ id: 'ui.splitView.list', prop: 'listTitle' }])
  expect(declared('control/chip')).toEqual([{ id: 'ui.remove', when: 'removable' }])
})

it('a sidebar toggle without a word has its group name; with one, the word', () => {
  const items = [{ label: 'Rehber', href: '/rehber', children: [{ label: 'Kurulum', href: '/kurulum' }] }]
  mount(SidebarBlock, 'sidebar', { title: 'Bölümler', items }, {})
  expect(screen.getAllByRole('button', { name: 'Rehber' }).length).toBeGreaterThan(0)
  cleanup()
  mount(SidebarBlock, 'sidebar', { title: 'Bölümler', items }, { 'ui.tree.expand': '{label}: aç', 'ui.tree.collapse': '{label}: kapat' })
  expect(screen.getAllByRole('button', { name: /^Rehber: / }).length).toBeGreaterThan(0)
})
it('a table link in a new tab draws no empty brackets without its word', () => {
  const props = { columns: [{ key: 'a', header: 'A', type: 'link', hrefKey: 'u', newTab: true }], data: [{ a: 'Rapor', u: '/r' }] }
  expect(mount(TableBlock, 'table', props, {}).textContent).not.toContain('()')
  cleanup()
  expect(mount(TableBlock, 'table', props, { 'ui.table.newTab': 'yeni sekmede açılır' }).textContent).toContain('(yeni sekmede açılır)')
})

it('date-input refuses a closed weekday, also with no word for it', () => {
  // 2026-12-20 is a Sunday.
  const props = { name: 'd', disabledWeekdays: [0], value: '2026-12-20' }
  const field = (messages: Record<string, string>, value = props.value): HTMLInputElement =>
    mount(DateInputBlock, 'date-input', { ...props, value }, messages).querySelector<HTMLInputElement>('input')!
  expect(field({}).validationMessage).toBe('Pazar')
  cleanup()
  expect(field({ 'ui.date.unavailable': '{day} kapalıyız.' }).validationMessage).toBe('Pazar kapalıyız.')
  cleanup()
  expect(field({}, '2026-12-21').validity.valid).toBe(true)
})

it('form names a refused field out of sight, also with no word for it', () => {
  const C = FormBlock as unknown as React.FC<Record<string, unknown>>
  const props = { submitLabel: 'Gönder' }
  render(
    <AppMessagesContext.Provider value={{ 'ui.form.required': 'Bu alanı doldurun.' }}>
      <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
        <C props={applied('form', props)} block={{ id: 'f', type: 'form', props, layout: {} }} context={{ interactionMode: 'live', locale: 'tr' }}>
          <div style={{ display: 'none' }}><label htmlFor="ad">Ad</label><input id="ad" name="ad" required /></div>
        </C>
      </BehaviorSurfaceProvider>
    </AppMessagesContext.Provider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }))
  expect(screen.getByRole('alert').textContent).toBe('Ad: Bu alanı doldurun.')
})

/**
 * Words a block reads that its manifest cannot ask for: what makes each appear
 * is no prop of the block, so asking would reach apps that never show it.
 * Every other word a block reads is declared.
 */
const NOT_ASKED: Record<string, readonly string[]> = {
  // hidden: which field is out of sight is the visitor's step; its label and message stand in.
  // maxLength: the browser takes no more characters. type: only email and url can mismatch, and have their own.
  'form/form': ['ui.form.hidden', 'ui.form.maxLength', 'ui.form.type'],
  // One column's newTab.
  'data/table': ['ui.table.newTab'],
  // A group that is also a page; its toggle has the group's name.
  'layout/sidebar': ['ui.tree.collapse', 'ui.tree.expand'],
}
/** A form's words for a rule its fields set: the field block asks. */
const FIELD_BLOCKS = ['form/input', 'form/select', 'form/checkbox', 'form/radio', 'form/textarea', 'form/date-input']

describe.each(['foundation', 'foundation-lit'])('%s: every word read is declared, or listed as one that cannot be asked for', (pack) => {
  const blocks = join(__dirname, '..', '..', pack, 'atoms', 'blocks')
  const manifests = readdirSync(blocks, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('manifest.json')).map((f) => dirname(f).replaceAll('\\', '/'))
  const idsOf = (atom: string): string[] =>
    (JSON.parse(readFileSync(join(blocks, atom, 'manifest.json'), 'utf8')).definition.messages ?? []).map((m: { id: string }) => m.id)
  it.each(manifests)('%s', (atom) => {
    const source = readFileSync(join(blocks, atom, 'component.tsx'), 'utf8')
    const read = [...new Set([...source.matchAll(/['"](ui\.[A-Za-z.]+)['"]/g)].map((m) => m[1]!))]
    const asked = new Set([...idsOf(atom), ...(NOT_ASKED[atom] ?? []), ...(atom === 'form/form' ? FIELD_BLOCKS.filter((b) => manifests.includes(b)).flatMap(idsOf) : [])])
    expect(read.filter((id) => !asked.has(id))).toEqual([])
  })
})
