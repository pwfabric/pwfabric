/**
 * The app's own icons (app/icons/<name>.svg): the build sanitises them and
 * carries them in project.json `icons`, the shape of a pack's icon set, which
 * the runner hands every block as `context.icons`.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { makeApp, parse } from './helpers.js'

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

  it('writes no icons member for an app that draws none', async () => {
    const a = await makeApp()
    cleanups.push(a.cleanup)
    const r = await assemblePwapp(a.root, { cacheDir: null })
    expect((parse(r.files.get('pwpack/project.json')) as Record<string, unknown>)['icons']).toBeUndefined()
  })
})
