/**
 * `pwf validate` and THEME_DARK_DERIVED: an app that states a dark-capable mode
 * policy and carries no dark palette has every dark colour derived — a warning,
 * never a failed validation. No stated policy, or a dark palette, is no finding.
 */
import { describe, expect, it } from 'vitest'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

async function app(): Promise<{ cwd: string; root: string }> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  return { cwd, root: join(cwd, 'demo') }
}

async function validateWith(appearance: unknown): Promise<{ code: number; text: string }> {
  const { cwd, root } = await app()
  await writeFile(join(root, 'app', 'definitions', 'appearance.json'), JSON.stringify(appearance))
  const c = capture(cwd)
  const code = await main(['validate', 'demo'], c.io)
  return { code, text: c.text() }
}

describe('pwf validate: THEME_DARK_DERIVED', () => {
  it('warns when the policy is system and the worn theme has no dark palette', async () => {
    const r = await validateWith({ use: 'theme-plain', mode: { policy: 'system' } })
    expect(r.text).toContain('THEME_DARK_DERIVED')
    expect(r.code).toBe(0)
  })

  it('no stated policy, and a stated policy with a dark palette, are no finding (positive control)', async () => {
    for (const doc of [{ use: 'theme-plain' }, { use: 'theme-plain', mode: { policy: 'system' }, darkTheme: { colors: { background: '#0b0b0b' } } }]) {
      const r = await validateWith(doc)
      expect(r.text, JSON.stringify(doc)).not.toContain('THEME_DARK_DERIVED')
    }
  })
})
