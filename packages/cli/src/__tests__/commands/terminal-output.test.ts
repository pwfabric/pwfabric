/** File names and values of a pack are data: no control character of theirs reaches the output. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatDiagnostic } from '../../dev/diagnostics.js'
import { printIssues } from '../../commands/lib/issues.js'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

const ESCAPE = '\u001b]0;title\u0007\u009b2J\rforged\nforged'
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/** A bare ustar archive, written by hand: the pack writer refuses unsafe names. */
function tar(files: Record<string, string>): Buffer {
  const parts: Buffer[] = []
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text)
    const h = Buffer.alloc(512)
    h.write(name, 0, 100, 'utf8')
    h.write('0000644\0' + '0000000\0' + '0000000\0', 100, 'latin1')
    h.write(data.length.toString(8).padStart(11, '0') + '\0' + '00000000000\0' + '        0', 124, 'latin1')
    h.write('ustar\u000000', 257, 'latin1')
    h.write(h.reduce((sum, b) => sum + b, 0).toString(8).padStart(6, '0') + '\0 ', 148, 'latin1')
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)])
}

async function add(files: Record<string, string>): Promise<{ code: number; lines: string[] }> {
  const cwd = await tempDir()
  expect(await main(['create', 'app', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  await writeFile(join(cwd, 'gift.pwpack'), tar(files))
  const c = capture(join(cwd, 'app'))
  const code = await main(['add', join(cwd, 'gift.pwpack')], c.io)
  return { code, lines: [...c.out, ...c.err] }
}

describe('text of a pack in the output of pwf', () => {
  it('an archive refused for a member name', async () => {
    const { code, lines } = await add({ [`../\u001b]0;title\u0007x`]: '' })
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('../\ufffd]0;title\ufffdx')
    for (const line of lines) expect(line).not.toMatch(CONTROL)
  })

  it('a pack refused with findings that name its files', async () => {
    const { code, lines } = await add({
      'pwpack.json': JSON.stringify({ id: '@pwpack/acme/gift', version: '1.0.0', formatVersion: '1.3' }),
      ['app/definitions/\u001b]0;title\u0007.json']: '{',
      ['media/\u001b[2J.svg']: '<svg onload="x"/>',
    })
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('\ufffd')
    for (const line of lines) expect(line).not.toMatch(CONTROL)
  })

  it('a finding is one line, whatever its path and message hold', () => {
    const c = capture('/')
    printIssues(c.io, [{ severity: 'warning', code: 'X', path: `app/${ESCAPE}`, message: ESCAPE }])
    expect(c.out).toHaveLength(2)
    expect(c.out[1]).not.toMatch(CONTROL)
    expect(formatDiagnostic({ severity: 'error', code: 'X', path: ESCAPE, message: ESCAPE })).not.toMatch(CONTROL)
  })
})
