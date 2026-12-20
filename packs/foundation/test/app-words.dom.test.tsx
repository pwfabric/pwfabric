/**
 * Every word a block draws or reads out is the app's: on a page in another
 * language the block uses that page's words, with no word set it writes none
 * of its own, and its manifest declares each one so `pwf validate` asks for it.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { AppMessagesContext, BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FileDropzoneBlock } from '../atoms/blocks/form/file-dropzone/component.js'
import { AvatarBlock } from '../atoms/blocks/control/avatar/component.js'
import { ChipBlock } from '../atoms/blocks/control/chip/component.js'
import { PaginationBlock } from '../atoms/blocks/control/pagination/component.js'
import { NavbarBlock } from '../atoms/blocks/layout/navbar/component.js'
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
