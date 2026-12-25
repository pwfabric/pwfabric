/**
 * The app's own icons (app/icons/<name>.svg): the build sanitises them and
 * carries them in project.json `icons`, the shape of a pack's icon set, which
 * the runner hands every block as `context.icons`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { assembleRepinned, makeApp, PACK_REL, parse } from './helpers.js'

vi.setConfig({ testTimeout: 60_000 })

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
})

const ROOT = 'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'

describe('app icons in the build', () => {
  it('carries each icon, sanitised, in project.json icons, and warns about what it removed', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    await mkdir(join(a.root, 'app', 'icons'), { recursive: true })
    await writeFile(join(a.root, 'app', 'icons', 'qr.svg'), `<svg ${ROOT}><rect width="5" height="5" x="3" y="3" rx="1"/><path d="M21 21v.01"/></svg>`)
    await writeFile(join(a.root, 'app', 'icons', 'evil.svg'), `<svg ${ROOT} onload="alert(1)"><script>alert(2)</script><path d="M3 3h18" style="x"/></svg>`)
    const r = await assemblePwapp(a.root, { cacheDir: null })
    expect(r.ok, r.diagnostics.map((d) => d.code).join()).toBe(true)
    const project = parse(r.files.get('pwpack/project.json')) as { icons?: Record<string, string[]> }
    expect(project.icons).toEqual({
      evil: ['<path d="M3 3h18"/>'],
      qr: ['<rect width="5" height="5" x="3" y="3" rx="1"/>', '<path d="M21 21v.01"/>'],
    })
    expect(JSON.stringify(project)).not.toMatch(/alert|onload|script|style/)
    expect(r.diagnostics.filter((d) => d.code === 'APP_ICON_INVALID').map((d) => d.path)).toEqual(['app/icons/evil.svg'])
  })

  it("carries a pinned pack's icons the app names, and warns about one that is too large to read", async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const dir = join(a.root, ...PACK_REL, 'atoms', 'icons')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'icons.json'), JSON.stringify({ icons: { mark: ['<path d="M1 1"/>'], huge: [`<circle r="${'1'.repeat(40_000)}x"/>`], unnamed: ['<path d="M2 2"/>'] } }))
    const receipt = join(a.root, 'app', 'surfaces', 'home.receipt.json')
    const doc = JSON.parse(await readFile(receipt, 'utf8')) as Record<string, unknown>
    await writeFile(receipt, JSON.stringify({ ...doc, description: 'x', data: ['mark', 'huge'] }))
    const r = await assembleRepinned(a.root, { cacheDir: null })
    expect((parse(r.files.get('pwpack/project.json')) as { icons?: unknown }).icons).toEqual({ mark: ['<path d="M1 1"/>'] })
    const warned = r.diagnostics.filter((d) => d.code === 'APP_ICON_INVALID')
    expect(warned).toHaveLength(1)
    expect(warned[0]?.message).toMatch(/the icon "huge" of .* is not drawn: it is \d+ characters/)
  })

  it('writes no icons member for an app that draws none', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const r = await assemblePwapp(a.root, { cacheDir: null })
    expect((parse(r.files.get('pwpack/project.json')) as Record<string, unknown>)['icons']).toBeUndefined()
  })
})
