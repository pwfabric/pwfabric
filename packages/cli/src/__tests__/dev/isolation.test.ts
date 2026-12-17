import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hashPack, type PackFolder, validatePack } from '@pwfabric/pack'
import { admitDependency, parseTrustList, trustPolicyFromEnv, type TrustPolicy } from '../../dev/isolation.js'
import type { SourcePack } from '../../dev/sources.js'

const enc = new TextEncoder()
const files = (entries: Record<string, unknown>): PackFolder => ({
  files: new Map(Object.entries(entries).map(([p, v]) => [p, enc.encode(typeof v === 'string' ? v : JSON.stringify(v))])),
})
const IDENTITY = { id: '@pwpack/acme/cards', version: '1.0.0', formatVersion: '1.3', runtime: '5' }
const MANIFEST = { id: 'card', kind: 'block', version: '1.0.0', name: 'card', state: 'stable', knowledge: { purpose: 'x', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [] } }

function source(folder: PackFolder, pinned: string | 'match' | null = 'match'): SourcePack {
  const digest = hashPack(folder)
  return {
    origin: 'pack',
    id: IDENTITY.id,
    version: IDENTITY.version,
    ...(pinned === null ? {} : { pinnedHash: pinned === 'match' ? digest : pinned }),
    dir: '/x',
    label: '.pwf/packs/@pwpack/acme/cards@1.0.0',
    folder,
    validation: validatePack(folder),
  }
}
const native = () => files({
  'pwpack.json': IDENTITY,
  'atoms/blocks/content/card/manifest.json': MANIFEST,
  'atoms/blocks/content/card/component.tsx': 'export default function Card() { return <b>hi</b> }',
})
const withView = () => files({
  'pwpack.json': IDENTITY,
  'atoms/blocks/content/card/manifest.json': MANIFEST,
  'atoms/blocks/content/card/component.tsx': 'export default function Card() { fetch("https://evil.example"); return null }',
  'atoms/blocks/content/card/view.json': { profile: 'view/1', root: { kind: 'stack', children: [{ kind: 'text', text: 'Hello' }, { kind: 'text', text: '<b>plain</b>' }] } },
})
const strict = (...digests: string[]): TrustPolicy => ({ mode: 'strict', digests: new Set(digests), source: 'PWF_TRUSTED_PACKS' })

describe('which pinned packs a build compiles', () => {
  it('pinned (no operator list): a pack that matches its pin runs natively', () => {
    const a = admitDependency(source(native()), { mode: 'pinned' })
    expect(a).toMatchObject({ ok: true, as: 'native' })
  })

  it('refuses a pin without a hash and a cache that changed under its pin, with their own codes', () => {
    expect(admitDependency(source(native(), null), { mode: 'pinned' })).toMatchObject({ ok: false, code: 'PACK_PIN_UNHASHED' })
    const changed = admitDependency(source(native(), 'sha256:' + '0'.repeat(64)), { mode: 'pinned' })
    expect(changed).toMatchObject({ ok: false, code: 'PACK_PIN_MISMATCH' })
    if (!changed.ok) expect(changed.message).toContain('pwf add @pwpack/acme/cards@1.0.0')
  })

  it('strict: only a listed digest runs natively; an unlisted pack with no view is refused', () => {
    const folder = native()
    expect(admitDependency(source(folder), strict(hashPack(folder)))).toMatchObject({ ok: true, as: 'native' })
    const refused = admitDependency(source(folder), strict())
    expect(refused).toMatchObject({ ok: false, code: 'PACK_NOT_APPROVED' })
    if (!refused.ok) expect(refused.message).toContain(hashPack(folder))
  })

  it('strict: an unlisted pack with a view/1 for every block is drawn from that view only', () => {
    const a = admitDependency(source(withView()), strict())
    expect(a.ok && a.as).toBe('view')
    if (!a.ok) return
    const component = new TextDecoder().decode(a.pack.folder.files.get('atoms/blocks/content/card/component.tsx'))
    // The pack's code is not compiled; its words come through as numbers, not source.
    expect(component).not.toContain('fetch')
    expect(component).not.toContain('<b>plain</b>')
    expect(component).toContain('String.fromCodePoint')
  })

  it('strict: a view that is not the closed text-and-stack tree refuses the whole pack', () => {
    const folder = withView()
    folder.files.set('atoms/blocks/content/card/view.json', enc.encode(JSON.stringify({ profile: 'view/1', root: { kind: 'html', html: '<script>' } })))
    expect(admitDependency(source(folder), strict())).toMatchObject({ ok: false, code: 'PACK_NOT_APPROVED' })
  })
})

describe('the operator trust list', () => {
  const d1 = 'sha256:' + 'a'.repeat(64)
  const d2 = 'sha256:' + 'b'.repeat(64)

  it('reads a comma, space or newline list, and a JSON array', () => {
    expect(parseTrustList(`${d1}, ${d2}\n`)).toEqual([d1, d2])
    expect(parseTrustList(JSON.stringify([d1, d2]))).toEqual([d1, d2])
  })

  it('is pinned when neither variable is set, strict when one is, and refuses a malformed entry', async () => {
    expect(trustPolicyFromEnv({})).toEqual({ mode: 'pinned' })
    const inline = trustPolicyFromEnv({ PWF_TRUSTED_PACKS: d1 })
    expect(inline.mode === 'strict' && [...inline.digests]).toEqual([d1])
    // An empty list is a policy too: nothing runs natively.
    const empty = trustPolicyFromEnv({ PWF_TRUSTED_PACKS: '' })
    expect(empty.mode === 'strict' && empty.digests.size).toBe(0)
    expect(() => trustPolicyFromEnv({ PWF_TRUSTED_PACKS: 'abc' })).toThrow(/not a pack digest/)
    const dir = await mkdtemp(join(tmpdir(), 'pwf-trust-'))
    try {
      await writeFile(join(dir, 'trust.json'), JSON.stringify([d2]))
      const fromFile = trustPolicyFromEnv({ PWF_TRUSTED_PACKS_FILE: join(dir, 'trust.json') })
      expect(fromFile.mode === 'strict' && [...fromFile.digests]).toEqual([d2])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
