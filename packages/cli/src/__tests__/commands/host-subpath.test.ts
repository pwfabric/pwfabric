/** HOST_SUBPATH_IMPORT: an import the page's import map does not name is refused before it ships; what the page provides is not. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BLOCK_HOST_IMPORTS } from '@pwfabric/core/host-imports'
import { assemblePwapp } from '../../dev/assemble.js'
import { hostPackageOf } from '../../dev/host-subpath.js'
import { createDevServer } from '../../dev/server.js'
import { main } from '../../index.js'
import { assembleRepinned, makeValidApp, PACK_REL } from '../dev/helpers.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

const put = async (root: string, file: string, text: string): Promise<void> => {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), text)
}

/** An app with a block of its own, placed unless told otherwise. */
async function withBlock(source: string, placed = true): Promise<string> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  const root = join(cwd, 'demo')
  await put(root, 'atoms/blocks/content/note/manifest.json', JSON.stringify({ name: 'note', description: 'a note', definition: { props: [] } }))
  await put(root, 'atoms/blocks/content/note/component.tsx', source)
  if (placed) {
    const home = JSON.parse(await readFile(join(root, 'app/surfaces/home.receipt.json'), 'utf8')) as { blocks: unknown[] }
    home.blocks.push({ id: 'note', type: 'note' })
    await put(root, 'app/surfaces/home.receipt.json', JSON.stringify(home))
  }
  return root
}
const run = async (root: string, command: string): Promise<{ code: number; said: string }> => {
  const c = capture(root)
  const code = await main([command], c.io)
  return { code, said: [...c.err, ...c.out].join('\n') }
}
const block = (top: string, body = ''): string => `${top}\nexport default function Note() { ${body}; return <p>x</p> }\n`

describe('HOST_SUBPATH_IMPORT', () => {
  it('is an error to validate, build and pack, with what to import instead', async () => {
    const root = await withBlock(block("import { createRoot } from 'react-dom/client'", 'void createRoot'))
    for (const command of ['validate', 'build', 'pack']) {
      const { code, said } = await run(root, command)
      expect(code).toBe(1)
      expect(said).toContain('PWF7106 HOST_SUBPATH_IMPORT')
      expect(said).toContain("'react-dom/client' is not on the page, so the code that imports it would never load: the page provides 'react-dom'.")
    }
    // The assembly refuses it by itself, so pwf dev shows why instead of the page; once, not twice.
    expect((await assemblePwapp(root, { cacheDir: null })).diagnostics.filter((d) => d.code === 'HOST_SUBPATH_IMPORT').map((d) => d.severity)).toEqual(['error'])
    const server = await createDevServer({ root, port: 0 }, { watch: false })
    const { ok, diagnostics } = await server.rebuild()
    await server.close()
    expect(ok).toBe(false)
    expect(diagnostics.filter((d) => d.includes('HOST_SUBPATH_IMPORT'))).toHaveLength(1)
  })

  it('is found in the shared code a block imports', async () => {
    const root = await withBlock(block("import { draw } from '../../../lib/draw'", 'void draw'))
    await put(root, 'atoms/lib/draw.ts', "import { renderToString } from 'react-dom/server'\nexport const draw = renderToString\n")
    const { code, said } = await run(root, 'validate')
    expect(code).toBe(1)
    expect(said).toContain('HOST_SUBPATH_IMPORT atoms/lib/draw.ts: ')
  })

  it('leaves what the page provides, a type, an unused import, a comment and a text alone, in validate and build', async () => {
    const root = await withBlock(
      block(
        [
          "import { jsx } from 'react/jsx-runtime'",
          "import { createDataService } from '@pwfabric/runtime/data'",
          "import type { Root } from 'react-dom/client'",
          "import { type Container } from 'react-dom/client'",
          "import { hydrateRoot } from 'react-dom/client'",
          "// import { createRoot } from 'react-dom/client'",
          "const text = 'react-dom/client'",
        ].join('\n'),
        'void jsx; void createDataService; void text; const r: Root | Container | undefined = undefined; void r'
      )
    )
    for (const command of ['validate', 'build']) {
      const { code, said } = await run(root, command)
      expect(said).not.toContain('HOST_SUBPATH_IMPORT')
      expect(code).toBe(0)
    }
  })

  it('knows every import the page provides', () => {
    expect(BLOCK_HOST_IMPORTS.map((i) => hostPackageOf(i.specifier)).filter(Boolean)).toEqual([])
    expect(hostPackageOf('react/jsx-dev-runtime')).toBe('react')
    expect(hostPackageOf('react-dom-extra/client')).toBeUndefined()
  })

  it('refuses a pinned pack’s block only when the app places it', async () => {
    const { root, cleanup } = await makeValidApp()
    try {
      const pack = PACK_REL.join('/')
      await put(root, `${pack}/atoms/blocks/text/live/manifest.json`, JSON.stringify({ id: 'text.live', name: 'live', definition: { props: [] } }))
      await put(root, `${pack}/atoms/blocks/text/live/component.tsx`, block("import { createRoot } from 'react-dom/client'", 'void createRoot'))
      const severities = async (): Promise<string[]> => (await assembleRepinned(root, { cacheDir: null })).diagnostics.filter((d) => d.code === 'HOST_SUBPATH_IMPORT').map((d) => d.severity)
      expect(await severities()).toEqual(['warning'])
      expect(await run(root, 'validate')).toMatchObject({ code: 0 })
      await put(root, 'app/surfaces/home.receipt.json', JSON.stringify({ title: 'Home', blocks: [{ id: 'l', type: 'live' }] }))
      expect(await severities()).toEqual(['error'])
      const { code, said } = await run(root, 'validate')
      expect(code).toBe(1)
      expect(said).toContain(`HOST_SUBPATH_IMPORT ${pack}/atoms/blocks/text/live/component.tsx: `)
    } finally {
      await cleanup()
    }
  })
})
