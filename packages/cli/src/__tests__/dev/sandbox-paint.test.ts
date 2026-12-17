/**
 * The first paint, built end to end through the sandbox and held to a written
 * snapshot: the same HTML on Linux, Windows and macOS, and the same as the
 * snapshot says. A change in the first frame shows up here as a diff to read.
 * (Update with `vitest -u` only for a change meant to alter the frame.)
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { PACK_REL, makeApp, text } from './helpers.js'

vi.setConfig({ testTimeout: 120_000 })

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
})
async function app(): Promise<string> {
  const a = await makeApp()
  cleanups.push(a.cleanup)
  return a.root
}

/** The painted frames of a build, by file: what a crawler and a visitor see before any script runs. */
async function frames(root: string, options: { router?: 'path' } = {}): Promise<Record<string, string>> {
  const r = await assemblePwapp(root, { cacheDir: null, ...options })
  expect(r.ok, r.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n')).toBe(true)
  expect(r.diagnostics.filter((d) => d.code.startsWith('STATIC_PAINT')).map((d) => d.code)).toEqual([])
  const out: Record<string, string> = {}
  for (const path of [...r.files.keys()].sort()) {
    if (/^pwpack\/surfaces\/[^/]+\.html$/.test(path) || /^assets\/frame\.[0-9a-f]{8}\.css$/.test(path)) out[path.replace(/\.[0-9a-f]{8}\./, '.<hash>.')] = text(r.files.get(path))
  }
  return out
}

const tabs = (title: string): unknown => ({
  title,
  blocks: [{ id: 'page', type: 'stack', props: {}, children: [{ id: 't', type: 'title', props: { text: title } }] }],
})

describe('the first frames, painted through the sandbox, match the written snapshot', () => {
  it('a one-page app', async () => {
    expect(await frames(await app())).toMatchSnapshot()
  })

  it('a two-page app under path routing, with a record page', async () => {
    const root = await app()
    await writeFile(join(root, 'app', 'surfaces', 'about.receipt.json'), JSON.stringify(tabs('About us')))
    await writeFile(
      join(root, 'app', 'surfaces', 'dish.receipt.json'),
      JSON.stringify({
        ...(tabs('A dish') as object),
        capabilities: [
          {
            capability: 'platform/persistence',
            config: { initialState: { id: '' }, dataSources: [{ id: 'dish', kind: 'rest', url: 'https://api.example.com/dishes/{{state.id}}', notFoundWhenEmpty: true }] },
          },
        ],
      })
    )
    const identity = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { app: { surfaceOrder: string[] } }
    identity.app.surfaceOrder = ['home', 'about', 'dish']
    await writeFile(join(root, 'pwpack.json'), JSON.stringify(identity))
    expect(await frames(root, { router: 'path' })).toMatchSnapshot()
  })

  it('an app with an account control: nothing about the session is drawn', async () => {
    const root = await app()
    await writeFile(join(root, 'app', 'definitions', 'auth.json'), JSON.stringify({ required: false, topology: 'app', methods: ['password'] }))
    await writeFile(join(root, 'app', 'definitions', 'navigation.json'), JSON.stringify({ account: { placement: 'bottom-bar' } }))
    const block = join(root, 'atoms', 'blocks', 'layout', 'bottom-bar')
    await mkdir(block, { recursive: true })
    await writeFile(
      join(block, 'component.tsx'),
      `import * as React from 'react'
export default function Bar(p: { props?: { account?: { state?: string } } }): React.ReactElement {
  const state = p.props?.account?.state ?? 'none'
  return <nav data-account={state}>{state === 'signed-out' ? 'Sign in' : state === 'signed-in' ? 'Account' : 'Menu'}</nav>
}
`
    )
    const manifest = JSON.parse(await readFile(join(root, ...PACK_REL, 'atoms', 'blocks', 'text', 'title', 'manifest.json'), 'utf8')) as Record<string, unknown>
    await writeFile(join(block, 'manifest.json'), JSON.stringify({ ...manifest, id: 'layout.bottom-bar', category: 'layout', name: 'bottom-bar', definition: { props: [], defaultProps: {}, canHaveChildren: false } }))
    const receipt = join(root, 'app', 'surfaces', 'home.receipt.json')
    const home = JSON.parse(await readFile(receipt, 'utf8')) as { blocks: unknown[] }
    home.blocks.push({ id: 'bar', type: 'bottom-bar', props: {} })
    await writeFile(receipt, JSON.stringify(home))
    const painted = await frames(root)
    expect(painted).toMatchSnapshot()
    const home1 = painted['pwpack/surfaces/home.html'] as string
    expect(home1).toContain('data-account="unknown"')
    expect(home1).not.toMatch(/sign in/i)
  })
})
