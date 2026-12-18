import { describe, expect, it } from 'vitest'
import { createCompileCache } from '../../dev/compile.js'
import { compileHostModule, HOST_MODULE_FILE } from '../../dev/host-module.js'

const enc = new TextEncoder()
const files = (entries: Record<string, string>): Map<string, Uint8Array> => new Map(Object.entries(entries).map(([k, v]) => [k, enc.encode(v)]))

describe('the host hook (app/host.mjs, 5.0.1)', () => {
  it('is absent from an app without the file', async () => {
    expect(await compileHostModule(files({ 'app/plan.json': '{}' }), createCompileCache(null))).toBeNull()
  })

  it('compiles with what it imports from app/, keeping its own exports, and is cached by content', async () => {
    const cache = createCompileCache(null)
    const app = files({
      [HOST_MODULE_FILE]: "import { pages } from './host-pages.mjs'\nexport const interaction = { pages, discover: () => true, authorize: () => true }\nexport function onInstance(i) { globalThis.seen = i.id }\n",
      'app/host-pages.mjs': "export const pages = ['home']\n",
      'atoms/blocks/x/component.tsx': 'not app code',
    })
    const first = await compileHostModule(app, cache)
    expect(first?.ok).toBe(true)
    const code = first?.ok ? first.code : ''
    expect(code).toContain('"home"')
    expect(code).toMatch(/export\s*\{[^}]*as interaction[^}]*\}|export\s*\{[^}]*interaction/)
    expect(code).toContain('onInstance')
    const again = await compileHostModule(app, cache)
    expect(again).toEqual(first)
  })

  it('a hook that does not compile is an error naming the file', async () => {
    const r = await compileHostModule(files({ [HOST_MODULE_FILE]: "import { nope } from './missing.mjs'\nexport const interaction = nope\n" }), createCompileCache(null))
    expect(r?.ok).toBe(false)
    expect(r?.diagnostics.map((d) => d.code)).toContain('HOST_MODULE_INVALID')
    expect(r?.diagnostics.every((d) => d.path?.startsWith('app/'))).toBe(true)
  })
})
