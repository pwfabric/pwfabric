/**
 * button `action` takes every action the runtime runs: `download` and
 * `capability` were missing from its schema, so `pwf validate` reported a
 * download button as a wrong shape (BLOCK_PROP_SHAPE), and a write's onError
 * is declared beside onSuccess.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkReceiptBlockProps, type BlockPropsCatalog } from '@pwfabric/pack'

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'atoms', 'blocks', 'control', 'button', 'manifest.json'), 'utf8')) as { id: string; definition: { props: never[] } }
const catalog: BlockPropsCatalog = new Map([['button', { atomId: manifest.id, props: manifest.definition.props }]])
const check = (action: unknown) => checkReceiptBlockProps({ blocks: [{ id: 'b', type: 'button', props: { label: 'Go', action } }] }, catalog, 'p').map((i) => i.code)

describe('button action shapes', () => {
  it('a download, alone or in a list, is a known action', () => {
    expect(check({ type: 'download', connection: 'files', path: '/reports/1.pdf', filename: 'report.pdf' })).toEqual([])
    expect(check([{ type: 'setState', key: 'k', value: 1 }, { type: 'download', connection: 'files', path: '/x' }])).toEqual([])
  })
  it('a capability action too', () => {
    expect(check({ type: 'capability', capability: 'pay', action: 'start', input: { amount: 5 } })).toEqual([])
  })
  it('a download without its path is still refused (guard)', () => {
    expect(check({ type: 'download', connection: 'files' })).toContain('BLOCK_PROP_SHAPE')
  })
})
