import { blockNodeMembers } from '@pwfabric/contracts/schemas'
import { describe, expect, it } from 'vitest'
import type { AtomRef } from '@pwfabric/contracts'
import {
  atomManifestPath,
  blockPropDescriptors,
  blockPropsCatalog,
  blockTypeNames,
  checkBlockProps,
  resolveBlockType,
  checkReceiptBlockProps,
  isBinding,
  nearestName,
  isTemplate,
  packFromRecord,
  type BlockPropsCatalog,
} from '../index.js'

const button = {
  id: 'control.button',
  kind: 'block',
  name: 'button',
  definition: {
    props: [
      { name: 'label', jsonSchema: { type: 'string' } },
      { name: 'size', jsonSchema: { type: 'string', enum: ['small', 'medium', 'large'] } },
      { name: 'href', jsonSchema: { oneOf: [{ type: 'string' }, { const: '' }] } },
      { name: 'disabled', jsonSchema: { type: 'boolean' } },
      { name: 'gap', jsonSchema: { type: 'number' } },
      { name: 'count', jsonSchema: { type: 'integer' } },
      { name: 'level', jsonSchema: { anyOf: [{ enum: [1, 2, 3] }, { type: 'string' }] } },
      { name: 'ratio', jsonSchema: { anyOf: [{ enum: ['16:9', '4:3'] }, { enum: ['1:1'] }] } },
      { name: 'items', jsonSchema: { type: 'array', items: { type: 'object' } } },
      { name: 'action', jsonSchema: { oneOf: [{ type: 'object', properties: { type: { const: 'refresh' } } }, { type: 'array' }] } },
      { name: 'free' },
      { name: 'nullable', jsonSchema: { type: ['string', 'null'] } },
      { name: 'both', jsonSchema: { allOf: [{ type: 'string' }, { enum: ['a', 'b'] }] } },
      { name: 'shape', jsonSchema: { type: 'object', const: { a: 1 } } },
      { name: 'whatever', jsonSchema: { description: 'anything' } },
      { name: 'code', bindable: false, jsonSchema: { type: 'string' } },
      { name: 'sample', bindable: false },
      { name: 'variant', bindable: false, jsonSchema: { enum: ['a', 'b'] } },
      { name: 'caption', bindable: true },
    ],
  },
}

const catalog: BlockPropsCatalog = new Map([
  ['button', { atomId: 'control.button', props: blockPropDescriptors(button) ?? [] }],
  ['section', { atomId: 'layout.section', props: [{ name: 'gap', jsonSchema: { type: 'number' } }] }],
])

const receipt = (blocks: unknown[]): unknown => ({ title: 'T', blocks })
const check = (props: Record<string, unknown>, type = 'button') =>
  checkReceiptBlockProps(receipt([{ id: 'b', type, props }]), catalog, 'app/surfaces/home.receipt.json')
const codes = (props: Record<string, unknown>): string[] => check(props).map((i) => i.code)

describe('checkReceiptBlockProps', () => {
  it('judges a breakpoint map value by value: the renderer resolves it for the breakpoint drawn at', () => {
    expect(codes({ size: { xs: 'small', md: 'large' } })).toEqual([])
    const issues = check({ size: { xs: 'small', md: 'huge' } })
    expect(issues.map((i) => i.code)).toEqual(['BLOCK_PROP_ENUM'])
    expect(issues[0]?.message).toContain('size.md')
  })

  it('accepts props that fit', () => {
    expect(
      check({
        label: 'Go',
        size: 'small',
        href: '',
        disabled: false,
        gap: 1.5,
        count: 3,
        level: 2,
        ratio: '1:1',
        items: [{ a: 1 }],
        action: { type: 'refresh' },
        free: { anything: true },
        nullable: null,
        both: 'a',
        shape: { a: 1 },
        whatever: 7,
      })
    ).toEqual([])
  })

  it('warns about a value outside an enum and names the allowed values', () => {
    const [issue] = check({ size: 'sm' })
    expect(issue).toMatchObject({ severity: 'warning', code: 'BLOCK_PROP_ENUM', path: 'app/surfaces/home.receipt.json' })
    expect(issue?.message).toContain('blocks[0] (button "b") sets size = "sm"')
    expect(issue?.message).toContain('"small", "medium", "large"')
  })

  it('warns about an enum miss inside anyOf, listing every branch', () => {
    const [issue] = check({ ratio: '16:5' })
    expect(issue?.code).toBe('BLOCK_PROP_ENUM')
    expect(issue?.message).toContain('"16:9", "4:3", "1:1"')
    expect(codes({ both: 'c' })).toEqual(['BLOCK_PROP_ENUM'])
    expect(codes({ shape: { a: 2 } })).toEqual(['BLOCK_PROP_ENUM'])
    expect(codes({ level: 4 })).toEqual(['BLOCK_PROP_ENUM'])
    expect(codes({ level: 4.5 })).toEqual(['BLOCK_PROP_ENUM'])
  })

  it('warns about a wrong JSON type', () => {
    expect(codes({ gap: '16' })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ count: 1.5 })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ disabled: 'yes' })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ items: {} })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ size: 3 })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ nullable: 1 })).toEqual(['BLOCK_PROP_TYPE'])
    expect(codes({ action: 'go' })).toEqual(['BLOCK_PROP_TYPE'])
    const [issue] = check({ gap: 1.5 }, 'section')
    expect(issue).toBeUndefined()
    expect(check({ label: 2.5 })[0]?.message).toContain('to a number (2.5); control.button expects string')
    expect(check({ label: 'x'.repeat(100) }).length).toBe(0)
    expect(check({ gap: 'x'.repeat(100) })[0]?.message).toContain('…')
  })

  it('warns about a value of the right type that breaks the rest of its shape, as the runtime reads it (BLOCK_PROP_SHAPE)', () => {
    // A member of a nested object: the runtime keeps the value as written.
    expect(codes({ action: { type: 'navigate' } })).toEqual(['BLOCK_PROP_SHAPE'])
    // An array item that is not an object.
    expect(codes({ items: [{}, 3] })).toEqual(['BLOCK_PROP_SHAPE'])
    const [issue] = check({ items: [{}, 3] })
    expect(issue?.message).toContain('items[1]')
    // A binding anywhere in the value is left to the runtime.
    expect(codes({ items: [{}, '{{row}}'] })).toEqual([])
    // Positive control: a fitting nested value draws nothing.
    expect(codes({ items: [{}, {}] })).toEqual([])
  })

  it('N-E4: names a member of an array item or a nested object the schema does not declare, with its path', () => {
    const table = {
      atomId: 'data.table',
      props: [
        {
          name: 'columns',
          jsonSchema: {
            type: 'array',
            items: {
              type: 'object',
              properties: { key: { type: 'string' }, header: { type: 'string' }, badgeColorMap: { type: 'object', additionalProperties: { type: 'string' } } },
              required: ['key'],
            },
          },
        },
        { name: 'empty', jsonSchema: { type: 'object', properties: { title: { type: 'string' }, action: { type: 'object', properties: { label: { type: 'string' } } } } } },
        { name: 'open', jsonSchema: { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: true } },
        { name: 'free', jsonSchema: { type: 'array', items: { type: 'object' } } },
        { name: 'either', jsonSchema: { oneOf: [{ type: 'object', properties: { to: { type: 'string' } } }, { type: 'string' }] } },
      ],
    }
    const tables: BlockPropsCatalog = new Map([['table', table]])
    const run = (props: Record<string, unknown>) =>
      checkReceiptBlockProps(receipt([{ id: 'hours', type: 'table', props }]), tables, 'app/surfaces/home.receipt.json')
    // The reported defect: `label` for `header` renders an empty header row.
    const [issue, ...rest] = run({ columns: [{ key: 'day', header: 'Day' }, { key: 'open', label: 'Open' }] })
    expect(rest).toEqual([])
    expect(issue).toMatchObject({ severity: 'warning', code: 'BLOCK_PROP_UNKNOWN', path: 'app/surfaces/home.receipt.json' })
    expect(issue?.message).toContain('blocks[0].props.columns[1].label (table "hours") sets "label", which data.table does not declare for columns[1]')
    expect(issue?.message).toContain('its members: key, header, badgeColorMap')
    // A misspelling is named.
    expect(run({ columns: [{ key: 'day', haeder: 'Day' }] })[0]?.message).toContain('did you mean "header"?')
    expect(nearestName('Header', ['key', 'header'])).toBe('header')
    expect(nearestName('label', ['key', 'header'])).toBeUndefined()
    // Nested objects, and objects inside objects.
    expect(run({ empty: { title: 'None', action: { text: 'Add' } } }).map((i) => i.message)).toEqual([
      expect.stringContaining('props.empty.action.text (table "hours") sets "text"'),
    ])
    // Open objects take any member: additionalProperties true or a schema, or no properties at all.
    expect(run({ open: { a: 'x', b: 1 }, free: [{ anything: 1 }], columns: [{ key: 'k', badgeColorMap: { paid: 'green' } }] })).toEqual([])
    // A branch is read by the value's type.
    expect(run({ either: { to: 'x', too: 'y' } }).map((i) => i.code)).toEqual(['BLOCK_PROP_UNKNOWN'])
    expect(run({ either: 'x' })).toEqual([])
    // Template values stay unchecked; the names around them are still read.
    expect(run({ columns: '{{state.columns}}' })).toEqual([])
    expect(run({ columns: [{ key: '{{k}}', header: '{{h}}' }, '{{extra}}'] })).toEqual([])
    expect(run({ columns: [{ key: '{{k}}', label: 'x' }] }).map((i) => i.code)).toEqual(['BLOCK_PROP_UNKNOWN'])
    // A closed object's unknown member is said once, by name (not again as a shape issue).
    const closed: BlockPropsCatalog = new Map([
      ['x', { atomId: 'a.x', props: [{ name: 'o', jsonSchema: { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false } }] }],
    ])
    expect(checkReceiptBlockProps(receipt([{ type: 'x', props: { o: { b: 1 } } }]), closed, 'p').map((i) => i.code)).toEqual(['BLOCK_PROP_UNKNOWN'])
  })

  it('warns about a prop the manifest does not declare', () => {
    const [issue] = check({ tone: 'loud', ghost: undefined })
    expect(issue?.code).toBe('BLOCK_PROP_UNKNOWN')
    expect(issue?.message).toContain('sets "tone", which control.button does not declare')
    expect(checkReceiptBlockProps(receipt([{ type: 'x', props: { a: 1 } }]), new Map([['x', { atomId: 'a.x', props: [] }]]), 'p')[0]?.message).toContain('its props: none')
  })

  it('skips bindings, whole or interpolated', () => {
    expect(check({ size: '{{state.size}}', gap: 'px {{ item.gap }}', count: '{{n}}' })).toEqual([])
    expect(isBinding('{{a}}')).toBe(true)
    expect(isBinding('a {{b}} c')).toBe(true)
    expect(isBinding('{a}')).toBe(false)
    expect(isBinding(3)).toBe(false)
  })

  it('warns about a template on a bindable: false prop, which renders as written', () => {
    const [issue, ...rest] = check({ code: 'x = {{state.x}}' })
    expect(rest).toEqual([])
    expect(issue).toMatchObject({ severity: 'warning', code: 'BLOCK_PROP_NOT_BINDABLE', path: 'app/surfaces/home.receipt.json' })
    expect(issue?.message).toBe(
      'blocks[0] (button "b") sets code to "x = {{state.x}}", but control.button declares code bindable: false; the {{…}} is not resolved and renders as written'
    )
  })

  it('finds a template nested in a bindable: false prop, and names where it is', () => {
    const [issue] = check({ sample: { lines: ['plain', { text: '{{ item.name }}' }] } })
    expect(issue?.code).toBe('BLOCK_PROP_NOT_BINDABLE')
    expect(issue?.message).toContain('sets sample.lines[1].text to "{{ item.name }}"')
    expect(check({ sample: [['{{a}}', '{{b}}']] })).toHaveLength(1)
  })

  it('leaves bindable props, literal values and non-templates alone', () => {
    expect(check({ caption: '{{a}}', label: '{{a}}', code: 'no braces', sample: { a: ['{a}', 3, null, true] } })).toEqual([])
    // Not a template for the runtime either: nothing between the braces, or a line break in an interpolation.
    expect(check({ code: '{{}}' })).toEqual([])
    expect(check({ code: 'a {{b\n}} c' })).toEqual([])
  })

  it('judges a bindable: false value as the literal it is', () => {
    expect(codes({ variant: '{{state.v}}' })).toEqual(['BLOCK_PROP_NOT_BINDABLE', 'BLOCK_PROP_ENUM'])
    expect(codes({ variant: 'a' })).toEqual([])
  })

  it('tells a template as the runtime does', () => {
    expect(isTemplate('{{a}}')).toBe(true)
    expect(isTemplate('a {{ b }} c')).toBe(true)
    expect(isTemplate('{{\n  a\n}}')).toBe(true)
    expect(isTemplate('{{}}')).toBe(false)
    expect(isTemplate('a {{b\n}} c')).toBe(false)
    expect(isTemplate('{a}')).toBe(false)
    expect(isTemplate(3)).toBe(false)
  })

  it('warns once per block about props set beside children that the block reads only without them (BLOCK_PROP_WITH_CHILDREN)', () => {
    const list: BlockPropsCatalog = new Map([
      [
        'repeater',
        {
          atomId: 'data.repeater',
          props: [
            { name: 'items', withChildren: false },
            { name: 'headingField', withChildren: false },
            { name: 'layout' },
            { name: 'gap', withChildren: true },
          ],
        },
      ],
    ])
    const row = { id: 'row', type: 'text', props: { content: '{{item.name}}' } }
    const both = { id: 'list', type: 'repeater', repeat: '{{state.rows}}', props: { headingField: 'name', items: '{{state.rows}}', layout: 'row', gap: 8 }, children: [row] }
    const issues = checkReceiptBlockProps(receipt([both]), list, 'app/surfaces/home.receipt.json')
    expect(issues).toEqual([
      {
        severity: 'warning',
        code: 'BLOCK_PROP_WITH_CHILDREN',
        path: 'app/surfaces/home.receipt.json',
        message:
          'blocks[0] (repeater "list") sets headingField, items beside its children; data.repeater reads them only when it has no children (withChildren: false), so they draw nothing: ' +
          'keep the children and remove these props, or remove the children (and "repeat") to use them',
      },
    ])
    // The same props with no children are the block's other mode; children with none of them are fine; an empty children list is no children.
    expect(checkReceiptBlockProps(receipt([{ ...both, children: undefined }]), list, 'r')).toEqual([])
    expect(checkReceiptBlockProps(receipt([{ ...both, children: [] }]), list, 'r')).toEqual([])
    expect(checkReceiptBlockProps(receipt([{ ...both, props: { layout: 'row', gap: 8 } }]), list, 'r')).toEqual([])
  })

  it('walks children and skips unknown types and nodes without props', () => {
    const issues = checkReceiptBlockProps(
      receipt([
        { type: 'mystery', props: { size: 'x' }, children: [{ id: 'c', type: 'button', props: { size: 'xl' } }] },
        { type: 'section' },
        'not a node',
        { type: 7, props: {} },
      ]),
      catalog,
      'r'
    )
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining('blocks[0].children[0] (button "c") sets size = "xl"')])
    expect(checkReceiptBlockProps({ blocks: 'no' }, catalog, 'r')).toEqual([])
    expect(checkReceiptBlockProps(null, catalog, 'r')).toEqual([])
  })
})

describe('blockPropDescriptors', () => {
  it('reads definition.props, else a top-level props, else nothing', () => {
    expect(blockPropDescriptors({ definition: { props: [{ name: 'a' }, { nope: 1 }, { name: '' }, null] } })).toEqual([{ name: 'a' }])
    expect(blockPropDescriptors({ props: [{ name: 'b' }] })).toEqual([{ name: 'b' }])
    expect(blockPropDescriptors({ definition: {} })).toBeUndefined()
    expect(blockPropDescriptors('x')).toBeUndefined()
  })
})

describe('blockTypeNames / atomManifestPath', () => {
  it('answers to the id, the manifest name and the short forms', () => {
    expect(blockTypeNames('control.button', { name: 'Button' })).toEqual(['control.button', 'Button', 'button'])
    expect(blockTypeNames('a.b.c')).toEqual(['a.b.c', 'b.c', 'c'])
    expect(blockTypeNames('solo', { name: '' })).toEqual(['solo'])
  })
  it('finds the manifest beside the entry', () => {
    expect(atomManifestPath({ relPath: 'atoms/blocks/control/button/component.tsx' })).toBe('atoms/blocks/control/button/manifest.json')
    expect(atomManifestPath({ relPath: 'atoms/x.json' })).toBe('atoms/x.json')
    expect(atomManifestPath({ relPath: 'component.tsx' })).toBe('manifest.json')
  })
})

describe('blockPropsCatalog + checkBlockProps', () => {
  const ref = (id: string, relPath: string): AtomRef => ({ kind: 'block', id, relPath })
  const manifest = (props: unknown[]): string => JSON.stringify({ definition: { props } })

  it('resolves the app first, then packs in order, and checks every receipt', () => {
    const app = packFromRecord({
      'atoms/blocks/custom/greeting/component.tsx': 'x',
      'atoms/blocks/custom/greeting/manifest.json': manifest([{ name: 'name', jsonSchema: { type: 'string' } }]),
      'app/surfaces/home.receipt.json': JSON.stringify(receipt([{ type: 'greeting', props: { name: 3 } }, { type: 'button', props: { size: 'sm' } }])),
      'app/surfaces/about.receipt.json': '﻿' + JSON.stringify(receipt([{ type: 'text', props: { tone: 1 } }])),
      'app/surfaces/broken.receipt.json': '{',
      'app/surfaces/nested/x.receipt.json': JSON.stringify(receipt([{ type: 'button', props: { size: 'sm' } }])),
      'app/layout.receipt.json': JSON.stringify(receipt([{ type: 'text', props: { shade: 1 } }, { type: 'pw:page' }])),
    })
    const foundation = packFromRecord({
      'atoms/blocks/control/button/component.tsx': 'x',
      'atoms/blocks/control/button/manifest.json': JSON.stringify(button),
      'atoms/blocks/text/text/component.tsx': 'x',
      'atoms/blocks/text/text/manifest.json': manifest([{ name: 'content' }]),
      'atoms/blocks/custom/greeting/component.tsx': 'x',
      'atoms/blocks/custom/greeting/manifest.json': manifest([{ name: 'name', jsonSchema: { type: 'number' } }]),
      'atoms/blocks/legacy/plain/component.tsx': 'x',
      'atoms/blocks/legacy/plain/manifest.json': '{ nope',
    })
    const other = packFromRecord({ 'atoms/blocks/x/button/manifest.json': manifest([]) })
    const catalog = blockPropsCatalog([
      { folder: app, atoms: [ref('custom.greeting', 'atoms/blocks/custom/greeting/component.tsx')] },
      {
        folder: foundation,
        atoms: [
          ref('control.button', 'atoms/blocks/control/button/component.tsx'),
          ref('text.text', 'atoms/blocks/text/text/component.tsx'),
          ref('custom.greeting', 'atoms/blocks/custom/greeting/component.tsx'),
          ref('legacy.plain', 'atoms/blocks/legacy/plain/component.tsx'),
          { kind: 'capability', id: 'capability.x', relPath: 'atoms/capabilities/x/manifest.json' },
        ],
      },
      { folder: other, atoms: [ref('x.button', 'atoms/blocks/x/button/component.tsx')] },
    ])
    expect(catalog.get('greeting')?.props[0]?.jsonSchema).toEqual({ type: 'string' })
    expect(catalog.get('button')?.atomId).toBe('control.button')
    expect(catalog.has('plain')).toBe(false)
    const issues = checkBlockProps(app, catalog)
    expect(issues.map((i) => [i.path, i.code])).toEqual([
      // The layout's blocks are judged like a page's (receipt §4).
      ['app/layout.receipt.json', 'BLOCK_PROP_UNKNOWN'],
      ['app/surfaces/about.receipt.json', 'BLOCK_PROP_UNKNOWN'],
      ['app/surfaces/home.receipt.json', 'BLOCK_PROP_TYPE'],
      ['app/surfaces/home.receipt.json', 'BLOCK_PROP_ENUM'],
      // A page in a subfolder is a page (pwapp-format, nested keys): judged too (5.3).
      ['app/surfaces/nested/x.receipt.json', 'BLOCK_PROP_ENUM'],
    ])
  })
})

describe('resolveBlockType — which block a receipt type names', () => {
  const b = (id: string, name?: string) => ({ atom: id, id, ...(name ? { manifest: { name } } : {}) })

  it("takes the block whose id or name is the type before any block's short name, wherever it comes in order", () => {
    // The app's docs.sidebar (name docs-sidebar) first; the pack's layout.sidebar is named sidebar.
    expect(resolveBlockType('sidebar', [b('docs.sidebar', 'docs-sidebar'), b('layout.sidebar', 'sidebar')])).toMatchObject({ id: 'layout.sidebar' })
    expect(resolveBlockType('docs-sidebar', [b('docs.sidebar', 'docs-sidebar'), b('layout.sidebar', 'sidebar')])).toMatchObject({ id: 'docs.sidebar' })
  })

  it('lets the first of two blocks of one exact name win, the other shadowed', () => {
    expect(resolveBlockType('button', [b('custom.button', 'button'), b('control.button', 'button')])).toMatchObject({ id: 'custom.button', shadowed: [{ id: 'control.button' }] })
  })

  it('takes a short name only when one block answers to it; two are ambiguous, never picked by order', () => {
    expect(resolveBlockType('panel', [b('layout.panel')])).toMatchObject({ id: 'layout.panel' })
    const hit = resolveBlockType('panel', [b('docs.panel', 'docs-panel'), b('layout.panel', 'Panel')])
    expect(hit && 'ambiguous' in hit ? hit.ambiguous.map((x) => x.id) : hit).toEqual(['docs.panel', 'layout.panel'])
    expect(resolveBlockType('nothing', [b('layout.panel')])).toBeUndefined()
  })
})

describe('bindableFrom: a prop the block acts on reads only the roots it names (BLOCK_PROP_BINDING_SOURCE)', () => {
  const catalog: BlockPropsCatalog = new Map([
    ['toast', { atomId: 'feedback.toast', props: [{ name: 'toasts', bindableFrom: ['state'] }, { name: 'message' }] }],
    ['table', { atomId: 'data.table', props: [{ name: 'rowActions', bindableFrom: [] }] }],
  ])
  const run = (type: string, props: Record<string, unknown>) =>
    checkReceiptBlockProps({ blocks: [{ id: 'b', type, props }] }, catalog, 'p').map((i) => [i.code, i.severity])
  it('a binding to page state passes; one to a source, the session or a param is an error', () => {
    expect(run('toast', { toasts: '{{state.toasts}}' })).toEqual([])
    expect(run('toast', { toasts: '{{inbox}}' })).toEqual([['BLOCK_PROP_BINDING_SOURCE', 'error']])
    expect(run('toast', { toasts: '{{concat(state.a, notices)}}' })).toEqual([['BLOCK_PROP_BINDING_SOURCE', 'error']])
    expect(run('toast', { toasts: [{ message: '{{params.m}}' }] })).toEqual([['BLOCK_PROP_BINDING_SOURCE', 'error']])
    // another prop of the block binds freely (positive control)
    expect(run('toast', { message: '{{inbox.title}}' })).toEqual([])
  })
  it('[]: words and literals only — the app\'s words pass, data does not', () => {
    expect(run('table', { rowActions: [{ id: 'e', label: "{{t('table.edit')}}", action: { type: 'navigate', url: '/edit/{id}' } }] })).toEqual([])
    expect(run('table', { rowActions: '{{state.actions}}' })).toEqual([['BLOCK_PROP_BINDING_SOURCE', 'error']])
    expect(run('table', { rowActions: '{{actionsFromApi}}' })).toEqual([['BLOCK_PROP_BINDING_SOURCE', 'error']])
  })
})

describe('BLOCK_STYLE_EXPRESSION: a {{…}} in a block style is never resolved', () => {
  const catalog: BlockPropsCatalog = new Map([['box', { atomId: 'layout.box', props: [{ name: 'label' }] }]])
  const run = (block: Record<string, unknown>) => checkReceiptBlockProps({ blocks: [block] }, catalog, 'p').map((i) => [i.code, i.severity])
  it('is an error at any depth of the style, also on a block of an unknown type and in children', () => {
    expect(run({ id: 'a', type: 'box', style: { color: '{{state.c}}' } })).toEqual([['BLOCK_STYLE_EXPRESSION', 'error']])
    expect(run({ id: 'a', type: 'box', style: { padding: { xs: '4px', md: '{{state.p}}' } } })).toEqual([['BLOCK_STYLE_EXPRESSION', 'error']])
    expect(run({ id: 'a', type: 'unknown', style: { width: 'calc({{x}}px)' } })).toEqual([['BLOCK_STYLE_EXPRESSION', 'error']])
    expect(run({ id: 'a', type: 'box', children: [{ id: 'b', type: 'box', style: { opacity: '{{o}}' } }] })).toEqual([['BLOCK_STYLE_EXPRESSION', 'error']])
  })
  it('a literal style says nothing (positive control)', () => {
    expect(run({ id: 'a', type: 'box', style: { color: 'var(--pw-color-primary)', padding: { xs: '4px', md: '8px' } } })).toEqual([])
  })
})

describe('BLOCK_KEY_UNKNOWN: a member a block node does not have', () => {
  const catalog: BlockPropsCatalog = new Map([['button', { atomId: 'control.button', props: [{ name: 'label' }] }]])
  const run = (block: Record<string, unknown>) => checkReceiptBlockProps({ blocks: [block] }, catalog, 'p').map((i) => [i.code, i.severity, i.message.includes('did you mean') ? 'hint' : ''])
  it('warns of `events` on a button, and of a near miss with the member it meant', () => {
    expect(run({ id: 'b', type: 'button', props: { label: 'Go' }, events: [{ on: 'click' }] })).toEqual([['BLOCK_KEY_UNKNOWN', 'warning', '']])
    expect(run({ id: 'b', type: 'button', props: { label: 'Go' }, visiblewhen: '{{x}}' })).toEqual([['BLOCK_KEY_UNKNOWN', 'warning', 'hint']])
  })
  it('repeatEmpty and repeatLoading are members: an empty or loading state is not flagged', () => {
    expect(run({ id: 'l', type: 'button', props: { label: 'Go' }, repeat: '{{rows}}', repeatEmpty: [{ id: 'e', type: 'button', props: { label: 'None' } }], repeatLoading: { when: '{{__loading.rows}}', blocks: [{ id: 's', type: 'button', props: { label: '…' } }] } })).toEqual([])
  })
  it('every member of the contracts block node is accepted (the list is the schema, not a copy)', () => {
    const node: Record<string, unknown> = { type: 'button', props: { label: 'Go' } }
    for (const m of blockNodeMembers()) if (!(m in node)) node[m] = undefined
    expect(checkReceiptBlockProps({ blocks: [node] }, catalog, 'p').filter((i) => i.code === 'BLOCK_KEY_UNKNOWN')).toEqual([])
  })
  it('loadingWhen and errorWhen are carried, not read (receipt §2): a note pointing to props, not "unknown"', () => {
    expect(run({ id: 'b', type: 'button', props: { label: 'Go' }, loadingWhen: '{{x}}', errorWhen: '{{y}}' })).toEqual([['BLOCK_KEY_NOT_READ', 'info', ''], ['BLOCK_KEY_NOT_READ', 'info', '']])
  })
  it('the members of a block node pass (positive control)', () => {
    expect(run({ id: 'b', type: 'button', props: { label: 'Go' }, style: { color: 'red' }, layout: { hideOn: ['xs'] }, visibleWhen: '{{x}}', chrome: true, states: { hover: { color: 'blue' } } })).toEqual([])
  })
})

describe('style order and display none act on the wrapper (5.3): no finding', () => {
  const catalog: BlockPropsCatalog = new Map([['text', { atomId: 'text.text', props: [{ name: 'content' }] }]])
  const run = (block: Record<string, unknown>) => checkReceiptBlockProps({ blocks: [block] }, catalog, 'p').map((i) => i.code)
  it('style.order and style.display none (flat or per breakpoint) say nothing', () => {
    expect(run({ id: 't', type: 'text', style: { order: { xs: -1 } } })).toEqual([])
    expect(run({ id: 't', type: 'text', style: { display: { xs: 'none', md: 'block' } } })).toEqual([])
    expect(run({ id: 't', type: 'text', style: { display: 'none' } })).toEqual([])
  })
  it('another display and layout.order say nothing (positive control)', () => {
    expect(run({ id: 't', type: 'text', style: { display: 'flex' }, layout: { order: { xs: -1 } } })).toEqual([])
  })
})

describe('MAP_EXPRESSION_COMPUTED: map takes an expression written in the page only', () => {
  it('computedMapCalls counts what the runtime refuses (the same cases as its parser)', async () => {
    const { computedMapCalls } = await import('../index.js')
    expect(computedMapCalls("map(rows, 'item.x')")).toBe(0)
    expect(computedMapCalls('map(rows, state.f)')).toBe(1)
    expect(computedMapCalls("sum(map(rows, concat('item.', state.f)))")).toBe(1)
    expect(computedMapCalls("map(rows, 'item.x * r', { r: state.r })")).toBe(0)
    expect(computedMapCalls("map(rows, 'item.' + state.f)")).toBe(1)
    expect(computedMapCalls("map(filter(rows, 'a', 'eq', 1), \"item.x, y\")")).toBe(0)
    expect(computedMapCalls("pluck(rows, state.f)")).toBe(0)
    expect(computedMapCalls("rows.map(x)")).toBe(0)
  })
  it('is an error on a placed block', () => {
    const catalog: BlockPropsCatalog = new Map([['text', { atomId: 'text.text', props: [{ name: 'content' }] }]])
    const run = (block: Record<string, unknown>) => checkReceiptBlockProps({ blocks: [block] }, catalog, 'p').map((i) => [i.code, i.severity])
    expect(run({ id: 't', type: 'text', props: { content: '{{sum(map(rows, state.f))}}' } })).toEqual([['MAP_EXPRESSION_COMPUTED', 'error']])
    expect(run({ id: 't', type: 'text', props: { content: "{{sum(map(rows, 'item.x * r', { r: state.r }))}}" } })).toEqual([])
  })
})

describe('BLOCK_PROP_SHAPE: a value holding a binding is checked in its written parts (5.3)', () => {
  const catalog: BlockPropsCatalog = new Map([
    ['card', { atomId: 'content.card', props: [{ name: 'spec', jsonSchema: { type: 'object', properties: { size: { type: 'number' }, title: { type: 'string' } } } }] }],
  ])
  const run = (spec: unknown) => checkReceiptBlockProps({ blocks: [{ id: 'c', type: 'card', props: { spec } }] }, catalog, 'p').map((i) => [i.code, i.message.includes('size') ? 'size' : 'other'])
  it('a wrong written member beside a binding is reported; the bound one is not judged', () => {
    expect(run({ size: 'big', title: '{{state.t}}' })).toEqual([['BLOCK_PROP_SHAPE', 'size']])
    expect(run({ size: '{{state.n}}', title: 'Hi' })).toEqual([])
    expect(run('{{state.spec}}')).toEqual([])
  })
})
