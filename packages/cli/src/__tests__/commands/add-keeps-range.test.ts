import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

async function requiresOf(app: string): Promise<{ id: string; range: string }[]> {
  return (JSON.parse(await readFile(join(app, 'pwpack.json'), 'utf8')) as { requires: { id: string; range: string }[] }).requires
}

describe('pwf add keeps the range the author wrote when the version satisfies it', () => {
  it('a tighter range stays; one that excludes the version is replaced', async () => {
    const cwd = await tempDir()
    expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    const app = join(cwd, 'demo')
    const doc = JSON.parse(await readFile(join(app, 'pwpack.json'), 'utf8')) as { requires: { id: string; range: string }[] }
    const req = doc.requires[0] as { id: string; range: string }
    const pin = (JSON.parse(await readFile(join(app, 'pwpack.json'), 'utf8')) as { packs: { id: string; version: string }[] }).packs.find((p) => p.id === req.id) as { version: string }
    const [major, minor] = pin.version.split('.')
    req.range = `^${major}.${minor}.0`
    await writeFile(join(app, 'pwpack.json'), JSON.stringify(doc, null, 2))
    expect(await main(['add', FIXTURE_FOUNDATION, '--dir', app], capture(cwd).io)).toBe(0)
    expect((await requiresOf(app)).find((r) => r.id === req.id)?.range).toBe(`^${major}.${minor}.0`)

    req.range = `^${Number(major) + 1}.0.0`
    await writeFile(join(app, 'pwpack.json'), JSON.stringify(doc, null, 2))
    expect(await main(['add', FIXTURE_FOUNDATION, '--dir', app], capture(cwd).io)).toBe(0)
    expect((await requiresOf(app)).find((r) => r.id === req.id)?.range).toBe(`^${major}.0.0`)
  })
})
