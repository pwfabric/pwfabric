import { describe, expect, it } from 'vitest'
import { checkEditedFile, diffJson, editPolicyProblems, siteEditableShape } from '../../fabric/edit-policy.js'
import type { EditPolicy } from '../../fabric/edit-policy.js'

const manifest = [
  { blockType: 'content-list', definition: { props: [{ name: 'maxItems', jsonSchema: { type: 'integer', minimum: 1, maximum: 20 }, siteEditable: { maximum: 8 } }, { name: 'items', jsonSchema: { type: 'array' } }] } },
  { blockType: 'shell-panel', definition: { props: [{ name: 'title', jsonSchema: { type: 'string' }, siteEditable: true }] } },
]
const policy: EditPolicy = {
  version: 1,
  source: { url: 'https://example.test/{file}' },
  files: {
    'appearance.json': { paths: { 'theme.colors.primary': { format: 'color' }, 'theme.typography.headingFontFamily': { font: true }, 'theme.border.radius': { format: 'length' } } },
    'surfaces/home.receipt.json': { blocks: { siteEditable: true, removable: ['ev-panel'], reorderable: ['mid'] } },
    'messages/fr.json': { paths: { '**': { text: true } } },
  },
}
const appearance = { theme: { colors: { primary: '#002046', accent: '#006A63' }, typography: { headingFontFamily: 'Manrope, sans-serif' }, border: { radius: '4px' } } }
const home = () => ({
  id: 'home',
  capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'news', query: { filter: { a: 1 }, pagination: { limit: 6 } } }] } }],
  blocks: [{ id: 'mid', type: 'grid', children: [
    { id: 'news-panel', type: 'shell-panel', props: { title: 'News' }, children: [{ id: 'news', type: 'content-list', props: { items: '{{news}}', maxItems: 6 } }] },
    { id: 'ev-panel', type: 'shell-panel', props: { title: 'Events' } },
  ] }],
})
const check = (file: string, bundled: unknown, edited: unknown) => checkEditedFile({ file, bundled, edited, policy, manifest, fonts: ['Manrope', 'Plus Jakarta Sans'] })

describe('edit policy', () => {
  it('accepts an untouched copy and allowed theme edits', () => {
    expect(check('appearance.json', appearance, appearance).ok).toBe(true)
    const e = structuredClone(appearance)
    e.theme.colors.primary = '#14532D'
    e.theme.typography.headingFontFamily = '"Plus Jakarta Sans", sans-serif'
    expect(check('appearance.json', appearance, e).ok).toBe(true)
  })
  it('refuses bad colours, unknown fonts, locked and unlisted paths', () => {
    const bad = (mut: (e: typeof appearance) => void) => { const e = structuredClone(appearance); mut(e); return check('appearance.json', appearance, e) }
    expect(bad((e) => { e.theme.colors.primary = 'red; background:url(x)' }).ok).toBe(false)
    expect(bad((e) => { e.theme.typography.headingFontFamily = 'Comic Sans' }).reasons[0]).toMatch(/not one the package declares/)
    expect(bad((e) => { e.theme.colors.accent = '#111111' }).reasons[0]).toMatch(/locked/)
    expect(bad((e) => { (e as Record<string, unknown>)['extra'] = 1 }).ok).toBe(false)
  })
  it('lets siteEditable props change within their narrowed shape, nothing else', () => {
    const e = home()
    e.blocks[0]!.children![0]!.children![0]!.props!['maxItems'] = 4
    e.blocks[0]!.children![0]!.props!['title'] = 'News'
    expect(check('surfaces/home.receipt.json', home(), e).ok).toBe(true)
    e.blocks[0]!.children![0]!.children![0]!.props!['maxItems'] = 12 // narrowed to 8
    expect(check('surfaces/home.receipt.json', home(), e).ok).toBe(false)
    const f = home()
    f.blocks[0]!.children![0]!.children![0]!.props!['items'] = '{{other}}' // not siteEditable
    expect(check('surfaces/home.receipt.json', home(), f).ok).toBe(false)
  })
  it('refuses a data-source filter, a changed block type, and markup in text', () => {
    const f = home()
    ;(f.capabilities[0]!.config.dataSources[0]!.query.filter as { a: number }).a = 2
    const v = check('surfaces/home.receipt.json', home(), f)
    expect(v.ok).toBe(false)
    expect(v.reasons[0]).toMatch(/locked/)
    const t = home()
    t.blocks[0]!.children![1]!.type = 'button'
    expect(check('surfaces/home.receipt.json', home(), t).ok).toBe(false)
    const m = home()
    m.blocks[0]!.children![0]!.props!['title'] = '<img src=x onerror=1>'
    expect(check('surfaces/home.receipt.json', home(), m).ok).toBe(false)
  })
  it('removes only removable blocks and re-orders only under reorderable containers', () => {
    const r = home(); r.blocks[0]!.children!.splice(1, 1)
    expect(check('surfaces/home.receipt.json', home(), r).ok).toBe(true)
    const n = home(); n.blocks[0]!.children!.splice(0, 1)
    expect(check('surfaces/home.receipt.json', home(), n).ok).toBe(false)
    const o = home(); o.blocks[0]!.children!.reverse()
    expect(check('surfaces/home.receipt.json', home(), o).ok).toBe(true)
    const p = home(); p.blocks[0]!.children!.push({ id: 'x', type: 'button' })
    expect(check('surfaces/home.receipt.json', home(), p).ok).toBe(false)
  })
  it('messages: existing keys, plain text only', () => {
    const b = { 'l.a': 'Hello', b: 'World' }
    expect(check('messages/fr.json', b, { 'l.a': 'Bonjour', b: 'Monde' }).ok).toBe(true)
    expect(check('messages/fr.json', b, { 'l.a': 'x', b: 'y', c: 'new' }).ok).toBe(false)
    expect(check('messages/fr.json', b, { 'l.a': '<b>x</b>', b: 'y' }).ok).toBe(false)
  })
  it('refuses unlisted files, non-objects, and a policy that unlocks a locked segment', () => {
    expect(check('navigation.json', {}, {}).ok).toBe(false)
    expect(check('appearance.json', appearance, 'x').ok).toBe(false)
    expect(editPolicyProblems({ version: 1, source: { url: 'https://x/{file}' }, files: { 'a.json': { paths: { 'blocks.*.query': { text: true } } } } })[0]).toMatch(/never editable/)
    expect(editPolicyProblems(policy)).toEqual([])
  })
  it('diffs arrays by id and exposes the siteEditable shape', () => {
    expect(diffJson(home(), home())).toEqual([])
    expect(siteEditableShape(manifest[0], 'maxItems')).toMatchObject({ maximum: 8, minimum: 1 })
    expect(siteEditableShape(manifest[0], 'items')).toBeUndefined()
  })
})
