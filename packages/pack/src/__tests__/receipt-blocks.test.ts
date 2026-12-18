import { describe, expect, it } from 'vitest'
import type { AtomRef } from '@pwfabric/contracts'
import {
  BLOCK_ID_DUPLICATE,
  blockTypeFirstUses,
  checkBlockIds,
  checkBlockTypes,
  definedBlockTypes,
  packFromRecord,
  UNKNOWN_BLOCK_TYPE,
} from '../index.js'

const page = (key: string, blocks: unknown[]) => ({ key, path: `app/surfaces/${key}.receipt.json`, receipt: { blocks } })

describe('checkBlockIds', () => {
  it('refuses a repeat that is a list or anything but an expression', () => {
    const page = (repeat: unknown) => ({ path: 'app/surfaces/home.receipt.json', receipt: { blocks: [{ id: 'list', type: 'container', repeat, children: [{ id: 'row', type: 'text', props: {} }] }] } })
    const listed = checkBlockIds(page([{ title: 'a' }, { title: 'b' }]))
    expect(listed.map((i) => i.code)).toEqual(['BLOCK_REPEAT_INVALID'])
    expect(listed[0]?.message).toContain('blocks[0].repeat is a list')
    expect(checkBlockIds(page(null)).map((i) => i.code)).toEqual(['BLOCK_REPEAT_INVALID'])
    expect(checkBlockIds(page('{{state.items}}'))).toEqual([])
  })

  it('warns on a block that repeats with no children: it is drawn once, with no item', () => {
    const leaf = (children?: unknown[]) => ({ path: 'app/surfaces/home.receipt.json', receipt: { blocks: [{ id: 'row', type: 'text', repeat: '{{state.files}}', props: { content: '{{item.name}}' }, ...(children ? { children } : {}) }] } })
    const issues = checkBlockIds(leaf())
    expect(issues.map((i) => `${i.severity} ${i.code}`)).toEqual(['warning BLOCK_REPEAT_INVALID'])
    expect(issues[0]?.message).toContain('blocks[0] repeats but has no children')
    expect(checkBlockIds(leaf([])).map((i) => i.code)).toEqual(['BLOCK_REPEAT_INVALID'])
    expect(checkBlockIds(leaf([{ id: 'n', type: 'text' }]))).toEqual([])
  })

  it('finds an id used twice on one page, nested and as written, naming both paths', () => {
    const issues = checkBlockIds(
      page('home', [
        { id: 'hero', type: 'section', children: [{ id: 'title', type: 'heading' }, { id: 'list', type: 'repeater', repeat: '{{rows}}', children: [{ id: 'row', type: 'text' }] }] },
        { id: 'title', type: 'text' },
        { type: 'text' },
        { type: 'text' },
        { id: '', type: 'text' },
      ])
    )
    expect(issues).toEqual([
      {
        severity: 'error',
        code: BLOCK_ID_DUPLICATE,
        path: 'app/surfaces/home.receipt.json',
        message: expect.stringContaining('block id "title" is used twice on this page, at blocks[0].children[0] and blocks[1]'),
      },
    ])
  })

  it('counts a repeat template once and ids on different pages apart', () => {
    expect(checkBlockIds(page('a', [{ id: 'list', type: 'repeater', repeat: '{{rows}}', children: [{ id: 'row', type: 'text' }] }]))).toEqual([])
    expect([...checkBlockIds(page('a', [{ id: 'x', type: 't' }])), ...checkBlockIds(page('b', [{ id: 'x', type: 't' }]))]).toEqual([])
  })
})

describe('checkBlockTypes', () => {
  it('reports each unknown type once, at the first page that places it, in type order', () => {
    const pages = [page('home', [{ type: 'zeta', children: [{ type: 'text' }] }]), page('about', [{ type: 'alpha' }, { type: 'zeta' }])]
    expect(blockTypeFirstUses(pages).map(([t, p]) => `${t}@${p.key}`)).toEqual(['alpha@about', 'text@home', 'zeta@home'])
    expect(checkBlockTypes(pages, (t) => t === 'text')).toEqual([
      { severity: 'error', code: UNKNOWN_BLOCK_TYPE, path: 'app/surfaces/about.receipt.json', message: 'page "about" places a block of type "alpha", which neither the app nor its pinned packs define' },
      { severity: 'error', code: UNKNOWN_BLOCK_TYPE, path: 'app/surfaces/home.receipt.json', message: 'page "home" places a block of type "zeta", which neither the app nor its pinned packs define (so do 1 other page: "about")' },
    ])
  })

  it('knows every name a block answers to, across the app and its packs', () => {
    const app = packFromRecord({ 'atoms/blocks/text/title/manifest.json': JSON.stringify({ id: 'text.title', name: 'headline' }) })
    const pack = packFromRecord({})
    const ref = (id: string, relPath: string): AtomRef => ({ kind: 'block', id, relPath, contentHash: '' }) as AtomRef
    const names = definedBlockTypes([
      { folder: app, atoms: [ref('text.title', 'atoms/blocks/text/title/component.tsx')] },
      { folder: pack, atoms: [ref('control.button', 'atoms/blocks/control/button/component.tsx'), { kind: 'capability', id: 'x', relPath: 'x', contentHash: '' } as AtomRef] },
    ])
    expect([...names].sort()).toEqual(['button', 'control.button', 'headline', 'text.title', 'title'])
  })
})

describe('checkAmbiguousBlockTypes', () => {
  it('refuses a type two blocks answer to by a short name, naming both, and accepts an exact one', async () => {
    const { checkAmbiguousBlockTypes, packFromRecord } = await import('../index.js')
    const folder = packFromRecord({
      'atoms/blocks/docs/panel/manifest.json': JSON.stringify({ name: 'docs-panel' }),
      'atoms/blocks/layout/panel/manifest.json': JSON.stringify({ name: 'Panel' }),
      'atoms/blocks/layout/sidebar/manifest.json': JSON.stringify({ name: 'sidebar' }),
      'atoms/blocks/docs/sidebar/manifest.json': JSON.stringify({ name: 'docs-sidebar' }),
    })
    const ref = (id: string, rel: string): AtomRef => ({ kind: 'block', id, relPath: rel })
    const sources = [
      { folder, atoms: [ref('docs.panel', 'atoms/blocks/docs/panel/manifest.json'), ref('docs.sidebar', 'atoms/blocks/docs/sidebar/manifest.json')] },
      { folder, atoms: [ref('layout.panel', 'atoms/blocks/layout/panel/manifest.json'), ref('layout.sidebar', 'atoms/blocks/layout/sidebar/manifest.json')] },
    ]
    const page = { key: 'home', path: 'app/surfaces/home.receipt.json', receipt: { blocks: [{ type: 'panel' }, { type: 'sidebar' }] } }
    const issues = checkAmbiguousBlockTypes([page], sources)
    expect(issues.map((i) => i.code)).toEqual(['BLOCK_TYPE_AMBIGUOUS'])
    expect(issues[0]?.message).toContain('"docs.panel" and "layout.panel"')
  })
})
