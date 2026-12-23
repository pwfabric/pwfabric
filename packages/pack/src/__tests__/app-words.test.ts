import { describe, expect, it } from 'vitest'
import {
  BLOCK_DEFAULT_COPY,
  ERROR_BOUND_AS_TEXT,
  blockMessagesOf,
  blockPropDescriptors,
  checkDefaultCopy,
  checkReceiptDefaultCopy,
  checkReceiptErrorsAsText,
  packFromRecord,
  placedBlockWords,
  type BlockPropsCatalog,
  type BlockSource,
} from '../index.js'

const copyButton = {
  id: 'control.copy-button',
  kind: 'block',
  definition: {
    props: [
      { name: 'value', jsonSchema: { type: 'string', default: '' } },
      { name: 'label', copy: true, default: 'Copy', jsonSchema: { type: 'string', default: 'Copy' } },
      { name: 'copiedLabel', copy: true, jsonSchema: { type: 'string', default: 'Copied' } },
      { name: 'hint', copy: true, jsonSchema: { type: 'string', default: '' } },
      { name: 'size', default: 'md', jsonSchema: { type: 'string', enum: ['sm', 'md'] } },
    ],
  },
}
const text = { id: 'text.text', kind: 'block', definition: { props: [{ name: 'text' }, { name: 'visibleWhen' }, { name: 'muted', jsonSchema: { type: 'boolean' } }] } }

const catalog: BlockPropsCatalog = new Map([
  ['copy-button', { atomId: 'control.copy-button', props: blockPropDescriptors(copyButton) ?? [] }],
  ['text', { atomId: 'text.text', props: blockPropDescriptors(text) ?? [] }],
])
const PATH = 'app/surfaces/home.receipt.json'

describe('BLOCK_DEFAULT_COPY', () => {
  it('warns for each copy prop with a non-empty default that the receipt leaves unset', () => {
    const issues = checkReceiptDefaultCopy({ blocks: [{ id: 'c', type: 'copy-button', props: { value: 'x' } }] }, catalog, PATH)
    expect(issues.map((i) => [i.code, i.severity])).toEqual([
      [BLOCK_DEFAULT_COPY, 'warning'],
      [BLOCK_DEFAULT_COPY, 'warning'],
    ])
    expect(issues[0]?.message).toContain('label')
    expect(issues[0]?.message).toContain('"Copy"')
    expect(issues[1]?.message).toContain('"Copied"')
  })

  it('is quiet when the receipt sets the prop, the default is empty, or the prop is not copy', () => {
    const set = { blocks: [{ id: 'c', type: 'copy-button', props: { label: 'Kopyala', copiedLabel: '{{t}}' } }] }
    expect(checkReceiptDefaultCopy(set, catalog, PATH)).toEqual([])
  })

  it('finds nested blocks, and reads every receipt of an app', () => {
    const receipt = { blocks: [{ id: 's', type: 'stack', children: [{ id: 'c', type: 'copy-button', props: { label: 'L' } }] }] }
    const app = packFromRecord({ [PATH]: JSON.stringify(receipt), 'app/surfaces/x.json': '{}' })
    const issues = checkDefaultCopy(app, catalog)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain('blocks[0].children[0] (copy-button "c")')
  })
})

describe('ERROR_BOUND_AS_TEXT', () => {
  const page = (props: Record<string, unknown>, extra: Record<string, unknown> = {}): unknown => ({
    blocks: [{ id: 't', type: 'text', props }],
    ...extra,
  })
  const codes = (receipt: unknown): string[] => checkReceiptErrorsAsText(receipt, catalog, PATH).map((i) => i.code)

  it('warns when __errors.<id> is shown, whole or interpolated', () => {
    expect(codes(page({ text: '{{__errors.orders}}' }))).toEqual([ERROR_BOUND_AS_TEXT])
    expect(codes(page({ text: 'Failed: {{ __errors.orders }}' }))).toEqual([ERROR_BOUND_AS_TEXT])
    expect(codes(page({ items: [{ label: '{{__errors.orders}}' }] }))).toEqual([ERROR_BOUND_AS_TEXT])
  })

  it('warns when the state key of a statusKeys.reason or .detail is shown', () => {
    const caps = {
      capabilities: [{ config: { formBindings: [{ formId: 'f', statusKeys: { reason: 'why', detail: 'dev', error: 'failed' } }] } }],
    }
    expect(codes(page({ text: '{{state.why}}' }, caps))).toEqual([ERROR_BOUND_AS_TEXT])
    expect(codes(page({ text: '{{state.dev}}' }, caps))).toEqual([ERROR_BOUND_AS_TEXT])
    expect(codes(page({ text: '{{state.failed}}' }, caps))).toEqual([])
    expect(codes(page({ text: '{{state.why}}' }))).toEqual([])
  })

  it('is quiet when the code is branched on', () => {
    expect(codes(page({ visibleWhen: '{{__errors.orders}}', text: 'Could not load.' }))).toEqual([])
    expect(codes(page({ muted: '{{__errors.orders}}' }))).toEqual([])
    expect(codes(page({ text: "{{__errors.orders == 'forbidden' ? 'No access' : 'Try again'}}" }))).toEqual([])
    expect(codes(page({ text: '{{!__errors.orders}}' }))).toEqual([])
    expect(codes(page({ text: '{{__errorCodes.orders}}' }))).toEqual([])
  })
})

describe('the words placed blocks read of their own', () => {
  const navbar = { definition: { props: [{ name: 'links' }], messages: [{ id: 'ui.menu.open' }, { id: 'ui.menu.close' }, { id: 'ui.nav.main', prop: 'navLabel' }] } }
  const sources = (receipts: Record<string, unknown>): BlockSource[] => [
    {
      folder: packFromRecord(Object.fromEntries(Object.entries(receipts).map(([p, r]) => [p, JSON.stringify(r)]))),
      atoms: [],
    },
    {
      folder: packFromRecord({ 'atoms/blocks/layout/navbar/manifest.json': JSON.stringify(navbar), 'atoms/blocks/text/title/manifest.json': '{"definition":{"props":[]}}' }),
      atoms: [
        { kind: 'block', id: 'layout.navbar', relPath: 'atoms/blocks/layout/navbar/component.tsx' },
        { kind: 'block', id: 'text.title', relPath: 'atoms/blocks/text/title/component.tsx' },
      ],
      label: '.pwf/packs/foundation',
    },
  ]

  it('reads the declaration of a block manifest', () => {
    expect(blockMessagesOf(navbar)).toEqual([{ id: 'ui.menu.open' }, { id: 'ui.menu.close' }, { id: 'ui.nav.main', prop: 'navLabel' }])
    expect(blockMessagesOf({ definition: { messages: [{ id: 'nope' }, 'ui.x', { id: 'ui.ok', prop: 3 }] } })).toEqual([{ id: 'ui.ok' }])
    expect(blockMessagesOf({})).toEqual([])
  })

  it('lists each word a placed block reads, in pages and in the layout, unless the receipt sets the prop that replaces it', () => {
    const words = placedBlockWords(
      sources({
        'app/layout.receipt.json': { blocks: [{ id: 'bar', type: 'navbar', props: {} }, { id: 'slot', type: 'page' }] },
        'app/surfaces/home.receipt.json': { blocks: [{ id: 's', type: 'stack', children: [{ id: 'nav2', type: 'layout.navbar', props: { navLabel: 'Main' } }, { id: 't', type: 'title' }] }] },
      })
    )
    expect(words.map((w) => [w.id, w.path, w.atomId])).toEqual([
      ['ui.menu.open', 'app/layout.receipt.json', 'layout.navbar'],
      ['ui.menu.close', 'app/layout.receipt.json', 'layout.navbar'],
      ['ui.nav.main', 'app/layout.receipt.json', 'layout.navbar'],
      ['ui.menu.open', 'app/surfaces/home.receipt.json', 'layout.navbar'],
      ['ui.menu.close', 'app/surfaces/home.receipt.json', 'layout.navbar'],
    ])
    expect(words[0]?.block).toBe('blocks[0] (navbar "bar")')
  })

  it('reads a word declared under a prop only while that prop, or its default, is set', () => {
    const code = {
      definition: {
        props: [{ name: 'copyButton', jsonSchema: { type: 'boolean', default: false } }, { name: 'closable', default: true }],
        messages: [{ id: 'ui.copy', prop: 'copyLabel', when: 'copyButton' }, { id: 'ui.close', when: 'closable' }],
      },
    }
    expect(blockMessagesOf(code)).toEqual([{ id: 'ui.copy', prop: 'copyLabel', when: 'copyButton' }, { id: 'ui.close', when: 'closable' }])
    const from = (blocks: unknown[]): string[] =>
      placedBlockWords([
        { folder: packFromRecord({ 'app/surfaces/home.receipt.json': JSON.stringify({ blocks }) }), atoms: [] },
        { folder: packFromRecord({ 'atoms/blocks/text/code/manifest.json': JSON.stringify(code) }), atoms: [{ kind: 'block', id: 'text.code', relPath: 'atoms/blocks/text/code/component.tsx' }] },
      ]).map((w) => w.id)
    expect(from([{ id: 'a', type: 'code', props: {} }])).toEqual(['ui.close'])
    expect(from([{ id: 'a', type: 'code', props: { copyButton: true, closable: false } }])).toEqual(['ui.copy'])
    expect(from([{ id: 'a', type: 'code', props: { copyButton: '{{state.copy}}', copyLabel: 'Kopyala' } }])).toEqual(['ui.close'])
  })

  it('reads a word under `is` while the prop has one of the values, and one with `unless` while that prop is not set', () => {
    const input = {
      definition: {
        props: [{ name: 'type', default: 'text' }, { name: 'min' }, { name: 'labelledBy' }],
        messages: [
          { id: 'ui.email', when: 'type', is: ['email'] },
          { id: 'ui.text', when: 'type', is: ['text', 'search'] },
          { id: 'ui.min', when: 'min' },
          { id: 'ui.min', when: 'min', is: [0] },
          { id: 'ui.name', prop: 'label', unless: 'labelledBy' },
        ],
      },
    }
    expect(blockMessagesOf(input)[0]).toEqual({ id: 'ui.email', when: 'type', is: ['email'] })
    expect(blockMessagesOf({ definition: { messages: [{ id: 'ui.a', is: ['x'] }, { id: 'ui.b', when: 'w', is: 'x' }, { id: 'ui.c', unless: 4 }] } })).toEqual([{ id: 'ui.a' }, { id: 'ui.b', when: 'w' }, { id: 'ui.c' }])
    const from = (props: Record<string, unknown>): string[] =>
      placedBlockWords([
        { folder: packFromRecord({ 'app/surfaces/home.receipt.json': JSON.stringify({ blocks: [{ id: 'a', type: 'input', props }] }) }), atoms: [] },
        { folder: packFromRecord({ 'atoms/blocks/form/input/manifest.json': JSON.stringify(input) }), atoms: [{ kind: 'block', id: 'form.input', relPath: 'atoms/blocks/form/input/component.tsx' }] },
      ]).map((w) => w.id)
    expect(from({})).toEqual(['ui.text', 'ui.name'])
    expect(from({ type: 'email', labelledBy: 'title' })).toEqual(['ui.email'])
    expect(from({ type: 'number', min: 0, label: 'Age' })).toEqual(['ui.min'])
    expect(from({ type: 'number', min: 5, label: 'Age' })).toEqual(['ui.min'])
    // A binding may resolve to any of the values; a breakpoint map has one per breakpoint.
    expect(from({ type: '{{state.kind}}', label: 'x' })).toEqual(['ui.email', 'ui.text'])
    expect(from({ type: { xs: 'number', md: 'email' }, label: 'x' })).toEqual(['ui.email'])
  })

  it('reads a word under `includes` while the list prop holds one of the values (a toolbar asks for the link words only with its link tool)', () => {
    const editor = {
      definition: {
        props: [{ name: 'tools', default: ['bold', 'italic'] }],
        messages: [
          { id: 'ui.editor.link', when: 'tools', includes: ['link'] },
          { id: 'ui.editor.heading', when: 'tools', includes: ['h2', 'h3'] },
          { id: 'ui.editor.bold', when: 'tools', includes: ['bold'] },
        ],
      },
    }
    expect(blockMessagesOf(editor)[0]).toEqual({ id: 'ui.editor.link', when: 'tools', includes: ['link'] })
    expect(blockMessagesOf({ definition: { messages: [{ id: 'ui.a', includes: ['x'] }] } })).toEqual([{ id: 'ui.a' }])
    const from = (props: Record<string, unknown>): string[] =>
      placedBlockWords([
        { folder: packFromRecord({ 'app/surfaces/home.receipt.json': JSON.stringify({ blocks: [{ id: 'a', type: 'editor', props }] }) }), atoms: [] },
        { folder: packFromRecord({ 'atoms/blocks/form/editor/manifest.json': JSON.stringify(editor) }), atoms: [{ kind: 'block', id: 'form.editor', relPath: 'atoms/blocks/form/editor/component.tsx' }] },
      ]).map((w) => w.id)
    expect(from({})).toEqual(['ui.editor.bold'])
    expect(from({ tools: ['bold', 'link'] })).toEqual(['ui.editor.link', 'ui.editor.bold'])
    expect(from({ tools: ['h3'] })).toEqual(['ui.editor.heading'])
    // `is` never matched a list: the list is not one of the values (unchanged)
    expect(from({ tools: [] })).toEqual([])
    // a binding may hold any of them
    expect(from({ tools: '{{state.tools}}' })).toEqual(['ui.editor.link', 'ui.editor.heading', 'ui.editor.bold'])
    expect(from({ tools: ['bold', '{{state.extra}}'] })).toEqual(['ui.editor.link', 'ui.editor.heading', 'ui.editor.bold'])
  })

  it('a word under a prop the host injects (the runner’s account) is read whatever the receipt says', () => {
    const bar = { definition: { props: [{ name: 'account' }], messages: [{ id: 'ui.account.menu', when: 'account' }] } }
    const src = (blocks: unknown[]): BlockSource[] => [
      { folder: packFromRecord({ 'app/layout.receipt.json': JSON.stringify({ blocks }) }), atoms: [] },
      { folder: packFromRecord({ 'atoms/blocks/layout/navbar/manifest.json': JSON.stringify(bar) }), atoms: [{ kind: 'block', id: 'layout.navbar', relPath: 'atoms/blocks/layout/navbar/component.tsx' }] },
    ]
    const placed = [{ id: 'bar', type: 'navbar', props: {} }]
    expect(placedBlockWords(src(placed)).map((w) => w.id)).toEqual([])
    expect(placedBlockWords(src(placed), (type) => (type === 'navbar' ? ['account'] : [])).map((w) => w.id)).toEqual(['ui.account.menu'])
    expect(placedBlockWords(src(placed), (type) => (type === 'app-rail' ? ['account'] : [])).map((w) => w.id)).toEqual([])
  })

  it('a block on a page in a subfolder needs its words too (5.3: work/rope-warehouse was skipped)', () => {
    const cmp = { definition: { props: [], messages: [{ id: 'ui.compare.handle' }] } }
    const src: BlockSource[] = [
      { folder: packFromRecord({ 'app/surfaces/work/rope-warehouse.receipt.json': JSON.stringify({ blocks: [{ id: 'c', type: 'image-compare', props: {} }] }) }), atoms: [] },
      { folder: packFromRecord({ 'atoms/blocks/media/image-compare/manifest.json': JSON.stringify(cmp) }), atoms: [{ kind: 'block', id: 'media.image-compare', relPath: 'atoms/blocks/media/image-compare/component.tsx' }] },
    ]
    expect(placedBlockWords(src).map((w) => w.id)).toEqual(['ui.compare.handle'])
  })

  it('reads nothing when no placed block declares a word', () => {
    expect(placedBlockWords(sources({ 'app/surfaces/home.receipt.json': { blocks: [{ id: 't', type: 'title' }] } }))).toEqual([])
    expect(placedBlockWords([])).toEqual([])
  })
})
