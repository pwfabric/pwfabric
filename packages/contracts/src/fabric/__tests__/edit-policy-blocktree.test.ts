import { describe, expect, it } from 'vitest'
import { checkEditedFile } from '../edit-policy.js'

describe('edit policy: remove/reorder only in block trees (security)', () => {
  const policy = { files: { 'surfaces/home.receipt.json': { blocks: { removable: ['news'], reorderable: ['*'] } } } } as never
  const bundled = { blocks: [{ id: 'news', type: 'content-list' }, { id: 'x', type: 'content-list' }], dataSources: [{ id: 'news', kind: 'entity' }, { id: 'ev', kind: 'entity' }] }
  it('allows removing a removable block', () => {
    const edited = { ...bundled, blocks: [bundled.blocks[1]] }
    expect(checkEditedFile({ file: 'surfaces/home.receipt.json', bundled, edited, policy, manifest: [], fonts: [] }).ok).toBe(true)
  })
  it('refuses removing a data source that shares the removable id', () => {
    const edited = { ...bundled, dataSources: [bundled.dataSources[1]] }
    expect(checkEditedFile({ file: 'surfaces/home.receipt.json', bundled, edited, policy, manifest: [], fonts: [] }).ok).toBe(false)
  })
  it('refuses re-ordering data sources', () => {
    const edited = { ...bundled, dataSources: [bundled.dataSources[1], bundled.dataSources[0]] }
    expect(checkEditedFile({ file: 'surfaces/home.receipt.json', bundled, edited, policy, manifest: [], fonts: [] }).ok).toBe(false)
  })
})

describe('edit policy: locked segments on concrete paths and no bindings (security)', () => {
  const bundled = { blocks: [{ id: 'news', type: 'content-list', props: { title: 'News' } }], dataSources: [{ id: 'news', kind: 'entity', query: { filter: { field: 'Type', operator: 'eq', value: 'A' } } }] }
  const manifest = [{ blockType: 'content-list', props: [{ name: 'title', type: 'string', siteEditable: true }] }] as never
  it('a ** wildcard cannot open a locked segment', () => {
    const policy = { files: { 'surfaces/home.receipt.json': { paths: { '**': { kind: 'text' } } } } } as never
    const edited = JSON.parse(JSON.stringify(bundled)); edited.dataSources[0].query.filter.value = 'B'
    expect(checkEditedFile({ file: 'surfaces/home.receipt.json', bundled, edited, policy, manifest, fonts: [] }).ok).toBe(false)
  })
  it('refuses a binding expression in a site-editable text', () => {
    const policy = { files: { 'surfaces/home.receipt.json': { blocks: { siteEditable: true } } } } as never
    const edited = JSON.parse(JSON.stringify(bundled)); edited.blocks[0].props.title = '{{me.email}}'
    expect(checkEditedFile({ file: 'surfaces/home.receipt.json', bundled, edited, policy, manifest, fonts: [] }).ok).toBe(false)
  })
})
