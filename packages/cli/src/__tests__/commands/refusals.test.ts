/** What a command refuses carries the finding's number and code, whichever command says it; a pack that cannot be read is one finding everywhere. */
import { existsSync } from 'node:fs'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packFromRecord, writePwpack } from '@pwfabric/pack'
import { createDevServer } from '../../dev/server.js'
import { main } from '../../index.js'
import { failureAnswer } from '../../mcp/tools.js'
import { CommandFailure } from '../../commands/lib/failure.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

async function created(): Promise<string> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  return join(cwd, 'demo')
}
const put = async (root: string, file: string, value: unknown): Promise<void> => {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), typeof value === 'string' ? value : JSON.stringify(value))
}
const edit = async (root: string, file: string, change: (doc: any) => void): Promise<void> => {
  const doc = JSON.parse(await readFile(join(root, file), 'utf8')) as unknown
  change(doc)
  await put(root, file, doc)
}
/** Runs a command that must fail with exit 1; everything it printed. */
async function refused(root: string, ...argv: string[]): Promise<string> {
  const c = capture(root)
  expect(await main(argv, c.io)).toBe(1)
  return [...c.err, ...c.out].join('\n')
}

const ENTITY = { entities: [{ typeId: 'note', fields: [{ name: 'title', type: 'text' }] }] }

describe('a refusal carries its number and code', () => {
  it('media add, font add, records import, page add, locale add', async () => {
    const root = await created()
    await put(root, 'bad.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')
    expect(await refused(root, 'media', 'add', 'bad.svg', '--source', 'provided')).toMatch(/^pwf media: PWF1409 MEDIA_SVG_UNSAFE: bad\.svg is not added/)
    await put(root, 'fake-400.woff2', 'no font')
    expect(await refused(root, 'font', 'add', 'Brand', '--from', 'fake-400.woff2', '--license', 'OFL-1.1')).toMatch(/PWF5101 FONT_FILE_INVALID: /)
    await put(root, 'app/definitions/entities.json', ENTITY)
    await put(root, 'app/content/note.json', [])
    await put(root, 'rows.json', [{ title: 'a' }])
    expect(await refused(root, 'records', 'import', 'note', 'rows.json')).toMatch(/^pwf records: PWF3104 APP_CONTENT_INVALID: app\/content\/note\.json is not \{ "data"/)
    await edit(root, 'app/plan.json', (p) => {
      delete p.messages
      delete p.locale
      Object.assign(p, { locales: ['en', 'de'], defaultLocale: 'en' })
    })
    expect(await refused(root, 'page', 'add', 'about.de')).toMatch(/^pwf page: PWF1205 APP_ADDRESS_CONFLICT: /)
  })

  it('add: an archive that is none, and one that holds a name no pack may', async () => {
    const root = await created()
    await put(root, 'bad.pwpack', 'this is no archive')
    expect(await refused(root, 'add', 'bad.pwpack')).toMatch(/^pwf add: PWF2235 PACK_UNREADABLE: .*bad\.pwpack cannot be read: [A-Z_]+: /)
    const archive = await writePwpack(packFromRecord({ 'pwpack.json': '{}' }))
    await writeFile(join(root, 'short.pwpack'), archive.subarray(0, 40))
    expect(await refused(root, 'add', 'short.pwpack')).toContain('PWF2235 PACK_UNREADABLE: ')
  })

  it('a link in the app folder is APP_UNREADABLE to validate, build and pack', async () => {
    const root = await created()
    await mkdir(join(root, '..', 'elsewhere'))
    await symlink(join(root, '..', 'elsewhere'), join(root, 'app', 'linked'), 'junction')
    for (const command of ['validate', 'build', 'pack']) expect(await refused(root, command)).toMatch(/PWF1001 APP_UNREADABLE.*LINK_ENTRY: app\/linked is a symbolic link/s)
    const c = capture(root)
    expect(await main(['validate', '--json'], c.io)).toBe(1)
    expect(JSON.parse(c.out.join('\n'))).toMatchObject({ ok: false, issues: [{ code: 'APP_UNREADABLE', number: 'PWF1001', path: 'app/linked' }] })
  })

  it('a pwpack.json that is no JSON is IDENTITY_INVALID to a command that only reads it', async () => {
    const root = await created()
    await put(root, 'pwpack.json', '{ ')
    expect(await refused(root, 'page', 'add', 'about')).toMatch(/PWF1004 IDENTITY_INVALID: pwpack\.json is not JSON/)
  })

  it('an MCP client gets the number beside the code, and a code of no finding stays as it is', () => {
    expect(failureAnswer(new CommandFailure('APP_ADDRESS_CONFLICT', 'x')).structuredContent).toMatchObject({ error: { code: 'APP_ADDRESS_CONFLICT', number: 'PWF1205' } })
    expect(failureAnswer(new CommandFailure('NOT_SIGNED_IN', 'x')).structuredContent?.['error']).not.toHaveProperty('number')
  })
})

describe('a link inside a cached pack is PACK_UNREADABLE everywhere, with the way out', () => {
  it('validate, build, pack, doctor and dev', async () => {
    const root = await created()
    const pin = (JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')) as { packs: { id: string; version: string }[] }).packs[0]!
    const cache = join(root, '.pwf', 'packs', ...`${pin.id}@${pin.version}`.split('/'))
    const target = join(root, '..', 'mine')
    await put(target, 'keep.txt', 'mine')
    await symlink(target, join(cache, 'linked'), 'junction')
    for (const command of ['validate', 'build', 'pack', 'doctor']) {
      const said = await refused(root, command)
      expect(said).toContain('PWF2235 PACK_UNREADABLE')
      expect(said).toContain('LINK_ENTRY: linked is a symbolic link')
      expect(said).toContain(`pwf add ${pin.id}@${pin.version}`)
      expect(said).not.toContain('PIN_NOT_CACHED')
    }
    const server = await createDevServer({ root, port: 0 }, { watch: false })
    const { ok, diagnostics } = await server.rebuild()
    await server.close()
    expect(ok).toBe(false)
    expect(diagnostics.filter((d) => d.includes('PACK_UNREADABLE'))).toHaveLength(1)
    // The way out: adding the pack again replaces the copy, and leaves what the link named alone.
    expect(await main(['add', FIXTURE_FOUNDATION], capture(root).io)).toBe(0)
    expect(existsSync(join(cache, 'linked'))).toBe(false)
    expect(await readFile(join(target, 'keep.txt'), 'utf8')).toBe('mine')
    expect(await main(['validate'], capture(root).io)).toBe(0)
  })
})

describe('pwf doctor and a folder with no runtime', () => {
  it('fails, as validate does', async () => {
    const root = await created()
    await edit(root, 'pwpack.json', (p) => void delete p.runtime)
    for (const command of ['validate', 'doctor']) expect(await refused(root, command)).toContain('PWF2101 RUNTIME_UNSUPPORTED')
  })
})

describe('pwf dev says what validate and build say', () => {
  const dev = async (root: string): Promise<{ lines: string[]; server: Awaited<ReturnType<typeof createDevServer>> }> => {
    const lines: string[] = []
    return { lines, server: await createDevServer({ root, port: 0, log: (l) => lines.push(l) }, { watch: false }) }
  }

  const status = async (url: string): Promise<{ ok: boolean; served: string; diagnostics: { severity: string; code: string; number: string }[] }> =>
    (await (await fetch(new URL('/_pwf/status', url))).json()) as Awaited<ReturnType<typeof status>>

  it('prints an error of validate alone as an error, and serves the page', async () => {
    const root = await created()
    await put(root, 'app/definitions/entities.json', ENTITY)
    await put(root, 'app/definitions/auth.json', { methods: ['acme'], access: { rules: [{ subject: 'public', model: 'note', rule: 'read' }] } })
    await put(root, 'app/data/note.json', [])
    await edit(root, 'app/plan.json', (p) => void delete p.messages['ui.retry'])
    const { lines, server } = await dev(root)
    try {
      expect(lines.some((l) => l.startsWith('built in '))).toBe(true)
      expect(lines.join('\n')).toContain('error   app/data/note.json  PWF3103 SEED_INVALID  app/data/note.json must be { "data": [ ...records ] }')
      expect(lines.join('\n')).toContain('PWF4001 AUTH_METHOD_INVALID')
      expect(lines.join('\n')).toContain('PWF1201 MESSAGES_MISSING')
      expect(await (await fetch(server.url)).text()).toContain('assets/boot.')
      const now = await status(server.url)
      expect(now).toMatchObject({ ok: true, served: 'app' })
      expect(now.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', code: 'SEED_INVALID', number: 'PWF3103' }))
      await server.rebuild()
      expect(lines.at(-1)).toMatch(/^ {2}\d+ findings as before \(3 errors\)$/)
      // What the assembly cannot make is a failed build, with the page that says so.
      await edit(root, 'app/surfaces/home.receipt.json', (r) => r.blocks.push({ id: 'x', type: 'hologram' }))
      expect((await server.rebuild()).ok).toBe(false)
      expect(await status(server.url)).toMatchObject({ ok: false, served: 'errors' })
      expect(await (await fetch(server.url)).text()).toContain('PWF6001 UNKNOWN_BLOCK_TYPE')
    } finally {
      await server.close()
    }
  })

  it('prints a finding once while it stays, and again when it comes back', async () => {
    const root = await created()
    const range = (r: string): Promise<void> => edit(root, 'pwpack.json', (p) => void (p.requires[0].range = r))
    await range('^9.0.0')
    const { lines, server } = await dev(root)
    const said = (): number => lines.filter((l) => l.includes('PWF2106 REQUIRES_EXCLUDES_PIN')).length
    try {
      expect(lines[0]).toMatch(/^built in /)
      expect(said()).toBe(1)
      const again = await server.rebuild()
      expect(said()).toBe(1)
      expect(lines.at(-1)).toBe('  1 finding as before')
      expect(again.diagnostics.join('\n')).toContain('REQUIRES_EXCLUDES_PIN')
      await range('^1.0.0')
      await server.rebuild()
      await range('^9.0.0')
      await server.rebuild()
      expect(said()).toBe(2)
    } finally {
      await server.close()
    }
  })
})
