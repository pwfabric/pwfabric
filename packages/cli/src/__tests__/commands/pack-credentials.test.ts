/** A credential-like key of a connection stays in the folder: `pwf pack` and `pwf add` never ship it. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readPwpack } from '@pwfabric/pack'
import { describe, expect, it } from 'vitest'
import { buildConnections } from '../../dev/envelope.js'
import { main } from '../../index.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

const FAKE = 'fake-value-for-this-test'
const FILE = 'app/definitions/connections.json'

async function appWith(cwd: string, name: string, doc: unknown): Promise<string> {
  expect(await main(['create', name, '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  const root = join(cwd, name)
  await mkdir(join(root, 'app', 'definitions'), { recursive: true })
  await writeFile(join(root, FILE), JSON.stringify(doc))
  return root
}

describe('pwf pack and a credential in connections.json', () => {
  it('leaves it out of the archive, says so without its value, and keeps the folder and the hash of both', async () => {
    const cwd = await tempDir()
    const doc = {
      connections: [
        'plain',
        { name: 'shop', connector: 'rest', config: { baseUrl: 'api.example.com/v1', apiKey: FAKE, nested: { Authorization: FAKE, idField: 'id' } } },
        { connector: 'nameless', config: { token: FAKE } },
      ],
    }
    const root = await appWith(cwd, 'shop', doc)
    const pack = async (file: string) => {
      const c = capture(root)
      expect(await main(['pack', '--out', join(cwd, file)], c.io), c.text()).toBe(0)
      return { text: c.text(), bytes: await readFile(join(cwd, file)) }
    }
    const one = await pack('one.pwpack')
    const packed = await readPwpack(new Uint8Array(one.bytes))
    for (const [path, bytes] of packed.files) expect(new TextDecoder().decode(bytes), path).not.toContain(FAKE)
    expect(JSON.parse(new TextDecoder().decode(packed.files.get(FILE)))).toEqual({
      connections: ['plain', { name: 'shop', connector: 'rest', config: { baseUrl: 'api.example.com/v1', nested: { idField: 'id' } } }, { connector: 'nameless', config: {} }],
    })
    expect(one.text).toContain('config.apiKey looks like a credential and is not published')
    expect(one.text).not.toContain(FAKE)

    // The author's file is theirs, and the same folder gives the same bytes.
    expect(JSON.parse(await readFile(join(root, FILE), 'utf8'))).toEqual(doc)
    expect((await pack('two.pwpack')).bytes.equals(one.bytes)).toBe(true)

    // Added from the folder or from its archive: one pin, and no value in the cache.
    const hash = /hash {2}(sha256:\S+)/.exec(one.text)?.[1]
    expect(await main(['create', 'other', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    for (const source of [root, join(cwd, 'one.pwpack')]) {
      const c = capture(join(cwd, 'other'))
      expect(await main(['add', source], c.io), c.text()).toBe(0)
      expect(c.text()).toContain(`pinned    ${hash}`)
    }
  })

  it('drops every key form, beside config too, from the archive and the build alike', async () => {
    const cwd = await tempDir()
    const keys = ['api-key', 'accessKey', 'access_key', 'access-key', 'privateKey', 'private_key', 'private-key', 'Ocp-Apim-Subscription-Key', 'subscriptionKey']
    const root = await appWith(cwd, 'shop', {
      connections: [
        {
          name: 'shop',
          connector: 'rest',
          type: 'rest',
          token: FAKE,
          headers: { 'X-Any': FAKE },
          extra: { password: FAKE, note: 'kept' },
          config: { baseUrl: 'api.example.com/v1', ...Object.fromEntries(keys.map((k) => [k, FAKE])) },
          engine: { host: '{baseUrl}', path: '/{entityType}', auth: { type: 'bearer', value: FAKE }, read: { items: 'data', id: 'id' } },
        },
      ],
    })
    const out = join(cwd, 'shop.pwpack')
    const c = capture(root)
    expect(await main(['pack', '--out', out], c.io), c.text()).toBe(0)
    for (const path of ['token', 'headers', 'extra.password', 'engine.auth.value', ...keys.map((k) => `config.${k}`)]) expect(c.text()).toContain(`"shop": ${path} looks like a credential`)
    expect(c.text()).not.toContain(FAKE)
    const clean = {
      name: 'shop',
      connector: 'rest',
      type: 'rest',
      extra: { note: 'kept' },
      config: { baseUrl: 'api.example.com/v1' },
      engine: { host: '{baseUrl}', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'data', id: 'id' } },
    }
    const packed = await readPwpack(new Uint8Array(await readFile(out)))
    expect(JSON.parse(new TextDecoder().decode(packed.files.get(FILE)))).toEqual({ connections: [clean] })

    // The build writes the same document into the envelope.
    expect(buildConnections(JSON.parse(await readFile(join(root, FILE), 'utf8')), [])).toEqual({ connections: [clean] })
  })

  it('packs a file without one byte for byte', async () => {
    const cwd = await tempDir()
    const root = await appWith(cwd, 'shop', {
      connections: [
        {
          name: 'shop',
          connector: 'rest',
          resource: 'https://api.example.com',
          origins: { img: ['https://media.example.com'] },
          config: { baseUrl: 'api.example.com/v1' },
          engine: { host: '{baseUrl}', path: '/{entityType}', auth: { type: 'bearer' }, read: { items: 'data', id: 'id' } },
        },
      ],
    })
    const out = join(cwd, 'shop.pwpack')
    const c = capture(root)
    expect(await main(['pack', '--out', out], c.io), c.text()).toBe(0)
    expect(c.text()).not.toContain('CREDENTIAL_DROPPED')
    const packed = await readPwpack(new Uint8Array(await readFile(out)))
    expect(new TextDecoder().decode(packed.files.get(FILE))).toBe(await readFile(join(root, FILE), 'utf8'))
  })
})
