/**
 * A build cut short left the output folder without `publish.json`; the next
 * build refused it. A folder with the engine's own files is recovered; a
 * folder that is not ours is still left alone; `publish.json` is written first.
 */
import { describe, it, expect } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writePwapp, OutputFolderError } from '../../dev/output.js'

const enc = new TextEncoder()
const files = new Map<string, Uint8Array>([['index.html', enc.encode('<p>new</p>')], ['publish.json', enc.encode('{}')]])

describe('the output folder', () => {
  it('an interrupted build of ours (no publish.json, the engine\u2019s files) is replaced', async () => {
    const out = join(await mkdtemp(join(tmpdir(), 'pwf-out-')), 'out')
    await mkdir(join(out, 'pwpack'), { recursive: true })
    await mkdir(join(out, 'shims'), { recursive: true })
    await writeFile(join(out, 'pwpack', 'project.json'), '{}')
    await writeFile(join(out, 'shims', 'runtime.mjs'), '')
    await writePwapp(files, out)
    expect(await readFile(join(out, 'index.html'), 'utf8')).toBe('<p>new</p>')
    expect((await readdir(out)).sort()).toEqual(['index.html', 'publish.json'])
  })
  it('a folder that is not ours is refused, as before (guard)', async () => {
    const out = join(await mkdtemp(join(tmpdir(), 'pwf-out-')), 'out')
    await mkdir(out, { recursive: true })
    await writeFile(join(out, 'notes.txt'), 'mine')
    await expect(writePwapp(files, out)).rejects.toBeInstanceOf(OutputFolderError)
    expect(await readFile(join(out, 'notes.txt'), 'utf8')).toBe('mine')
  })
})
