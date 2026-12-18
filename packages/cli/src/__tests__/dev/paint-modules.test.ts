import { describe, expect, it } from 'vitest'
import { paintModules } from '../../dev/static-paint.js'

describe('paintModules: the shared modules a first paint loads, built ahead', () => {
  it('gives lit-html as CommonJS, ready to hand to paintPages as sharedModules', async () => {
    const modules = await paintModules()
    const lit = [...modules].find(([shim]) => shim.includes('lit-html'))
    expect(lit).toBeDefined()
    expect(lit![1]).toMatch(/module\.exports|exports\./)
    expect(lit![1]).not.toMatch(/^\s*import\s/m)
  }, 30_000) // builds lit-html with esbuild; a loaded machine needs more than the default 5 s
})
