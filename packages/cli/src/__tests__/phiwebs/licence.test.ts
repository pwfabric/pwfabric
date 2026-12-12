/**
 * `pwf licence verify`: a signed licence file against the market's public key,
 * from `--key` (no network) or fetched once and cached; a tampered file, a
 * wrong key and a file of another format are refused.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runLicence as licenceBody, type LicenceDeps } from '../../commands/licence.js'
import { guard } from '../../commands/lib/flags.js'
import type { CommandIO, ParsedArgs } from '../../commands/types.js'
import { canonicalJson } from '../../phiwebs/licence.js'
import { capture, tempDir } from '../commands/helpers.js'
import { newLicenceKeys, signedLicence, startFakeAuth, startFakeMarket, type FakeMarket } from './fake-platform.js'

const closers: { close(): Promise<void> }[] = []
afterEach(async () => {
  while (closers.length) await (closers.pop() as { close(): Promise<void> }).close()
})

const args = (positionals: string[], flags: Record<string, string | boolean> = {}): ParsedArgs => ({ positionals, flags })
const licence = (a: ParsedArgs, io: CommandIO, d?: LicenceDeps) => guard('licence', io, () => licenceBody(a, io, d))

const PAYLOAD = {
  licenceId: 'order_42',
  organisationId: 'org_acme',
  grants: [
    { packId: '@pwpack/foundation', coversUntil: '2027-06-30T00:00:00.000Z' },
    { packId: '@pwpack/acme/cards', coversUntil: '2026-12-31T00:00:00.000Z' },
  ],
  issuedAt: '2026-06-30T10:00:00.000Z',
}

async function setup() {
  const keys = newLicenceKeys()
  const dir = await tempDir()
  const file = join(dir, 'licence.json')
  await writeFile(file, JSON.stringify(signedLicence(keys, PAYLOAD), null, 2))
  const keyFile = join(dir, 'key.pem')
  await writeFile(keyFile, keys.publicKeyPem)
  return { keys, dir, file, keyFile }
}

async function market(keys: { keyId: string; publicKeyPem: string }): Promise<FakeMarket> {
  const auth = await startFakeAuth()
  closers.push(auth)
  const m = await startFakeMarket({ auth, packs: {}, licenceKey: keys })
  closers.push(m)
  return m
}

describe('canonical JSON', () => {
  it('sorts keys at every level and leaves out undefined members', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } })).toBe('{"a":{"d":[3,{"x":2,"y":1}]},"b":1}')
  })
})

describe('pwf licence verify', () => {
  it('verifies offline against --key and shows the organisation, grants and coversUntil', async () => {
    const { dir, file, keyFile } = await setup()
    const c = capture(dir, { PWF_API_URL: 'http://127.0.0.1:1' })
    expect(await licence(args(['verify', file], { key: keyFile }), c.io), c.text()).toBe(0)
    expect(c.text()).toContain('signature valid')
    expect(c.text()).toContain('org_acme')
    expect(c.text()).toContain('@pwpack/foundation')
    expect(c.text()).toContain('2027-06-30T00:00:00.000Z')
    expect(c.text()).toContain('@pwpack/acme/cards')
  })

  it('fetches the public key once, caches it, and then verifies with the market gone', async () => {
    const { keys, dir, file } = await setup()
    const m = await market(keys)
    const env = { APPDATA: dir, XDG_CONFIG_HOME: dir, PWF_API_URL: m.url }
    const first = capture(dir, env)
    expect(await licence(args(['verify', file]), first.io), first.text()).toBe(0)
    expect(m.keyFetches).toBe(1)
    await m.close()
    closers.splice(closers.indexOf(m), 1)
    const second = capture(dir, env)
    expect(await licence(args(['verify', file]), second.io), second.text()).toBe(0)
  })

  it('refuses a tampered file', async () => {
    const { dir, file, keyFile } = await setup()
    const doc = JSON.parse(await readFile(file, 'utf8')) as { licence: { grants: { coversUntil: string }[] } }
    ;(doc.licence.grants[1] as { coversUntil: string }).coversUntil = '2099-12-31T00:00:00.000Z'
    await writeFile(file, JSON.stringify(doc))
    const c = capture(dir)
    expect(await licence(args(['verify', file], { key: keyFile }), c.io)).toBe(1)
    expect(c.text()).toContain('does not match')
    expect(c.text()).not.toContain('signature valid')
  })

  it('refuses a signature made by another key', async () => {
    const { dir, file } = await setup()
    const other = newLicenceKeys('key-2')
    const otherKey = join(dir, 'other.pem')
    await writeFile(otherKey, other.publicKeyPem)
    const c = capture(dir)
    expect(await licence(args(['verify', file], { key: otherKey }), c.io)).toBe(1)
    expect(c.text()).toContain('does not match')
  })

  it('refuses a file that is not a licence, and a key that is not Ed25519', async () => {
    const { dir, file, keyFile } = await setup()
    const junk = join(dir, 'junk.json')
    await writeFile(junk, JSON.stringify({ format: 'something-else' }))
    const a = capture(dir)
    expect(await licence(args(['verify', junk], { key: keyFile }), a.io)).toBe(1)
    expect(a.text()).toContain('not a phiwebs-licence/1 file')
    const rsa = join(dir, 'rsa.pem')
    await mkdir(dir, { recursive: true })
    const { generateKeyPairSync } = await import('node:crypto')
    await writeFile(rsa, generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString())
    const b = capture(dir)
    expect(await licence(args(['verify', file], { key: rsa }), b.io)).toBe(1)
    expect(b.text()).toContain('not an Ed25519 key')
  })

  it('says when the file is signed with a key the market does not publish', async () => {
    const { dir, file } = await setup()
    const m = await market(newLicenceKeys('key-9'))
    const c = capture(dir, { APPDATA: dir, XDG_CONFIG_HOME: dir, PWF_API_URL: m.url })
    expect(await licence(args(['verify', file]), c.io)).toBe(1)
    expect(c.text()).toContain('publishes key key-9')
  })

  it('refuses a key id with control characters, and shows none of a grant\'s text', async () => {
    const { keys, dir, keyFile } = await setup()
    const evilKey = join(dir, 'evil-key.json')
    await writeFile(evilKey, JSON.stringify(signedLicence({ ...keys, keyId: 'k\u001b[2Jx' }, PAYLOAD)))
    const a = capture(dir)
    expect(await licence(args(['verify', evilKey], { key: keyFile }), a.io)).toBe(1)
    expect(a.text()).toContain('not a phiwebs-licence/1 file')

    const evilGrant = join(dir, 'evil-grant.json')
    await writeFile(evilGrant, JSON.stringify(signedLicence(keys, { ...PAYLOAD, organisationId: 'org\u001b]0;pwned\u0007x', grants: [{ packId: '@pwpack/a\u009b2J', coversUntil: '2027-01-01T00:00:00.000Z' }] })))
    const b = capture(dir)
    expect(await licence(args(['verify', evilGrant], { key: keyFile }), b.io), b.text()).toBe(0)
    // eslint-disable-next-line no-control-regex
    expect(b.text()).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    expect(b.text()).toContain('signature valid')
  })
})
