/** A project id belongs to the app folder: `pwf pack` never ships it, and the folder keeps it. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readPwpack } from '@pwfabric/pack'
import { describe, expect, it } from 'vitest'
import { main } from '../../index.js'
import { withoutProjectId } from '../../commands/lib/project-id.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

describe('pwf pack and the project id', () => {
  it('strips projectId from the packed manifest and leaves the folder as it was', async () => {
    const cwd = await tempDir()
    expect(await main(['create', 'app', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    const root = join(cwd, 'app')
    const before = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { projectId?: string }
    expect(before.projectId).toMatch(/^[0-9a-f-]{36}$/)

    const out = join(cwd, 'app.pwpack')
    const c = capture(root)
    expect(await main(['pack', '--out', out], c.io), c.text()).toBe(0)
    const packed = await readPwpack(new Uint8Array(await readFile(out)))
    const manifest = JSON.parse(new TextDecoder().decode(packed.files.get('pwpack.json'))) as Record<string, unknown>
    expect(manifest).not.toHaveProperty('projectId')
    expect(manifest['id']).toBe('@pwpack/local/app')
    expect(JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')).projectId).toBe(before.projectId)
  })

  it('leaves content without a project id untouched', () => {
    const files = new Map([['pwpack.json', new TextEncoder().encode('{"id":"@pwpack/a/b","version":"1.0.0"}')]])
    const content = { files } as Parameters<typeof withoutProjectId>[0]
    expect(withoutProjectId(content)).toBe(content)
  })
})
