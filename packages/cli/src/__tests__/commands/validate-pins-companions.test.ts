import { describe, expect, it } from 'vitest'
import { validatePack } from '@pwfabric/pack'
import { checkCompanionImports, checkRequiresAgainstPins } from '../../commands/lib/report.js'

const enc = new TextEncoder()
const folder = (files: Record<string, string>) => ({ files: new Map(Object.entries(files).map(([k, v]) => [k, enc.encode(v)])) })

const manifest = (name: string) =>
  JSON.stringify({ id: `t.${name}`, kind: 'block', version: '0.1.0', definition: { props: [], defaultProps: {}, canHaveChildren: false } })

describe('REQUIRES_EXCLUDES_PIN', () => {
  it('warns when a 0.x pin is outside its caret requirement, and names the fix', () => {
    const issues = checkRequiresAgainstPins({
      id: 'app',
      version: '1.0.0',
      requires: [{ id: 'shop-pack', range: '^0.0.0' }],
      packs: [{ id: 'shop-pack', version: '0.3.1', hash: 'sha256:x' }],
    } as never)
    expect(issues.map((i) => i.code)).toEqual(['REQUIRES_EXCLUDES_PIN'])
    expect(issues[0]?.message).toContain('>=0.3.0 <1.0.0')
  })
  it('is quiet when the pin satisfies the range', () => {
    expect(
      checkRequiresAgainstPins({
        id: 'app',
        version: '1.0.0',
        requires: [{ id: 'f', range: '^3.0.0' }, { id: 'p', range: '>=0.3.0 <1.0.0' }],
        packs: [{ id: 'f', version: '3.8.0', hash: 'h' }, { id: 'p', version: '0.3.1', hash: 'h' }],
      } as never)
    ).toEqual([])
  })
})

describe('BLOCK_IMPORT_NOT_COMPANION (E7)', () => {
  it('flags a block importing another block, not a shared file', () => {
    const pack = folder({
      'pwpack.json': JSON.stringify({ id: 'p', version: '0.1.0', name: 'p' }),
      'atoms/blocks/x/a/manifest.json': manifest('a'),
      'atoms/blocks/x/a/component.tsx': "import { kit } from '../b/kit'\nexport default function A() { return kit }\n",
      'atoms/blocks/x/b/manifest.json': manifest('b'),
      'atoms/blocks/x/b/component.tsx': "export default function B() { return null }\n",
      'atoms/blocks/x/b/kit.ts': 'export const kit = 1\n',
      'atoms/blocks/x/c/manifest.json': manifest('c'),
      'atoms/blocks/x/c/component.tsx': "import { k } from '../_shared-kit'\nimport { l } from '../../../lib/util'\nexport default function C() { return k + l }\n",
      'atoms/blocks/x/_shared-kit.ts': 'export const k = 1\n',
      'atoms/lib/util.ts': 'export const l = 2\n',
    })
    const atoms = validatePack(pack as never).atoms
    const issues = checkCompanionImports(pack as never, atoms)
    expect(issues.map((i) => [i.code, i.path])).toEqual([['BLOCK_IMPORT_NOT_COMPANION', 'atoms/blocks/x/a/component.tsx']])
    expect(issues[0]?.severity).toBe('error')
  })
})
