import { describe, expect, it } from 'vitest'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

describe('validate reads the cached packs as build does', () => {
  it('a cached pack this engine refuses (an unknown category) is an error in validate too', async () => {
    const cwd = await tempDir()
    expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    const app = join(cwd, 'demo')
    const packs = join(app, '.pwf', 'packs')
    const found = (await readdir(packs, { recursive: true })).find((f) => String(f).replaceAll('\\', '/').endsWith('/pwpack.json'))
    const manifestPath = join(packs, found as string)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
    manifest['category'] = 'ui-design'
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
    const c = capture(app)
    expect(await main(['validate'], c.io)).toBe(1)
    expect(c.text()).toMatch(/IDENTITY_INVALID[^\n]*build refuses this pack/)
  })
})
