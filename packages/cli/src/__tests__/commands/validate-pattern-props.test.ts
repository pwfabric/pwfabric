import { describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import { capture, tempDir } from './helpers.js'

async function packWithPattern(props: Record<string, unknown>): Promise<string> {
  const cwd = await tempDir()
  expect(await main(['create', 'cards', '--pack'], capture(cwd).io)).toBe(0)
  const dir = join(cwd, 'cards')
  const manifest = JSON.parse(await readFile(join(dir, 'pwpack.json'), 'utf8')) as Record<string, unknown>
  manifest['requires'] = [{ id: '@pwpack/foundation', range: '^4.0.0' }]
  await writeFile(join(dir, 'pwpack.json'), JSON.stringify(manifest, null, 2))
  await mkdir(join(dir, 'atoms', 'patterns'), { recursive: true })
  await writeFile(
    join(dir, 'atoms', 'patterns', 'note.json'),
    JSON.stringify({
      name: 'note',
      description: 'A note',
      placeholders: { '{{ID}}': 'block id prefix', '{{TEXT}}': 'text.content' },
      usesBlocks: ['text'],
      snippet: { id: '{{ID}}', type: 'text', props: { content: '{{TEXT}}', ...props } },
    }, null, 2),
  )
  return dir
}

describe('validate judges a pack\'s pattern props against the blocks it requires', () => {
  it('a prop the block does not declare is found in the pack, not later in an app', async () => {
    const dir = await packWithPattern({ fontSizee: 'big' })
    const c = capture(dir)
    await main(['validate'], c.io)
    expect(c.text()).toMatch(/BLOCK_PROP_UNKNOWN atoms\/patterns\/note\.json.*"fontSizee"/)
  })

  it('a prop a placeholder fills is not judged; a right prop is clean', async () => {
    const dir = await packWithPattern({ fontWeight: 'bold' })
    const c = capture(dir)
    await main(['validate'], c.io)
    expect(c.text()).not.toMatch(/BLOCK_PROP_/)
  })
})
