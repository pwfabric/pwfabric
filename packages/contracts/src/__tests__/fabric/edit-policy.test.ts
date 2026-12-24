import { describe, expect, it } from 'vitest'
import { EDIT_LOCKED_SEGMENTS, checkEditValue, checkEditedFile, editedValueProblem, diffJson, editPolicyProblems, isEditableAppFile, siteEditableShape } from '../../fabric/edit-policy.js'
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

describe('edit policy — files that carry trust are never editable', () => {
  const SECURITY_FILES = ['auth.json', 'connections.json', 'project.json', 'pwpack.json', 'engines.json', 'engines/shop.json', 'connectors/shop.json', 'definitions/auth.json', 'definitions/edit-policy.json', 'edit-policy.json', 'session.json']

  it('allows only appearance, navigation, the layout and page receipts, and messages', () => {
    for (const ok of ['appearance.json', 'navigation.json', 'layout.receipt.json', 'surfaces/home.receipt.json', 'surfaces/docs/intro.receipt.json', 'messages/fr.json']) expect(isEditableAppFile(ok)).toBe(true)
    for (const no of [...SECURITY_FILES, '../auth.json', 'surfaces/../auth.json', 'surfaces\\home.receipt.json', 'surfaces/home.json', 'messages/nested/fr.json']) expect(isEditableAppFile(no)).toBe(false)
  })

  it('refuses an edited auth.json or connections.json (and every other trust file) even when a policy lists it', () => {
    for (const file of SECURITY_FILES) {
      const open: EditPolicy = { version: 1, source: { url: 'https://example.test/{file}' }, files: { [file]: { paths: { '**': { text: true } } } } }
      const v = checkEditedFile({ file, bundled: { a: 'x' }, edited: { a: 'y' }, policy: open, manifest, fonts: [] })
      expect(v.ok, file).toBe(false)
      expect(v.reasons[0]).toMatch(/never editable/)
    }
    const auth = checkEditedFile({ file: 'auth.json', bundled: { methods: ['password'] }, edited: { methods: [] }, policy, manifest, fonts: [] })
    expect(auth.ok).toBe(false)
  })

  it('refuses a policy that names one', () => {
    for (const file of SECURITY_FILES) {
      const problems = editPolicyProblems({ version: 1, source: { url: 'https://x/{file}' }, files: { [file]: { paths: { 'a.b': { text: true } } } } })
      expect(problems.some((p) => /never editable from a library/.test(p)), file).toBe(true)
    }
  })

  it.each(['tokenUrl', 'authorizeUrl', 'jwksUri', 'issuer', 'loginUrl', 'registerUrl', 'logoutUrl', 'sessionUrl', 'startUrl', 'gatewaySessionUrl', 'gatewayLogoutUrl', 'apiBase', 'resource', 'scopes', 'doorScope', 'host', 'engine', 'clientId', 'redirectUri', 'providers', 'userinfoUrl', 'emailLookup', 'authorizeParams', 'clientType', 'clientAuth', 'scopeSeparator', 'pkce', 'endSession'])(
    'locks the segment %s: a policy cannot open it and an edit under it is refused',
    (seg) => {
      expect(EDIT_LOCKED_SEGMENTS).toContain(seg)
      const problems = editPolicyProblems({ version: 1, source: { url: 'https://x/{file}' }, files: { 'appearance.json': { paths: { [`theme.${seg}`]: { text: true } } } } })
      expect(problems.some((p) => /never editable/.test(p))).toBe(true)
      const open: EditPolicy = { version: 1, source: { url: 'https://example.test/{file}' }, files: { 'appearance.json': { paths: { '**': { text: true } } } } }
      const v = checkEditedFile({ file: 'appearance.json', bundled: { theme: { [seg]: 'a' } }, edited: { theme: { [seg]: 'b' } }, policy: open, manifest, fonts: [] })
      expect(v.ok).toBe(false)
      expect(v.reasons[0]).toMatch(/locked/)
    }
  )
})

describe('an edited value is checked at every depth', () => {
  it('refuses a binding, markup or a locked key inside an array or object, and a value that is too deep or large', () => {
    expect(editedValueProblem('plain')).toBeUndefined()
    expect(editedValueProblem([{ title: 'ok', n: 1 }])).toBeUndefined()
    expect(editedValueProblem([{ title: '{{secret}}' }])).toMatch(/binding/)
    expect(editedValueProblem({ a: { b: ['x', '{{y}}'] } })).toMatch(/binding/)
    expect(editedValueProblem([{ title: '<img src=x onerror=1>' }])).toMatch(/plain/)
    expect(editedValueProblem(JSON.parse('{"__proto__":{"x":1}}'))).toMatch(/locked/)
    expect(editedValueProblem({ url: 'https://x' })).toMatch(/locked/)
    let deep: unknown = 'x'
    for (let i = 0; i < 12; i++) deep = [deep]
    expect(editedValueProblem(deep)).toMatch(/deeply/)
    expect(editedValueProblem(Array.from({ length: 2500 }, (_, i) => i))).toMatch(/large/)
  })
})

describe('a font stack is judged in linear time', () => {
  // Each space before a comma fits the name and the separator; the "." makes the stack invalid.
  const long = 'a ' + ', a '.repeat(27) + '.'
  const fontPolicy: EditPolicy = { version: 1, source: { url: 'https://example.test/{file}' }, files: { 'appearance.json': { paths: { 'theme.font': { font: true } } } } }

  it('refuses a long list that does not match at once', () => {
    const t = performance.now()
    expect(checkEditValue({ font: true }, long, ['a'])).toBe('not a font stack')
    const v = checkEditedFile({ file: 'appearance.json', bundled: { theme: { font: 'Inter' } }, edited: { theme: { font: long } }, policy: fontPolicy, manifest: [], fonts: ['Inter', 'a'] })
    expect(v.ok).toBe(false)
    expect(performance.now() - t).toBeLessThan(1000)
  })
  it('takes and refuses the same stacks as before', () => {
    const forty = 'a'.repeat(40)
    for (const ok of ['Inter', 'Inter ', 'Red Hat Mono , serif', '"Red Hat Mono" , Inter', 'Inter  ,  a', `${forty}  , serif`, `Inter, ${forty}`])
      expect(checkEditValue({ font: true }, ok, ['Inter', 'Red Hat Mono', forty]), ok).toBeUndefined()
    for (const bad of ['', ' Inter', 'Inter,', 'Inter,,a', 'Inter, 2a', 'Inter; a', `${forty}a, serif`, `Inter, ${forty}a`, "'Inter'", '"Inter'])
      expect(checkEditValue({ font: true }, bad, ['Inter']), bad).toBe('not a font stack')
  })
})

describe('a long list of ids is compared in linear time', () => {
  it('judges 60,000 added items at once and lists each', () => {
    const edited = { blocks: Array.from({ length: 60_000 }, (_, i) => ({ id: `k${i}` })) }
    const t = performance.now()
    const v = checkEditedFile({ file: 'appearance.json', bundled: { blocks: [{ id: 'hero' }] }, edited, policy, manifest: [], fonts: [] })
    expect(performance.now() - t).toBeLessThan(2000)
    expect(v.reasons).toHaveLength(60_001)
  })
})
