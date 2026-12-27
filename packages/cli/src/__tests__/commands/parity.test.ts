/** `pwf validate` and `pwf build` on the same folder: the same verdict, the same errors and warnings, the same numbers. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findingLabel } from '@pwfabric/contracts/findings'
import { assemblePwapp } from '../../dev/assemble.js'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

type Doc = Record<string, any>
type Plant = (root: string) => Promise<void>

const write = async (root: string, file: string, value: unknown): Promise<void> => {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), typeof value === 'string' ? value : JSON.stringify(value))
}
const read = async (root: string, file: string): Promise<Doc> => JSON.parse(await readFile(join(root, file), 'utf8')) as Doc
const edit = (file: string, change: (doc: Doc) => void): Plant => async (root) => {
  const doc = await read(root, file)
  change(doc)
  await write(root, file, doc)
}
const IDENTITY = 'pwpack.json'
const PLAN = 'app/plan.json'
const HOME = 'app/surfaces/home.receipt.json'
const ownBlock = (folder: string): Plant => async (root) => {
  await write(root, `atoms/blocks/content/${folder}/manifest.json`, { name: 'note', description: 'a note', definition: { props: [] } })
  await write(root, `atoms/blocks/content/${folder}/component.tsx`, 'export default function Note() { return <p>x</p> }\n')
  await edit(HOME, (r) => r.blocks.push({ id: 'note', type: 'note' }))(root)
}
const all = (...plants: Plant[]): Plant => async (root) => {
  for (const plant of plants) await plant(root)
}
const sources = (...dataSources: Doc[]): Plant => edit(HOME, (r) => void (r.capabilities = [{ capability: 'platform/persistence', config: { dataSources } }]))

async function created(): Promise<string> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  return join(cwd, 'demo')
}

interface Verdict {
  readonly exit: number
  readonly found: readonly string[]
}

async function verdicts(root: string): Promise<{ validate: Verdict; build: Verdict; text: string }> {
  const v = capture(root)
  const validated = await main(['validate', '--json'], v.io)
  const issues = (JSON.parse(v.out.join('\n')) as { issues: { severity: string; code: string; number: string; message: string }[] }).issues
  const b = capture(root)
  const built = await main(['build'], b.io)
  const lines = [...b.err, ...b.out].filter((l) => /^(error|warning) /.test(l))
  return {
    validate: { exit: validated, found: issues.filter((i) => i.severity !== 'info').map((i) => `${i.severity} ${i.number} ${i.code}  ${i.message}`).sort() },
    build: { exit: built, found: lines.map((l) => `${l.split(' ')[0]} ${/PWF\d{4} .*/s.exec(l)?.[0]}`).sort() },
    text: [...b.err, ...b.out].join('\n'),
  }
}

describe('pwf validate and pwf build agree', () => {
  const REFUSED: [string, string, Plant][] = [
    ['an app id with a space', 'EXECUTION_BLOCKED', edit(IDENTITY, (p) => void (p.id = 'My App'))],
    ['a short version with a block of its own', 'EXECUTION_BLOCKED', all(ownBlock('note'), edit(IDENTITY, (p) => void (p.version = '0.1')))],
    ['a block folder that makes no id', 'EXECUTION_BLOCKED', ownBlock('Note Box')],
    ['a picture the app does not have', 'IMAGE_INVALID', edit(PLAN, (p) => void (p.image = 'media/none.png'))],
    ['an origin with a path', 'ORIGIN_INVALID', edit(PLAN, (p) => void (p.origin = 'https://example.com/shop'))],
    ['an entry that is no page', 'ENTRY_NOT_A_PAGE', all(async (root) => write(root, 'app/surfaces/start.receipt.json', await read(root, HOME)), edit(IDENTITY, (p) => void (p.app.entry = 'start')), edit(PLAN, (p) => void delete p.surfaces))],
    ['a nested message', 'MESSAGES_INVALID', edit(PLAN, (p) => void (p.messages.nav = { home: 'Home' }))],
    ['a number for a message', 'MESSAGES_INVALID', edit(PLAN, (p) => void (p.messages.count = 3))],
    ['a plural the runner cannot pick', 'MESSAGES_INVALID', edit(PLAN, (p) => void (p.messages.n = '{n, plural, one {# item}}'))],
    [
      "a fault in one locale's words",
      'MESSAGES_INVALID',
      async (root) => {
        const { messages } = await read(root, PLAN)
        await edit(PLAN, (p) => {
          delete p.messages
          delete p.locale
          Object.assign(p, { locales: ['en', 'de'], defaultLocale: 'en' })
        })(root)
        await write(root, 'app/messages/en.json', messages)
        await write(root, 'app/messages/de.json', { ...messages, n: '{n, plural, one {#}}' })
      },
    ],
    ['a page without blocks', 'RECEIPT_INVALID', edit(HOME, (r) => void delete r.blocks)],
    ['a header rule with no path', 'PLAN_HEADER_INVALID', edit(PLAN, (p) => void (p.headers = [{ path: 'x', headers: { A: 'b' } }]))],
    ['a wildcard for the sites that frame the app', 'PLAN_FRAME_ANCESTORS_INVALID', edit(PLAN, (p) => void (p.frameAncestors = ['https://*.example.com']))],
    ['a redirect from no path', 'PLAN_REDIRECT_INVALID', edit(PLAN, (p) => void (p.redirects = [{ from: 'x', to: '/' }]))],
    ['a redirect from an address the app serves (5.3)', 'PLAN_REDIRECT_INVALID', edit(PLAN, (p) => void (p.redirects = [{ from: '/', to: '/x' }]))],
    ['an edit policy that is none', 'EDIT_POLICY_INVALID', (root) => write(root, 'app/definitions/edit-policy.json', { nope: true })],
    ['a pack that is not cached', 'PIN_NOT_CACHED', (root) => rm(join(root, '.pwf'), { recursive: true })],
    ['a page that is not there', 'APP_SURFACE_MISSING', (root) => rm(join(root, HOME))],
    ['a pin without a hash', 'IDENTITY_INVALID', edit(IDENTITY, (p) => void delete p.packs[0].hash)],
  ]
  it.each(REFUSED)('both refuse %s (%s)', async (_what, code, plant) => {
    const root = await created()
    await plant(root)
    const { validate, build, text } = await verdicts(root)
    expect(validate.exit).toBe(1)
    expect(validate.found.some((f) => f.startsWith(`error ${findingLabel(code)}  `))).toBe(true)
    expect(build).toEqual(validate)
    expect(text).toContain('nothing written')
  })

  // Which addresses an app serves follows from the router, chosen at the build.
  describe('a redirect from a page of the app', () => {
    const LANGS = { locales: ['en', 'tr'], defaultLocale: 'en' }
    const app = async (redirects: Doc[], plan: Doc = {}): Promise<string> => {
      const root = await created()
      await write(root, 'app/surfaces/menu.receipt.json', { title: 'Menu', path: { tr: 'yemekler' }, blocks: [{ id: 'm', type: 'text', props: { content: 'Menu' } }] })
      await edit(IDENTITY, (p) => void p.app.surfaceOrder.push('menu'))(root)
      // An app with locales keeps its words in one file per language.
      const { messages } = await read(root, PLAN)
      await edit(PLAN, (p) => {
        delete p.surfaces
        if (plan['locales']) {
          delete p.locale
          delete p.messages
        }
        Object.assign(p, plan, { redirects })
      })(root)
      if (plan['locales']) for (const lang of ['en', 'tr']) await write(root, `app/messages/${lang}.json`, messages)
      return root
    }
    const judge = async (root: string, command: string[]): Promise<{ exit: number; said: string }> => {
      const c = capture(root)
      const exit = await main(command, c.io)
      return { exit, said: [...c.err, ...c.out].filter((l) => l.includes('PLAN_REDIRECT_INVALID')).join('\n') }
    }
    const HASH = ['build', '--router', 'hash']
    const BY_PATH = ['build', '--router', 'path']

    it.each([
      ['the entry page’s own key', { from: '/home', to: '/' }, {}],
      ['the entry page’s own key in a locale', { from: '/tr/home', to: '/tr/' }, LANGS],
      ['a page’s key where the locale has its own address', { from: '/tr/menu', to: '/tr/yemekler/' }, LANGS],
    ])('from %s is taken by validate and by both routers', async (_what, redirect, plan) => {
      const root = await app([redirect], plan)
      for (const command of [['validate'], HASH, BY_PATH]) expect(await judge(root, command), command.join(' ')).toEqual({ exit: 0, said: '' })
      expect(await readFile(join(root, '.pwf/out/_redirects'), 'utf8')).toBe(`${redirect.from} ${redirect.to} 301\n`)
    })

    it('from a page to its hash route is taken when the app routes by hash, and refused when it routes by path', async () => {
      const root = await app([{ from: '/menu/', to: '/#/menu' }])
      expect(await judge(root, ['validate'])).toEqual({ exit: 0, said: '' })
      expect(await judge(root, HASH)).toEqual({ exit: 0, said: '' })
      const refused = await judge(root, BY_PATH)
      expect(refused.exit).toBe(1)
      expect(refused.said).toContain('/menu/ is an address the app serves')
    })

    it.each([
      ['/menu', {}],
      ['/menu/index.html', {}],
      ['/404.html', {}],
      ['/tr/yemekler/', LANGS],
      ['/tr', LANGS],
    ])('from %s elsewhere is a note of validate, and refused by a build that routes by path', async (from, plan) => {
      const root = await app([{ from, to: '/elsewhere' }], plan)
      const noted = await judge(root, ['validate'])
      expect(noted.exit).toBe(0)
      expect(noted.said).toContain('--router path')
      expect((await judge(root, HASH)).exit).toBe(0)
      expect((await judge(root, BY_PATH)).exit).toBe(1)
    })

    it('from the entry’s address is refused by all three', async () => {
      const root = await app([{ from: '/index.html', to: '/menu' }])
      for (const command of [['validate'], HASH, BY_PATH]) expect((await judge(root, command)).exit, command.join(' ')).toBe(1)
    })
  })

  const WARNED: [string, Plant][] = [
    ['AUTH_NO_WAY_IN', (root) => write(root, 'app/definitions/auth.json', { required: true })],
    ['ENDPOINT_NAMES_SOURCE', sources({ id: 'user', kind: 'rest', endpoint: 'https://api.example.com/u' }, { id: 'posts', kind: 'rest', endpoint: 'https://api.example.com/{{user.id}}' })],
    ['ON_SUCCESS_NOT_RUN', edit(HOME, (r) => void (r.capabilities = [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', onSuccess: [{ type: 'write', sourceId: 's', op: 'create' }] }] } }]))],
    ['ERROR_BOUND_AS_TEXT', edit(HOME, (r) => r.blocks.push({ id: 'e', type: 'text', props: { content: '{{__errors.user}}' } }))],
    [
      'FORM_FIELD_DUPLICATE',
      all(
        ownBlock('note'),
        edit('atoms/blocks/content/note/manifest.json', (m) => void (m.name = 'input')),
        edit(HOME, (r) => {
          r.blocks.pop()
          r.capabilities = [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f' }] } }]
          const field = (id: string): Doc => ({ id, type: 'input', props: { name: 'email' } })
          r.blocks.push({ id: 'f', type: 'input', children: [field('a'), field('b')] })
        })
      ),
    ],
    ['EXPRESSION_NAME_UNKNOWN', edit(HOME, (r) => r.blocks.push({ id: 'b', type: 'text', props: { content: 'Write {{Product}} here.' } }))],
    ['REQUIRES_EXCLUDES_PIN', edit(IDENTITY, (p) => void (p.requires[0].range = '^9.0.0'))],
    [
      'SOURCE_NEEDS_SIGN_IN',
      all(
        (root) => write(root, 'app/definitions/entities.json', { entities: [{ typeId: 'task', fields: [{ name: 'title', type: 'text' }] }] }),
        (root) => write(root, 'app/definitions/auth.json', { access: { rules: [{ subject: 'member', model: 'task', rule: 'read' }] } }),
        sources({ id: 'tasks', kind: 'entity', entityType: 'task' }),
        edit(HOME, (r) => r.blocks.push({ id: 'l', type: 'text', props: { content: '{{tasks.length}}' } }))
      ),
    ],
    ['STATUS_KEY_UNKNOWN', edit(HOME, (r) => void (r.capabilities = [{ capability: 'platform/entities', config: { formBindings: [{ formId: 'f', statusKeys: { message: 'm' } }] } }]))],
  ]
  it.each(WARNED)('both warn of %s, and the app is built', async (code, plant) => {
    const root = await created()
    await plant(root)
    const { validate, build } = await verdicts(root)
    const found = (v: Verdict): string[] => v.found.filter((f) => f.startsWith(`warning ${findingLabel(code)}  `))
    expect(validate.exit).toBe(0)
    expect(found(validate)).not.toEqual([])
    // Each once; the build may add what only compiling and painting tell.
    expect(found(build)).toEqual(found(validate))
    expect(validate.found.filter((f) => !build.found.includes(f))).toEqual([])
    expect(build.exit).toBe(0)
    expect(await readFile(join(root, '.pwf/out/index.html'), 'utf8')).toContain('<html')
  })

  it('build --out-app refuses and warns the same way', async () => {
    const root = await created()
    await edit(IDENTITY, (p) => void (p.requires[0].range = '^9.0.0'))(root)
    const warned = capture(root)
    expect(await main(['build', '--out-app', 'folder'], warned.io)).toBe(0)
    expect(warned.out.join('\n')).toContain('PWF2106 REQUIRES_EXCLUDES_PIN')
    await edit(PLAN, (p) => void (p.image = 'media/none.png'))(root)
    const refused = capture(root)
    expect(await main(['build', '--out-app', 'other'], refused.io)).toBe(1)
    expect(refused.err.at(-1)).toBe('pwf build: 1 error; nothing written')
  })
})

describe('EXECUTION_BLOCKED names what is wrong', () => {
  const blocked = async (plant: Plant): Promise<{ path: string; message: string }[]> => {
    const root = await created()
    await plant(root)
    const c = capture(root)
    await main(['validate', '--json'], c.io)
    const said = (JSON.parse(c.out.join('\n')) as { issues: { code: string; path: string; message: string }[] }).issues.filter((i) => i.code === 'EXECUTION_BLOCKED').map(({ path, message }) => ({ path, message }))
    // The assembly alone (pwf dev) says it in the same words.
    expect((await assemblePwapp(root, { cacheDir: null })).diagnostics.filter((d) => d.code === 'EXECUTION_BLOCKED').map(({ path, message }) => ({ path, message }))).toEqual(said)
    return said
  }

  it('the app id, once, however many blocks it stops', async () => {
    const said = await blocked(edit(IDENTITY, (p) => void (p.id = 'My App')))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ path: 'pwpack.json' })
    expect(said[0]?.message).toContain('the app\'s id "My App"')
  })

  it('the app version, only when the app has a block of its own to run', async () => {
    const short = edit(IDENTITY, (p) => void (p.version = '0.1'))
    expect(await blocked(short)).toEqual([])
    const said = await blocked(all(ownBlock('note'), short))
    expect(said).toHaveLength(1)
    expect(said[0]?.message).toContain('the app\'s version "0.1"')
  })

  it('the block, when its own folder makes an id that cannot run', async () => {
    const said = await blocked(ownBlock('Note Box'))
    expect(said).toEqual([{ path: 'atoms/blocks/content/Note Box/component.tsx', message: expect.stringContaining('has the id "content.Note Box"') as string }])
  })
})
